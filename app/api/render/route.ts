// POST /api/render {url, viewport, variants:[{id, css, textChanges}], selectors, ctaElId, headlineElId?}
//   → {shots:[{variantId, shot|null, error?, elements?, layout?}]}   (page loaded ONCE, ≤ 4 variants)
import { z } from 'zod';
import { CaptureError } from '@/lib/server/capture';
import { EgressUnavailableError } from '@/lib/server/egress';
import { apiError, clientIp, json, rateLimit, readJson } from '@/lib/server/http';
import { MAX_VARIANTS, renderVariants } from '@/lib/server/render';
import { assertSafeUrl, SsrfError } from '@/lib/server/ssrf';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const Body = z.object({
  url: z.string().min(1).max(2048),
  viewport: z.enum(['desktop', 'mobile']),
  variants: z.array(z.object({
    id: z.string().max(40),
    css: z.string().max(20_000),
    textChanges: z.array(z.object({ elId: z.string().max(40), from: z.string().max(2000), to: z.string().max(300) })).max(5),
  })).min(1).max(MAX_VARIANTS),
  selectors: z.record(z.string().max(40), z.string().max(600)).refine((r) => Object.keys(r).length <= 200),
  ctaElId: z.string().max(40),
  headlineElId: z.string().max(40).optional(),
});

// CSS is injected into a third-party page inside our sandboxed browser only; still refuse anything
// that could make the page fetch new resources.
const UNSAFE_CSS = /@import|url\s*\(|expression\s*\(|javascript:|<\/?style/i;

export async function POST(req:Request) {
  try {
    const body = Body.safeParse(await readJson(req, 256 * 1024));
    if (!body.success) return apiError('bad_request', `Invalid render request: ${body.error.issues[0]?.path.join('.')} ${body.error.issues[0]?.message}`);
    if (body.data.variants.some((v) => UNSAFE_CSS.test(v.css))) return apiError('bad_request', 'Variant CSS may not load external resources.');
    try { await assertSafeUrl(body.data.url); } catch (e) { if (e instanceof SsrfError) return apiError(e.code, e.message); throw e; }
    const wait = rateLimit('render', clientIp(req));
    if (wait) return apiError('rate_limited', 'Live rendering limit reached for this hour. The guided demo still works.', { retryAfterS: wait });
    return json(await renderVariants(body.data));
  } catch (e) {
    if (e instanceof CaptureError) return apiError(e.code === 'capture_failed' ? 'render_failed' : e.code, e.message);
    if (e instanceof EgressUnavailableError) return apiError('EGRESS_UNAVAILABLE', 'The network safety guard could not start, so the variants were not rendered. The CSS patch is still available.');
    console.error('[render]', e);
    return apiError('render_failed', 'Rendering failed unexpectedly. The CSS patch is still available.');
  }
}
