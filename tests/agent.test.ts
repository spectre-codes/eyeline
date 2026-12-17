// Agent orchestrator with fake deps: budgets, reflection, upload mode, guardrails, copy ops unscored.
import { describe, expect, it } from 'vitest';
import type { CaptureOut, El, GoalContract, Perception, RenderReq } from '@/lib/contracts';
import { runAgent, type AgentDeps } from '@/lib/agent/run';
import { buildPerception } from '@/lib/engine/perceive';
import { normalizeSum } from '@/lib/engine/model';

const W = 1440, H = 900, mapW = 360, mapH = 225;
const els:El[] = [
  { id: 'h', role: 'headline', bbox: [80, 200, 640, 120], text: 'Coffee roasted this week', color: '#222222', bg: '#fbf6ef', fontPx: 54, selector: 'h1' },
  { id: 'cta', role: 'cta_primary', bbox: [80, 420, 200, 44], text: 'Start my subscription', color: '#b3a291', bg: '#fbf6ef', fontPx: 15, selector: '.cta' },
  { id: 'hero', role: 'hero_media', bbox: [700, 100, 700, 720], selector: '.art' },
  { id: 'proof', role: 'social_proof', bbox: [80, 600, 500, 20], text: 'Trusted by 12,000 coffee lovers', selector: '.proof' },
];
const blob = (cx:number, cy:number) => {
  const m = new Float32Array(mapW * mapH);
  for (let y = 0; y < mapH; y++) for (let x = 0; x < mapW; x++) m[y * mapW + x] = Math.exp(-(((x + 0.5) * 4 - cx) ** 2 + ((y + 0.5) * 4 - cy) ** 2) / (2 * 120 ** 2));
  return normalizeSum(m);
};
const perceptionAt = (cx:number, cy:number, elements = els):Perception => buildPerception({ map: blob(cx, cy), mapW, mapH }, { durationS: 1, viewport: 'desktop', shotW: W, shotH: H, elements, ctaElId: 'cta' });
const shot = { viewport: 'desktop' as const, width: W, height: H, dataUrl: 'data:,' };
const capture:Pick<CaptureOut, 'shots'|'elements'|'pageText'|'palette'> = {
  shots: [shot], elements: { desktop: els, mobile: [] }, pageText: 'Brewly. Coffee roasted this week, at your door every 2 weeks. Trusted by 12,000 coffee lovers. Plans from $14.', palette: ['#fbf6ef', '#2b1d14', '#d13520', '#f8c645'],
};
const goal:GoalContract = { action: 'Start a subscription', audience: 'cold_ad', ctaElId: 'cta', source: 'url', url: 'https://example.com' };

function deps(over:Partial<AgentDeps> = {}) {
  const calls = { llm: 0, render: 0, perceive: 0 };
  const d:AgentDeps = {
    llm: async () => { calls.llm++; return { fallback: 'offline', reason: 'no LLM configured', steps: [] }; },
    render: async (req:RenderReq) => { calls.render++; return { shots: req.variants.map((v) => ({ variantId: v.id, shot, elements: els.map((e) => ({ ...e })), layout: { ctaInViewport: true, overlapsHeadline: false } })) }; },
    // every variant looks the same as the original → no improvement → reflection runs once
    perceive: async () => { calls.perceive++; return perceptionAt(1000, 400); },
    ...over,
  };
  return { d, calls };
}

describe('runAgent', () => {
  it('respects the budget: ≤ 2 LLM calls, ≤ 2 render calls, reflects exactly once', async () => {
    const { d, calls } = deps();
    const { result } = await runAgent({ goal, capture, baseline: perceptionAt(1000, 400) }, d);
    expect(calls.llm).toBe(2);
    expect(calls.render).toBe(2);
    expect(result.rounds).toBe(2);
    expect(result.mode).toBe('offline');
    expect(result.steps.some((s) => s.tool === 'agent.reflect')).toBe(true);
    expect(result.steps.at(-1)!.tool).toBe('agent.done');
    for (const v of result.variants) expect(result.variantHypothesis[v.id]).toBeDefined();
    // contrast_boost on a ΔE-far colour is rejected by the palette guardrail and never rendered
    const rejected = result.variants.filter((v) => v.status === 'rejected');
    expect(rejected.every((v) => !v.shot)).toBe(true);
  });

  it('stops after round 1 when a variant raises CTA share by ≥ 20%', async () => {
    const { d, calls } = deps({ perceive: async () => perceptionAt(180, 440) });
    const { result } = await runAgent({ goal, capture, baseline: perceptionAt(1000, 400) }, d);
    expect(calls.render).toBe(1);
    expect(result.rounds).toBe(1);
    expect(result.scores.some((s) => (s.deltas.M1_rel ?? 0) >= 0.2)).toBe(true);
  });

  it('upload runs: no render, CSS patch only, no scores', async () => {
    const { d, calls } = deps({ render: undefined });
    const { result } = await runAgent({ goal: { ...goal, source: 'upload', url: undefined }, capture, baseline: perceptionAt(1000, 400) }, d);
    expect(calls.render).toBe(0);
    expect(result.scores).toHaveLength(0);
    expect(result.steps.some((s) => s.tool === 'render.skip')).toBe(true);
    expect(result.variants.some((v) => v.css.includes('.cta'))).toBe(true);
  });

  it('LLM copy hypotheses are guarded and never scored by attention', async () => {
    const { d } = deps({
      llm: async () => ({
        hypotheses: [
          { id: 'a', claim: 'CTA gets little attention', evidenceMetricIds: ['M1'], kind: 'attention', ops: [{ opId: 'cta_emphasis', targetElId: 'cta' }] },
          { id: 'b', claim: 'Headline could be clearer', evidenceMetricIds: ['M3'], kind: 'copy', ops: [{ opId: 'headline_rewrite', targetElId: 'h', params: { to: 'Fresh coffee from Brewly, every 2 weeks' } }] },
          { id: 'c', claim: 'Add a trust badge', evidenceMetricIds: ['M3'], kind: 'copy', ops: [{ opId: 'headline_rewrite', targetElId: 'h', params: { to: 'SOC 2 certified coffee, hurry' } }] },
        ],
        headlineCandidates: [],
        steps: [{ tool: 'llm.diagnose', summary: '3 hypotheses', ms: 900, model: 'openai/gpt-oss-120b', tokensIn: 1200, tokensOut: 400 }],
      }),
      perceive: async () => perceptionAt(180, 440),
    });
    const { result } = await runAgent({ goal, capture, baseline: perceptionAt(1000, 400) }, d);
    expect(result.mode).toBe('llm');
    expect(result.tokens).toEqual({ in: 1200, out: 400 });
    const byHyp = (h:string) => result.variants.find((v) => result.variantHypothesis[v.id] === h)!;
    expect(byHyp('h2').status).toBe('ok');
    expect(result.scores.find((s) => s.variantId === byHyp('h2').id)).toBeUndefined();
    expect(byHyp('h3').status).toBe('rejected');
    expect(byHyp('h3').reasons.join(' ')).toMatch(/SOC 2|hurry/);
  });
});
