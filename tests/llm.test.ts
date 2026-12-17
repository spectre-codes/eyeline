// LLM gateway: fallback chain, 429 handling, reasoning-param retry, schema validation, offline fallback.
import { describe, expect, it } from 'vitest';
import type { DiagnosePayload } from '@/lib/contracts';
import { estimateTokens, llmGateway, systemPrompt, userPrompt, MAX_INPUT_TOKENS, MAX_COMPLETION_TOKENS } from '@/lib/server/llm';
import { LLM_ANSWER_RE, sanitizeHypotheses } from '@/lib/agent/run';

const payload:DiagnosePayload = {
  goal: { action: 'Start a subscription', audience: 'cold_ad', ctaElId: 'cta' },
  viewport: 'desktop',
  metrics: [{ id: 'M1', label: 'CTA attention share', value: 0.2, unit: '%' }],
  elements: [{ id: 'cta', role: 'cta_primary', text: 'Start', share: 0.2, rank: 5, bbox: [0, 0, 100, 40] }, { id: 'h', role: 'headline', text: 'Coffee', share: 20, rank: 1, bbox: [0, 0, 500, 80] }],
  pageText: 'Coffee delivered every 2 weeks.',
  palette: ['#ffffff'],
};

const reply = (content:unknown, usage = { prompt_tokens: 900, completion_tokens: 300 }) =>
  new Response(JSON.stringify({ choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }], usage }), { status: 200 });

const good = { hypotheses: [{ claim: 'The CTA gets 0.2% of attention', evidenceMetricIds: ['M1', 'M99'], ops: [{ opId: 'cta_emphasis', targetElId: 'cta' }, { opId: 'teleport', targetElId: 'cta' }], kind: 'attention' }], headlineCandidates: ['Fresh coffee every 2 weeks'] };

describe('llmGateway', () => {
  it('returns offline fallback when nothing is configured', async () => {
    const r = await llmGateway('diagnose', payload, {});
    expect(r).toMatchObject({ fallback: 'offline', reason: 'no LLM configured' });
  });

  it('sends gpt-oss without reasoning_format, falls through on 429, records tokens and model', async () => {
    const bodies:Record<string, unknown>[] = [];
    const fetchMock = (async (_url:string, init:RequestInit) => {
      const body = JSON.parse(String(init.body));
      bodies.push(body);
      if (body.model === 'openai/gpt-oss-120b') return new Response('rate limited', { status: 429 });
      return reply(good);
    }) as unknown as typeof fetch;
    const r = await llmGateway('diagnose', payload, { GROQ_API_KEY: 'k' }, fetchMock);
    expect('hypotheses' in r).toBe(true);
    if (!('hypotheses' in r)) return;
    expect(bodies[0]).toMatchObject({ model: 'openai/gpt-oss-120b', reasoning_effort: 'low', include_reasoning: false, max_completion_tokens: 1500, response_format: { type: 'json_object' } });
    expect(MAX_COMPLETION_TOKENS).toBe(1500);
    // a 429 moves on immediately: the very next request is the next model
    expect(bodies.map((b) => b.model)).toEqual(['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
    expect(bodies[0]).not.toHaveProperty('reasoning_format');
    const ok = r.steps.find((s) => s.model === 'openai/gpt-oss-20b')!;
    expect(ok).toMatchObject({ tokensIn: 900, tokensOut: 300 });
    expect(r.steps[0].summary).toMatch(/rate-limited/);
    // unknown op id and metric id dropped
    expect(r.hypotheses[0].ops.map((o) => o.opId)).toEqual(['cta_emphasis']);
    expect(r.hypotheses[0].evidenceMetricIds).toEqual(['M1']);
  });

  it('qwen gets reasoning_format hidden and no thinking; a 400 on reasoning params retries without them', async () => {
    const bodies:Record<string, unknown>[] = [];
    const fetchMock = (async (_url:string, init:RequestInit) => {
      const body = JSON.parse(String(init.body));
      bodies.push(body);
      if ('reasoning_effort' in body) return new Response('{"error":{"message":"reasoning_effort is not supported"}}', { status: 400 });
      return reply(good);
    }) as unknown as typeof fetch;
    const r = await llmGateway('reflect', payload, { GROQ_API_KEY: 'k', GROQ_MODELS: 'qwen/qwen3.8-27b' }, fetchMock);
    expect(bodies[0]).toMatchObject({ reasoning_format: 'hidden', reasoning_effort: 'none' });
    expect(bodies[1]).not.toHaveProperty('reasoning_effort');
    expect('hypotheses' in r).toBe(true);
  });

  it('invalid JSON from every provider → offline fallback', async () => {
    const fetchMock = (async () => reply('not json at all')) as unknown as typeof fetch;
    const r = await llmGateway('diagnose', payload, { GROQ_API_KEY: 'k' }, fetchMock);
    expect(r).toMatchObject({ fallback: 'offline' });
  });

  it('keeps system + user prompt under ≈ 2,000 tokens (conservative 3 chars/token)', () => {
    const big = { ...payload, elements: Array.from({ length: 40 }, (_, i) => ({ id: `e${i}`, role: 'other' as const, text: 'x'.repeat(80), share: 1, rank: i, bbox: [0, 0, 10, 10] as [number, number, number, number] })), pageText: 'y'.repeat(5000) };
    expect(MAX_INPUT_TOKENS).toBe(2000);
    for (const kind of ['diagnose', 'reflect'] as const) {
      expect(estimateTokens(systemPrompt(kind)) + estimateTokens(userPrompt(big, kind))).toBeLessThanOrEqual(MAX_INPUT_TOKENS);
    }
  });

  it('a reply cut off at the completion cap counts as invalid and moves to the next model', async () => {
    const seen:string[] = [];
    const fetchMock = (async (_url:string, init:RequestInit) => {
      const body = JSON.parse(String(init.body));
      seen.push(body.model);
      if (body.model === 'openai/gpt-oss-120b') return new Response(JSON.stringify({ choices: [{ message: { content: '{"hypotheses":[{"claim":"tru' }, finish_reason: 'length' }], usage: { prompt_tokens: 1700, completion_tokens: 1500 } }), { status: 200 });
      return reply(good);
    }) as unknown as typeof fetch;
    const r = await llmGateway('diagnose', payload, { GROQ_API_KEY: 'k' }, fetchMock);
    expect(seen).toEqual(['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
    expect(r.steps[0]).toMatchObject({ model: 'openai/gpt-oss-120b', tokensIn: 1700, tokensOut: 1500 });
    expect(r.steps[0].summary).toMatch(/cut off/);
    expect('hypotheses' in r).toBe(true);
  });

  it('never calls Cloudflare (or anything but Groq), even if Cloudflare env vars are present', async () => {
    const urls:string[] = [];
    const fetchMock = (async (url:string) => { urls.push(url); return new Response('rate limited', { status: 429 }); }) as unknown as typeof fetch;
    const r = await llmGateway('diagnose', payload, { GROQ_API_KEY: 'k', CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 't' }, fetchMock);
    expect(urls).toHaveLength(3);
    expect(urls.every((u) => u.startsWith('https://api.groq.com/'))).toBe(true);
    expect(r).toMatchObject({ fallback: 'offline', reason: 'LLM rate-limited' });
  });
});

describe('llmGateway failure reporting (the real error reaches the agent log)', () => {
  // a fake Groq-shaped key, built at runtime so no key-shaped literal is committed
  const KEY = ['gsk', 'TESTKEY0123456789abcdef'].join('_');

  it('a transport failure names the cause (ENOTFOUND…), not just "network"', async () => {
    const fetchMock = (async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND api.groq.com' } }); }) as unknown as typeof fetch;
    const r = await llmGateway('diagnose', payload, { GROQ_API_KEY: KEY }, fetchMock);
    expect(r).toMatchObject({ fallback: 'offline' });
    expect(r.steps).toHaveLength(3);
    expect(r.steps[0].summary).toBe('openai/gpt-oss-120b failed (no HTTP response ENOTFOUND: fetch failed: getaddrinfo ENOTFOUND api.groq.com): trying the next model');
    // failed steps carry no model: a step's model means "this model answered"
    expect(r.steps.every((s) => s.model === undefined)).toBe(true);
  });

  it('an HTTP error shows status, Groq error code and message; the key never appears', async () => {
    const fetchMock = (async () => new Response(JSON.stringify({ error: { message: `Invalid API Key ${KEY} for Bearer ${KEY}`, type: 'invalid_request_error', code: 'invalid_api_key' } }), { status: 401 })) as unknown as typeof fetch;
    const r = await llmGateway('diagnose', payload, { GROQ_API_KEY: KEY }, fetchMock);
    expect(r.steps[0].summary).toMatch(/^openai\/gpt-oss-120b failed \(HTTP 401 invalid_api_key: Invalid API Key \[key\] for Bearer \[key\]\)/);
    expect(JSON.stringify(r)).not.toContain(KEY);
  });

  it('a pasted key with a newline is trimmed; a non-ASCII character is reported and never sent', async () => {
    const auth:string[] = [];
    const ok = (async (_u:string, init:RequestInit) => { auth.push((init.headers as Record<string, string>).Authorization); return reply(good); }) as unknown as typeof fetch;
    await llmGateway('diagnose', payload, { GROQ_API_KEY: `${KEY}\n` }, ok);
    expect(auth).toEqual([`Bearer ${KEY}`]);
    let calls = 0;
    const never = (async () => { calls++; return reply(good); }) as unknown as typeof fetch;
    const r = await llmGateway('diagnose', payload, { GROQ_API_KEY: `${KEY.slice(0, 8)}\u2019${KEY.slice(8)}` }, never);
    expect(calls).toBe(0);
    expect(r).toMatchObject({ fallback: 'offline', reason: 'GROQ_API_KEY is malformed' });
    expect(r.steps[0].summary).toMatch(/non-ASCII/);
  });

  it('HTTP 400 json_validate_failed (JSON mode): the reply is salvaged from failed_generation', async () => {
    const seen:string[] = [];
    const fetchMock = (async (_u:string, init:RequestInit) => {
      const body = JSON.parse(String(init.body)); seen.push(body.model);
      return new Response(JSON.stringify({ error: { message: 'Failed to generate JSON. Please adjust your prompt.', type: 'invalid_request_error', code: 'json_validate_failed', failed_generation: '```json\n' + JSON.stringify(good) + '\n```' } }), { status: 400 });
    }) as unknown as typeof fetch;
    const r = await llmGateway('diagnose', payload, { GROQ_API_KEY: KEY, GROQ_MODELS: 'qwen/qwen3.8-27b' }, fetchMock);
    expect(seen).toEqual(['qwen/qwen3.8-27b']); // no reasoning-param retry for a JSON failure
    expect('hypotheses' in r).toBe(true);
    expect(r.steps[0].summary).toMatch(/json_validate_failed\); recovered/);
    // one step with a model per answer, and it is the one the HUD counts as an LLM answer
    expect(r.steps.filter((x) => x.model)).toHaveLength(1);
    expect(r.steps.find((x) => x.model)!.summary).toMatch(LLM_ANSWER_RE);
    expect(r.steps.at(-1)!.summary).not.toMatch(/after fallback/);
  });

  it('json_validate_failed with nothing usable moves on and says why', async () => {
    const fetchMock = (async (_u:string, init:RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (body.model === 'qwen/qwen3.8-27b') return new Response(JSON.stringify({ error: { message: 'Failed to generate JSON.', code: 'json_validate_failed', failed_generation: 'Sure! Here are some ideas' } }), { status: 400 });
      return reply(good);
    }) as unknown as typeof fetch;
    const r = await llmGateway('diagnose', payload, { GROQ_API_KEY: KEY, GROQ_MODELS: 'qwen/qwen3.8-27b,openai/gpt-oss-20b' }, fetchMock);
    expect(r.steps[0].summary).toBe('qwen/qwen3.8-27b failed (HTTP 400 json_validate_failed: Failed to generate JSON.): trying the next model');
    expect('hypotheses' in r).toBe(true);
  });
});

describe('sanitizeHypotheses (client-side re-validation)', () => {
  it('drops unknown targets, mixes of copy/attention ops, and caps to 3', () => {
    const ids = new Set(['cta', 'h']);
    const { kept, dropped } = sanitizeHypotheses([
      { id: 'x', claim: 'a valid claim here', evidenceMetricIds: ['M1'], kind: 'attention', ops: [{ opId: 'cta_emphasis', targetElId: 'cta' }, { opId: 'headline_rewrite', targetElId: 'h', params: { to: 'x' } }] },
      { id: 'y', claim: 'targets a ghost element', evidenceMetricIds: ['M1'], kind: 'attention', ops: [{ opId: 'cta_scale', targetElId: 'ghost' }] },
      { id: 'z', claim: 'copy only claim', evidenceMetricIds: ['M3'], kind: 'copy', ops: [{ opId: 'headline_rewrite', targetElId: 'h', params: { to: 'Fresh coffee' } }] },
    ], ids, 'h');
    expect(kept.map((h) => [h.id, h.kind, h.ops.map((o) => o.opId)])).toEqual([['h1', 'attention', ['cta_emphasis']], ['h2', 'copy', ['headline_rewrite']]]);
    expect(dropped.length).toBe(3);
  });
});

describe('plain-language output', () => {
  it('the prompt describes the field in plain words and forbids identifiers in prose', () => {
    for (const kind of ['diagnose', 'reflect'] as const) {
      const sys = systemPrompt(kind);
      expect(sys).toMatch(/Input field ctaFairShare is the CTA's fair share/);
      expect(sys).toMatch(/Never put field names or ids in prose: no camelCase or snake_case words/);
      expect(sys).not.toMatch(/\bfairShare =/);
    }
  });
  it('post-validates: a leaked field name is replaced and the fix is logged', async () => {
    const leaky = {
      hypotheses: [
        { claim: 'CTA gets only 0.14% attention (fairShare 0.21) while M4 is 41%', evidenceMetricIds: ['M1'], ops: [{ opId: 'cta_emphasis', targetElId: 'cta' }], kind: 'attention' },
        { claim: 'Headline could be clearer', evidenceMetricIds: ['M3'], ops: [{ opId: 'headline_rewrite', targetElId: 'h', params: { to: 'Coffee every 2 weeks, ctaFairShare' } }], kind: 'copy' },
      ],
      headlineCandidates: ['Coffee every 2 weeks'],
    };
    const r = await llmGateway('diagnose', payload, { GROQ_API_KEY: 'k' }, (async () => reply(leaky)) as unknown as typeof fetch);
    if (!('hypotheses' in r)) throw new Error('expected hypotheses');
    expect(r.hypotheses[0].claim).toBe('CTA gets only 0.14% attention (fair share 0.21) while attention leak is 41%');
    expect(r.hypotheses[1].ops[0].params?.to).toBe('Coffee every 2 weeks, fair share');
    expect(r.steps[0].summary).toMatch(/plain-language fix: fairShare → fair share, M4 → attention leak, ctaFairShare → fair share/);
  });
});
