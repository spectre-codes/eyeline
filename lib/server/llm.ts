// LLM gateway for diagnose / reflect. Chain (Groq free tier only):
//   openai/gpt-oss-120b → openai/gpt-oss-20b → qwen/qwen3.8-27b → { fallback: 'offline' } (the client
//   runs the deterministic offline rules).
//
// Free tier ≈ 8K tokens/min per model, so every call is small: prompt (system + user) capped at
// ≈ MAX_INPUT_TOKENS, reasoning_effort 'low', max_completion_tokens MAX_COMPLETION_TOKENS. A 429 moves
// to the next model IMMEDIATELY (no retry wait). A reply cut off at the completion cap
// (finish_reason 'length') counts as invalid and also moves on.
//
// Groq reasoning parameters (console.groq.com/docs/reasoning):
//   gpt-oss-*: reasoning_effort low|medium|high; `reasoning_format` is NOT supported → we send
//              include_reasoning:false to keep reasoning text out of the reply.
//   qwen/qwen3.8-27b: reasoning_effort + reasoning_format 'hidden' (required with JSON mode).
// If Groq rejects a reasoning parameter (400), the same model is retried once without them.
import { z } from 'zod';
import {
  METRIC_IDS, OP_IDS, OP_LABELS,
  type AgentStep, type DiagnosePayload, type Hypothesis, type LlmFallback, type LlmKind, type LlmOk, type OpId,
} from '../contracts';
import { plainProse } from '../agent/plainProse';

export const DEFAULT_GROQ_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];
export const PROVIDER_TIMEOUT_MS = 20_000;
/** whole chain must finish inside the 60 s function limit */
export const CHAIN_DEADLINE_MS = 50_000;
/** system + user prompt budget (estimated tokens) */
export const MAX_INPUT_TOKENS = 2000;
export const MAX_COMPLETION_TOKENS = 1500;
export const REASONING_EFFORT = 'low';

export type LlmEnv = {
  [key:string]:string|undefined;
  GROQ_API_KEY?:string;
  GROQ_MODELS?:string;
};

export function groqModels(env:LlmEnv): string[] {
  return env.GROQ_MODELS ? env.GROQ_MODELS.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_GROQ_MODELS;
}

/** Conservative token estimate for JSON-heavy prompts (≈ 3 chars per token). */
export const estimateTokens = (s:string) => Math.ceil(s.length / 3);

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
    'You are EYELINE, a careful landing-page attention analyst. A pixel-level attention model (trained on real eye-tracking of user interfaces) measured where first-time visitors look in the first second. Turn the measurements into testable hypotheses.',
    'Metrics: M1 CTA share of attention (%), M2 CTA rank by attention density, M3 headline share (%), M4 attention leak to nav/logos/hero media/other (%), M5 CTA text contrast (:1, pass = WCAG AA), M6 mobile tap target (px), M7 elements above the fold. Input field ctaFairShare is the CTA\'s fair share: its attention share ÷ its share of the screen area (1.0 = the attention its size alone earns). Element share is %.',
    'Rules:',
    '- Return ONLY a JSON object: {"hypotheses":[{"claim":string,"evidenceMetricIds":string[],"ops":[{"opId":string,"targetElId":string,"params"?:object}],"kind":"attention"|"copy"}],"headlineCandidates":string[]}',
    `- At most 3 hypotheses, each with 1 to 3 ops. evidenceMetricIds from: ${METRIC_IDS.join(', ')}.`,
    '- targetElId must be one of the element ids given. Never invent ids.',
    `- opId must be one of:\n${OP_DOC}`,
    '- kind "attention" hypotheses use only attention ops. kind "copy" hypotheses use only headline_rewrite.',
    '- Copy: at most 12 words; only facts, numbers and names from the page text; no urgency or scarcity ("hurry", "limited time", "only N left", "act now", "last chance"); no ALL CAPS.',
    '- Claims cite the measured numbers, briefly. Never promise conversion lifts: attention is not conversion.',
    '- Write claims and headlines in plain English for a founder. Never put field names or ids in prose: no camelCase or snake_case words, no metric ids, no element or op ids. Write "fair share", not ctaFairShare or fairShareAfter; "CTA attention share", not M1.',
    '- headlineCandidates: up to 3 clearer headlines following the copy rules (may be empty).',
    kind === 'reflect'
      ? '- REFLECTION round: "tried" lists what was tested with deltas (variant minus original; input field fairShareAfter = the variant\'s CTA fair share). None reached fair share 1.0 or gained +0.15 fair share with +20% relative. Propose DIFFERENT ops or targets that address why.'
      : '- Prioritise the goal: the founder wants visitors to take the stated action via the CTA element.',
  ].join('\n');
}

/**
 * Compact user prompt, trimmed until system + user fit in MAX_INPUT_TOKENS: metric labels are dropped
 * (the system prompt has the legend), then page text and the lowest-share elements are cut.
 */
export function userPrompt(payload:DiagnosePayload, kind:LlmKind = payload.tried ? 'reflect' : 'diagnose'): string {
  const budget = MAX_INPUT_TOKENS - estimateTokens(systemPrompt(kind));
  const p = {
    ...payload,
    metrics: payload.metrics.map(({ id, value, unit, pass }) => ({ id, value, ...(unit ? { unit } : {}), ...(pass === undefined ? {} : { pass }) })),
    elements: payload.elements.map((e) => ({ ...e, text: e.text?.slice(0, 60) })),
    pageText: payload.pageText.slice(0, 1200),
  };
  let s = JSON.stringify(p);
  while (estimateTokens(s) > budget) {
    if (p.pageText.length > 400) p.pageText = p.pageText.slice(0, Math.max(400, p.pageText.length - 200));
    else if (p.elements.length > 8) p.elements.pop();
    else if (p.tried && p.tried.some((t) => t.reasons.length)) p.tried = p.tried.map((t) => ({ ...t, reasons: t.reasons.slice(0, 1).map((r) => r.slice(0, 80)) }));
    else break;
    s = JSON.stringify(p);
  }
  return s;
}

type ChatResult = { content:string; tokensIn:number; tokensOut:number; finishReason?:string };
class ProviderError extends Error {
  constructor(public status:number, message:string) { super(message); }
}

async function postJson(url:string, headers:Record<string, string>, body:unknown, fetchImpl:typeof fetch, timeoutMs:number): Promise<Record<string, unknown>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) throw new ProviderError(res.status, text.slice(0, 300));
    return JSON.parse(text);
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    if ((e as Error).name === 'AbortError') throw new ProviderError(408, `timeout after ${Math.round(timeoutMs / 1000)} s`);
    throw new ProviderError(0, (e as Error).message);
  } finally {
    clearTimeout(timer);
  }
}

export function groqBody(model:string, messages:unknown[], withReasoningParams:boolean) {
  const base = { model, messages, temperature: 0.2, max_completion_tokens: MAX_COMPLETION_TOKENS, response_format: { type: 'json_object' } };
  if (!withReasoningParams) return base;
  if (model.startsWith('openai/gpt-oss')) return { ...base, reasoning_effort: REASONING_EFFORT, include_reasoning: false };
  if (model.startsWith('qwen/')) return { ...base, reasoning_effort: REASONING_EFFORT, reasoning_format: 'hidden' };
  return base;
}

export async function callGroq(model:string, messages:unknown[], key:string, fetchImpl:typeof fetch, timeoutMs = PROVIDER_TIMEOUT_MS): Promise<ChatResult> {
  const url = 'https://api.groq.com/openai/v1/chat/completions';
  let json:Record<string, unknown>;
  try {
    json = await postJson(url, { Authorization: `Bearer ${key}` }, groqBody(model, messages, true), fetchImpl, timeoutMs);
  } catch (e) {
    if (e instanceof ProviderError && e.status === 400 && /reasoning|include_reasoning/i.test(e.message)) {
      json = await postJson(url, { Authorization: `Bearer ${key}` }, groqBody(model, messages, false), fetchImpl, timeoutMs);
    } else throw e;
  }
  const choice = (json.choices as { message?:{ content?:string }; finish_reason?:string }[]|undefined)?.[0];
  const usage = json.usage as { prompt_tokens?:number; completion_tokens?:number }|undefined;
  return { content: choice?.message?.content ?? '', tokensIn: usage?.prompt_tokens ?? 0, tokensOut: usage?.completion_tokens ?? 0, finishReason: choice?.finish_reason };
}

/** Extract the first JSON object from a model reply (tolerates code fences). */
export function parseJsonObject(text:string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(t); } catch { /* fall through */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error('no JSON object in reply');
}

export function buildMessages(kind:LlmKind, payload:DiagnosePayload) {
  return [
    { role: 'system', content: systemPrompt(kind) },
    { role: 'user', content: userPrompt(payload, kind) },
  ];
}

export async function llmGateway(kind:LlmKind, payload:DiagnosePayload, env:LlmEnv, fetchImpl:typeof fetch = fetch, now:() => number = Date.now): Promise<LlmOk|LlmFallback> {
  const steps:AgentStep[] = [];
  if (!env.GROQ_API_KEY) return { fallback: 'offline', reason: 'no LLM configured', steps };
  const messages = buildMessages(kind, payload);
  const started = now();
  let lastReason = '';
  for (const model of groqModels(env)) {
    const left = CHAIN_DEADLINE_MS - (now() - started);
    if (left < 3000) { lastReason = 'LLM time budget used'; break; }
    const t0 = now();
    let r:ChatResult;
    try {
      r = await callGroq(model, messages, env.GROQ_API_KEY, fetchImpl, Math.min(PROVIDER_TIMEOUT_MS, left));
    } catch (e) {
      const err = e as ProviderError;
      lastReason = err.status === 429 ? `${model} rate-limited` : `${model} failed (${err.status || 'network'})`;
      steps.push({ tool: `llm.${kind}`, summary: `${lastReason}: trying the next model`, ms: now() - t0 });
      continue;
    }
    const ms = now() - t0;
    if (r.finishReason === 'length') {
      lastReason = `${model} reply truncated`;
      steps.push({ tool: `llm.${kind}`, summary: `${model}: reply cut off at ${MAX_COMPLETION_TOKENS} completion tokens, trying the next model`, ms, model, tokensIn: r.tokensIn, tokensOut: r.tokensOut });
      continue;
    }
    let parsed:ReturnType<typeof LlmOutZ.safeParse>;
    try { parsed = LlmOutZ.safeParse(parseJsonObject(r.content)); } catch { parsed = LlmOutZ.safeParse(null); }
    if (!parsed.success) {
      lastReason = `${model} returned invalid JSON`;
      steps.push({ tool: `llm.${kind}`, summary: `${model}: reply failed schema validation, trying the next model`, ms, model, tokensIn: r.tokensIn, tokensOut: r.tokensOut });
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
    // safety net: field names / ids that leaked into founder-facing prose become plain words
    const proseCtx = { elements: payload.elements, pageText: payload.pageText };
    const fixes:string[] = [];
    const plain = (t:string) => { const f = plainProse(t, proseCtx); fixes.push(...f.replaced); return f.text; };
    for (const h of hypotheses) {
      h.claim = plain(h.claim);
      for (const o of h.ops) if (o.opId === 'headline_rewrite' && typeof o.params?.to === 'string') o.params = { ...o.params, to: plain(o.params.to) };
    }
    const headlineCandidates = (parsed.data.headlineCandidates ?? []).slice(0, 3).map(plain);
    steps.push({
      tool: `llm.${kind}`,
      summary: `${hypotheses.length} hypothes${hypotheses.length === 1 ? 'is' : 'es'} from ${model}${steps.length ? ' (after fallback)' : ''}${fixes.length ? `; plain-language fix: ${[...new Set(fixes)].slice(0, 4).join(', ')}` : ''}`,
      ms,
      model,
      tokensIn: r.tokensIn,
      tokensOut: r.tokensOut,
    });
    if (unknownOps.length || unknownMetrics.length) {
      steps.push({ tool: 'validate.schema', summary: `Dropped unknown ids: ${[...unknownOps, ...unknownMetrics].slice(0, 5).join(', ')}`, ms: 0 });
    }
    const clean = hypotheses
      .map((h) => ({ ...h, ops: h.ops.filter((o) => (OP_IDS as string[]).includes(o.opId)), evidenceMetricIds: h.evidenceMetricIds.filter((m) => (METRIC_IDS as readonly string[]).includes(m)) }))
      .filter((h) => h.ops.length && h.evidenceMetricIds.length);
    return { hypotheses: clean, headlineCandidates, steps };
  }
  const limited = steps.some((s) => /rate-limited/.test(s.summary));
  return { fallback: 'offline', reason: limited ? 'LLM rate-limited' : lastReason || 'all models failed', steps };
}
