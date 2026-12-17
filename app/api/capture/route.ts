// POST /api/capture {url} → CaptureOut  (live URL → desktop + mobile screenshots + DOM elements)
import { z } from 'zod';
import type { CaptureOut } from '@/lib/contracts';
import { capturePage, CaptureError } from '@/lib/server/capture';
import { EgressUnavailableError } from '@/lib/server/egress';
import { apiError, clientIp, json, rateLimit, readJson } from '@/lib/server/http';
import { assertSafeUrl, SsrfError } from '@/lib/server/ssrf';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const Body = z.object({ url: z.string().min(1).max(2048) });

export async function POST(req:Request) {
  try {
    const body = Body.safeParse(await readJson(req));
    if (!body.success) return apiError('bad_request', 'Send {"url": "https://..."}.');
    // refuse unsafe URLs before spending rate-limit budget (no browser is launched for them)
    try { await assertSafeUrl(body.data.url); } catch (e) { if (e instanceof SsrfError) return apiError(e.code, e.message); throw e; }
    const wait = rateLimit('capture', clientIp(req));
    if (wait) return apiError('rate_limited', 'Live analysis limit reached for this hour. The guided demo still works.', { retryAfterS: wait });
    const out:CaptureOut = await capturePage(body.data.url);
    return json(out);
  } catch (e) {
    if (e instanceof CaptureError) return apiError(e.code, e.message);
    if (e instanceof EgressUnavailableError) return apiError('EGRESS_UNAVAILABLE', 'The network safety guard could not start, so EYELINE will not open the page. Try again, or upload a screenshot instead.');
    console.error('[capture]', e);
    return apiError('capture_failed', 'Capture failed unexpectedly. Try again, or upload a screenshot instead.');
  }
}
