// POST /api/llm {kind:'diagnose'|'reflect', payload} → {hypotheses, headlineCandidates, steps}
//   or {fallback:'offline', reason, steps} so the client runs the deterministic rules.
import { z } from 'zod';
import { METRIC_IDS } from '@/lib/contracts';
import { apiError, clientIp, json, rateLimit, readJson } from '@/lib/server/http';
import { llmGateway, redactSecrets } from '@/lib/server/llm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const Role = z.enum(['headline', 'subheadline', 'cta_primary', 'cta_secondary', 'nav', 'logo', 'hero_media', 'social_proof', 'price', 'form', 'body_text', 'other']);
const Payload = z.object({
  goal: z.object({ action: z.string().max(200), audience: z.enum(['cold_ad', 'returning']), ctaElId: z.string().max(40) }),
  viewport: z.enum(['desktop', 'mobile']),
  metrics: z.array(z.object({ id: z.string(), label: z.string().max(120), value: z.number(), unit: z.string().max(20).optional(), pass: z.boolean().optional() })).max(12),
  elements: z.array(z.object({ id: z.string().max(40), role: Role, text: z.string().max(200).optional(), share: z.number(), rank: z.number(), bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]) })).max(40),
  pageText: z.string().max(3000),
  palette: z.array(z.string().max(30)).max(10),
  ctaFairShare: z.number().optional(),
  disabledOps: z.array(z.string().max(40)).max(12).optional(),
  tried: z.array(z.object({
    variantId: z.string(), ops: z.array(z.object({ opId: z.string(), targetElId: z.string(), params: z.record(z.string(), z.union([z.string(), z.number()])).optional() })),
    status: z.enum(['ok', 'rejected', 'render_failed']), reasons: z.array(z.string()), deltas: z.record(z.string(), z.number()).optional(),
  })).max(6).optional(),
});
const Body = z.object({ kind: z.enum(['diagnose', 'reflect']), payload: Payload });

export async function POST(req:Request) {
  try {
    const body = Body.safeParse(await readJson(req, 128 * 1024));
    if (!body.success) return apiError('bad_request', `Invalid LLM request: ${body.error.issues[0]?.path.join('.')} ${body.error.issues[0]?.message}`);
    if (!body.data.payload.metrics.every((m) => (METRIC_IDS as readonly string[]).includes(m.id))) return apiError('bad_request', 'Unknown metric id.');
    const wait = rateLimit('llm', clientIp(req));
    if (wait) return json({ fallback: 'offline', reason: 'LLM rate-limited', steps: [] });
    const out = await llmGateway(body.data.kind, body.data.payload as never, process.env);
    return json(out);
  } catch (e) {
    const msg = redactSecrets(String((e as Error)?.message ?? e), process.env.GROQ_API_KEY?.trim()).slice(0, 140);
    console.error('[llm]', msg);
    return json({ fallback: 'offline', reason: `LLM gateway error: ${msg}`, steps: [] });
  }
}
