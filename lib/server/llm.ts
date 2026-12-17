// LLM gateway for diagnose / reflect. Chain: Groq gpt-oss-120b → gpt-oss-20b → qwen3.8-27b →
// Cloudflare Workers AI (if configured) → { fallback: 'offline' } (the client runs offline rules).
//
// Groq reasoning parameters (checked against console.groq.com/docs/reasoning, Dec 17 2026):
//   gpt-oss-*: reasoning_effort low|medium|high; `reasoning_format` is NOT supported → use
//              include_reasoning:false to keep reasoning text out of the response.
//   qwen/qwen3.8-27b: reasoning_effort none|default|low|medium|high; reasoning_format must be
//              'parsed' or 'hidden' when JSON mode is on → we send 'hidden'.
// JSON mode (response_format json_object) is supported by all three. 20 s timeout per provider.
import { z } from 'zod';
import {
  METRIC_IDS, OP_IDS, OP_LABELS,
  type AgentStep, type DiagnosePayload, type Hypothesis, type LlmFallback, type LlmKind, type LlmOk, type OpId,
} from '../contracts';

export const DEFAULT_GROQ_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];
export const PROVIDER_TIMEOUT_MS = 20_000;
export const MAX_INPUT_TOKENS = 3500;

export type LlmEnv = {
  [key:string]:string|undefined;
  GROQ_API_KEY?:string;
  GROQ_MODELS?:string;
  CLOUDFLARE_ACCOUNT_ID?:string;
  CLOUDFLARE_API_TOKEN?:string;
  CLOUDFLARE_MODEL?:string;
};

export function groqModels(env:LlmEnv): string[] {
  return env.GROQ_MODELS ? env.GROQ_MODELS.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_GROQ_MODELS;
}

const OpZ = z.object({
  opId: z.string(),
  targetElId: z.string(),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});
const HypZ = z.object({
  id: z.string().optional(),
  claim: z.string().min(8).max(500),
  evidenceMetricIds: z.array(z.string()).min(1).max(7),
  ops: z.array(OpZ).min(1).max(4),
  kind: z.enum(['attention', 'copy']).optional(),
});
export const LlmOutZ = z.object({
  hypotheses: z.array(HypZ).max(6),
  headlineCandidates: z.array(z.string().max(160)).max(5).optional(),
});

const OP_DOC = (OP_IDS as OpId[]).map((o) => `- ${o}: ${OP_LABELS[o]}${o === 'headline_rewrite' ? ' (copy op; params.to = the new headline)' : ''}`).join('\n');

export function systemPrompt(kind:LlmKind): string {
  return [
    'You are EYELINE, a careful landing-page attention analyst. A pixel-level attention model (trained on real eye-tracking of user interfaces) has measured where first-time visitors look. You turn those measurements into testable hypotheses.',
    'Rules:',
    '- Return ONLY a JSON object: {"hypotheses":[{"claim":string,"evidenceMetricIds":string[],"ops":[{"opId":string,"targetElId":string,"params"?:object}],"kind":"attention"|"copy"}],"headlineCandidates":string[]}',
    `- At most 3 hypotheses, each with 1 to 3 ops. evidenceMetricIds must be chosen from: ${METRIC_IDS.join(', ')}.`,
    '- targetElId must be one of the element ids given. Never invent ids.',
    `- opId must be one of:\n${OP_DOC}`,
    '- kind "attention" hypotheses use only attention ops. kind "copy" hypotheses use only headline_rewrite.',
    '- Copy: at most 12 words; use only facts, numbers and names that appear in the page text; no urgency or scarcity (no "hurry", "limited time", "only N left", "act now", "last chance"); no ALL CAPS.',
    '- Claims must cite the measured numbers. Never promise conversion lifts: attention is not conversion.',
    '- headlineCandidates: up to 3 clearer headline options following the copy rules (may be empty).',
    kind === 'reflect'
      ? '- This is the REFLECTION round: the "tried" list shows what was tested and the metric deltas (variant minus original). Propose DIFFERENT ops or targets that address why those did not raise M1 (CTA share) by 20%.'
      : '- Prioritise the goal: the founder wants visitors to take the stated action via the CTA element.',
  ].join('\n');
}

/** Rough token estimate (≈ 4 chars/token) and trimming to stay under MAX_INPUT_TOKENS. */
export function userPrompt(payload:DiagnosePayload): string {
  const p = { ...payload, pageText: payload.pageText.slice(0, 1500), elements: [...payload.elements] };
  let s = JSON.stringify(p);
  while (s.length / 4 > MAX_INPUT_TOKENS - 900 && p.elements.length > 8) {
    p.elements.pop();
    s = JSON.stringify(p);
  }
  return s;
}

type ChatResult = { content:string; tokensIn:number; tokensOut:number };
class ProviderError extends Error {
  constructor(public status:number, message:string) { super(message); }
}

async function postJson(url:string, headers:Record<string, string>, body:unknown, fetchImpl:typeof fetch): Promise<Record<string, unknown>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROVIDER_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) throw new ProviderError(res.status, text.slice(0, 300));
    return JSON.parse(text);
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    if ((e as Error).name === 'AbortError') throw new ProviderError(408, 'timeout after 20 s');
    throw new ProviderError(0, (e as Error).message);
  } finally {
    clearTimeout(timer);
  }
}

function groqBody(model:string, messages:unknown[], withReasoningParams:boolean) {
  const base = { model, messages, temperature: 0.2, max_completion_tokens: 2048, response_format: { type: 'json_object' } };
  if (!withReasoningParams) return base;
  if (model.startsWith('openai/gpt-oss')) return { ...base, reasoning_effort: 'low', include_reasoning: false };
  if (model.startsWith('qwen/')) return { ...base, reasoning_effort: 'none', reasoning_format: 'hidden' };
  return base;
}

async function callGroq(model:string, messages:unknown[], key:string, fetchImpl:typeof fetch): Promise<ChatResult> {
  const url = 'https://api.groq.com/openai/v1/chat/completions';
  let json:Record<string, unknown>;
  try {
    json = await postJson(url, { Authorization: `Bearer ${key}` }, groqBody(model, messages, true), fetchImpl);
  } catch (e) {
    // If Groq rejects a reasoning parameter for this model, retry once without them.
    if (e instanceof ProviderError && e.status === 400 && /reasoning|include_reasoning/i.test(e.message)) {
      json = await postJson(url, { Authorization: `Bearer ${key}` }, groqBody(model, messages, false), fetchImpl);
    } else throw e;
  }
  const choice = (json.choices as { message?:{ content?:string } }[]|undefined)?.[0];
  const usage = json.usage as { prompt_tokens?:number; completion_tokens?:number }|undefined;
  return { content: choice?.message?.content ?? '', tokensIn: usage?.prompt_tokens ?? 0, tokensOut: usage?.completion_tokens ?? 0 };
}

async function callCloudflare(env:LlmEnv, messages:unknown[], fetchImpl:typeof fetch): Promise<ChatResult> {
  const model = env.CLOUDFLARE_MODEL || '@cf/openai/gpt-oss-120b';
  const url = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/ai/v1/chat/completions`;
  const json = await postJson(url, { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` }, { model, messages, temperature: 0.2, max_tokens: 2048 }, fetchImpl);
  const choice = (json.choices as { message?:{ content?:string } }[]|undefined)?.[0];
  const usage = json.usage as { prompt_tokens?:number; completion_tokens?:number }|undefined;
  return { content: choice?.message?.content ?? '', tokensIn: usage?.prompt_tokens ?? 0, tokensOut: usage?.completion_tokens ?? 0 };
}

/** Extract the first JSON object from a model reply (tolerates code fences). */
export function parseJsonObject(text:string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(t); } catch { /* fall through */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error('no JSON object in reply');
}

export async function llmGateway(kind:LlmKind, payload:DiagnosePayload, env:LlmEnv, fetchImpl:typeof fetch = fetch): Promise<LlmOk|LlmFallback> {
  const steps:AgentStep[] = [];
  const messages = [
    { role: 'system', content: systemPrompt(kind) },
    { role: 'user', content: userPrompt(payload) },
  ];
  const providers:{ name:string; run:() => Promise<ChatResult> }[] = [];
  if (env.GROQ_API_KEY) for (const m of groqModels(env)) providers.push({ name: m, run: () => callGroq(m, messages, env.GROQ_API_KEY!, fetchImpl) });
  if (env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN) {
    const m = env.CLOUDFLARE_MODEL || '@cf/openai/gpt-oss-120b';
    providers.push({ name: m, run: () => callCloudflare(env, messages, fetchImpl) });
  }
  if (!providers.length) return { fallback: 'offline', reason: 'no LLM configured', steps };

  let lastReason = '';
  for (const p of providers) {
    const t0 = Date.now();
    try {
      const r = await p.run();
      const parsed = LlmOutZ.safeParse(parseJsonObject(r.content));
      if (!parsed.success) {
        lastReason = `${p.name} returned invalid JSON`;
        steps.push({ tool: `llm.${kind}`, summary: `${p.name}: reply failed schema validation, trying next provider`, ms: Date.now() - t0, model: p.name, tokensIn: r.tokensIn, tokensOut: r.tokensOut });
        continue;
      }
      const hypotheses:Hypothesis[] = parsed.data.hypotheses.map((h, i) => ({
        id: h.id ?? `h${i + 1}`,
        claim: h.claim,
        evidenceMetricIds: h.evidenceMetricIds,
        ops: h.ops.map((o) => ({ opId: o.opId as OpId, targetElId: o.targetElId, ...(o.params ? { params: o.params } : {}) })),
        kind: h.kind ?? (h.ops.every((o) => o.opId === 'headline_rewrite') ? 'copy' : 'attention'),
      }));
      // drop unknown op ids / metric ids here too (logged as steps); the client re-validates targets
      const unknownOps = hypotheses.flatMap((h) => h.ops.filter((o) => !(OP_IDS as string[]).includes(o.opId)).map((o) => o.opId));
      const unknownMetrics = hypotheses.flatMap((h) => h.evidenceMetricIds.filter((m) => !(METRIC_IDS as readonly string[]).includes(m)));
      steps.push({
        tool: `llm.${kind}`,
        summary: `${hypotheses.length} hypothes${hypotheses.length === 1 ? 'is' : 'es'} from ${p.name}${steps.length ? ' (after fallback)' : ''}`,
        ms: Date.now() - t0,
        model: p.name,
        tokensIn: r.tokensIn,
        tokensOut: r.tokensOut,
      });
      if (unknownOps.length || unknownMetrics.length) {
        steps.push({ tool: 'validate.schema', summary: `Dropped unknown ids: ${[...unknownOps, ...unknownMetrics].slice(0, 5).join(', ')}`, ms: 0 });
      }
      const clean = hypotheses
        .map((h) => ({ ...h, ops: h.ops.filter((o) => (OP_IDS as string[]).includes(o.opId)), evidenceMetricIds: h.evidenceMetricIds.filter((m) => (METRIC_IDS as readonly string[]).includes(m)) }))
        .filter((h) => h.ops.length && h.evidenceMetricIds.length);
      return { hypotheses: clean, headlineCandidates: (parsed.data.headlineCandidates ?? []).slice(0, 3), steps };
    } catch (e) {
      const err = e as ProviderError;
      lastReason = err.status === 429 ? `${p.name} rate-limited` : `${p.name} failed (${err.status || 'network'})`;
      steps.push({ tool: `llm.${kind}`, summary: `${lastReason}: trying next provider`, ms: Date.now() - t0 });
    }
  }
  const limited = steps.some((s) => /rate-limited/.test(s.summary));
  return { fallback: 'offline', reason: limited ? 'LLM rate-limited' : lastReason || 'all providers failed', steps };
}
