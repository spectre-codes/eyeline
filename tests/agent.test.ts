// Agent orchestrator with fake deps: budgets, reflection, upload mode, guardrails, copy ops unscored.
import { describe, expect, it } from 'vitest';
import type { CaptureOut, El, GoalContract, Perception, RenderReq } from '@/lib/contracts';
import { budgetLabel, budgetStopReason, HEALTHY_REASON, meetsStopRule, NO_VARIANT_SCORED, runAgent, stopRuleMetReason, topScoredVariant, type AgentDeps } from '@/lib/agent/run';
import { buildVariant, pickContrastColor } from '@/lib/engine/ops';
import { checkDeclutter } from '@/lib/engine/guardrails';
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
    // budget ran out without meeting the stop rule: explicit reason with real numbers (offline: rounds)
    expect(result.stopReason).toMatch(/^Stopped at budget \(2\/2 rounds, offline rules\): no variant met the stop rule; best v\d+ no change in CTA attention share, fair share [+−]\d\.\d{3}\. Weak evidence — consider not shipping\.$/);
    expect(result.stopReasonBlind).toBe('Stopped at budget (2/2 rounds, offline rules): no variant met the stop rule; details hidden until your review.');
    expect(result.steps.find((s) => s.tool === 'agent.stop')!.summary).toBe(result.stopReasonBlind);
  });

  it('stops after round 1 when a variant meets the stop rule (fair share ≥ 1.0)', async () => {
    const { d, calls } = deps({ perceive: async () => perceptionAt(180, 440) });
    const { result } = await runAgent({ goal, capture, baseline: perceptionAt(1000, 400) }, d);
    expect(calls.render).toBe(1);
    expect(result.rounds).toBe(1);
    expect(result.scores.some((s) => (s.deltas.M1_rel ?? 0) >= 0.2)).toBe(true);
    expect(result.topScore?.variantId).toBe(topScoredVariant(result.scores, result.variants));
    expect(result.topScore?.variantId).toBeTruthy();
    // revealed reason: names the variant and its numbers; blind reason and the agent log do not
    expect(result.stopReason).toMatch(/^v\d+ met the stop rule \(fair share ≥ 1\.0, or ≥ \+20% relative with ≥ \+0\.15 fair share\): CTA attention \+\d+\.\d+ pp \(\+\d+% relative\), fair share \d+\.\d{3} → \d+\.\d{3}/);
    expect(result.stopReason).not.toMatch(/hidden/);
    expect(result.stopReasonBlind).toBe('A variant met the stop rule (fair share ≥ 1.0, or ≥ +20% relative with ≥ +0.15 fair share); details hidden until your review.');
    const stop = result.steps.find((x) => x.tool === 'agent.stop')!;
    expect(stop.summary).not.toMatch(/\bv\d+\b|pp\b|→/);
  });

  it('upload runs: no render, CSS patch only, no scores', async () => {
    const { d, calls } = deps({ render: undefined });
    const { result } = await runAgent({ goal: { ...goal, source: 'upload', url: undefined }, capture, baseline: perceptionAt(1000, 400) }, d);
    expect(calls.render).toBe(0);
    expect(result.scores).toHaveLength(0);
    expect(result.steps.some((s) => s.tool === 'render.skip')).toBe(true);
    expect(result.variants.some((v) => v.css.includes('.cta'))).toBe(true);
    expect(result.topScore).toEqual({ variantId: null, reason: NO_VARIANT_SCORED });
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
    // the rejection is backed by measured rows, and every variant has a full set of checks
    const h3 = byHyp('h3').guardChecks!;
    expect(h3.find((c) => c.check === 'grounding')).toMatchObject({ value: 1, limit: 0, result: 'fail' });
    expect(h3.find((c) => c.check === 'dark_patterns')).toMatchObject({ value: 1, limit: 0, result: 'fail' });
    expect(h3.filter((c) => c.check.startsWith('layout_')).every((c) => c.result === 'n/a' && /rejected before render/.test(c.detail ?? ''))).toBe(true);
    expect(byHyp('h2').guardChecks!.find((c) => c.check === 'grounding')).toMatchObject({ value: 0, result: 'pass' });
    for (const v of result.variants) {
      const kinds = new Set(v.guardChecks!.map((c) => c.check));
      for (const k of ['contrast', 'palette', 'copy_length', 'dark_patterns', 'grounding', 'declutter_target', 'layout_viewport', 'layout_overlap'] as const) expect(kinds.has(k)).toBe(true);
    }
    // a rendered style variant carries the measured layout and its contrast ratio
    const h1 = byHyp('h1').guardChecks!;
    expect(h1.find((c) => c.check === 'layout_viewport')).toMatchObject({ result: 'pass', detail: 'yes' });
    expect(h1.find((c) => c.check === 'contrast')!.value).toBeGreaterThanOrEqual(4.5);
    expect(h1.find((c) => c.check === 'dark_patterns')).toMatchObject({ result: 'n/a', value: null });
  });

  it('+20 % relative on a tiny base is NOT enough: needs +0.15 fair share too → reflects', async () => {
    // baseline attention far from the CTA; the variant moves it slightly closer: big relative, tiny absolute
    // CTA share ≈ 0.1 % (fair share ≈ 0.14) → ≈ 0.16 %: about +60 % relative, but only ≈ +0.09 fair share
    const { d, calls } = deps({ perceive: async () => perceptionAt(525, 442) });
    const { result } = await runAgent({ goal, capture, baseline: perceptionAt(545, 442) }, d);
    const st = result.ctaStats[0];
    expect(st.relChangePct).toBeGreaterThanOrEqual(20);
    expect(st.fairShareAfter - st.fairShareBefore).toBeLessThan(0.15);
    expect(meetsStopRule(st)).toBe(false);
    expect(calls.render).toBe(2);
    expect(result.rounds).toBe(2);
    expect(result.outcome).toBe('experiments');
  });

  it('healthy page (fair share ≥ 1.0 AND contrast passes): no experiment, no LLM/render call', async () => {
    const okEls = els.map((e) => (e.id === 'cta' ? { ...e, color: '#ffffff', bg: '#1d4ed8' } : e));
    const base = perceptionAt(180, 442, okEls);
    const { d, calls } = deps();
    const { result } = await runAgent({ goal, capture: { ...capture, elements: { desktop: okEls, mobile: [] } }, baseline: base }, d);
    expect(result.baselineFairShare).toBeGreaterThanOrEqual(1);
    expect(result.outcome).toBe('healthy');
    expect(result.stopReason).toBe(HEALTHY_REASON);
    expect(result.steps.find((s) => s.tool === 'agent.stop')!.summary).toContain(HEALTHY_REASON);
    expect(result.variants).toHaveLength(0);
    expect(calls).toEqual({ llm: 0, render: 0, perceive: 0 });
  });

  it('a big fair share with FAILING contrast is not healthy: the agent still experiments', async () => {
    const { d, calls } = deps();
    const { result } = await runAgent({ goal, capture, baseline: perceptionAt(180, 442) }, d);
    expect(result.baselineFairShare).toBeGreaterThanOrEqual(1);
    expect(result.outcome).toBe('experiments');
    expect(calls.llm).toBeGreaterThan(0);
  });
});

describe('contrast_boost', () => {
  const cta = els.find((e) => e.id === 'cta')!;
  it('uses a brand palette colour first when one reaches AA (no palette-guardrail rejection)', () => {
    const pick = pickContrastColor(cta, { elements: els, palette: capture.palette });
    expect(pick?.source).toBe('palette');
    const v = buildVariant('v', [{ opId: 'contrast_boost', targetElId: 'cta' }], { elements: els, palette: capture.palette });
    expect(v.css).toMatch(/brand palette colour/);
  });
  it('synthesizes a colour only when no palette colour reaches AA', () => {
    const pick = pickContrastColor(cta, { elements: els, palette: ['#fbf6ef', '#f8c645'] });
    expect(pick?.source).toBe('synthesized');
    expect(pick?.color).not.toBeNull();
  });
});

describe('guardrails see the effective style of a combined variant', () => {
  it('cta_scale + cta_emphasis is checked on the NEW colours (not rejected for the old 2.3:1)', () => {
    const v = buildVariant('v', [{ opId: 'cta_scale', targetElId: 'cta' }, { opId: 'cta_emphasis', targetElId: 'cta' }], { elements: els, palette: capture.palette });
    expect(v.styleChanges).toHaveLength(1);
    expect(v.styleChanges[0].color).not.toBe('#b3a291');
    expect(v.styleChanges[0].fontPx).toBeCloseTo(16.5, 5);
  });
  it('cta_scale alone still keeps (and is judged on) the failing original colours', () => {
    const v = buildVariant('v', [{ opId: 'cta_scale', targetElId: 'cta' }], { elements: els, palette: capture.palette });
    expect(v.styleChanges[0].color).toBe('#b3a291');
  });
});


describe('budget stop reason', () => {
  const st = (variantId:string, d:number, rel:number, before:number, after:number) =>
    ({ variantId, ctaShareBefore: 0.251, ctaShareAfter: 0.251 + d, ctaDeltaPp: d, fairShareBefore: before, fairShareAfter: after, relChangePct: rel, noChange: false });
  it('names the best variant with its real pp, relative and fair-share change', () => {
    const r = budgetStopReason('budget', budgetLabel(2, 2, 2), [st('v1', 0.072, 28.8, 0.414, 0.441), st('v4', 0.091, 36.3, 0.414, 0.467), st('v2', -0.024, -9.7, 0.414, 0.381)]);
    expect(r.full).toBe('Stopped at budget (2/2 LLM calls): no variant met the stop rule; best v4 +0.091 pp (+36% relative), fair share +0.053. Weak evidence — consider not shipping.');
    expect(r.blind).toBe('Stopped at budget (2/2 LLM calls): no variant met the stop rule; details hidden until your review.');
  });
  it('stop rule met: the revealed reason names the variant and numbers, the blind one does not', () => {
    const st = (variantId:string, after:number, rel:number, fsB:number, fsA:number) => ({ variantId, ctaShareBefore: 0.25, ctaShareAfter: after, ctaDeltaPp: Math.round((after - 0.25) * 1000) / 1000, fairShareBefore: fsB, fairShareAfter: fsA, relChangePct: rel, noChange: false });
    const r = stopRuleMetReason([st('v1', 0.3, 10, 0.214, 0.4), st('v2', 1.1, 340, 0.214, 1.04)], 'RULE', false);
    expect(r.full).toBe('v2 met the stop rule (RULE): CTA attention +0.850 pp (+340% relative), fair share 0.214 → 1.040.');
    expect(r.blind).toBe('A variant met the stop rule (RULE); details hidden until your review.');
    expect(stopRuleMetReason([st('r1', 1.1, 340, 0.214, 1.04), st('v3', 1.0, 300, 0.214, 1.01)], 'RULE', true).full)
      .toBe('r1 met the stop rule after one reflection round (RULE): CTA attention +0.850 pp (+340% relative), fair share 0.214 → 1.040 (2 variants met it; this one has the highest fair share).');
  });

  it('labels the budget honestly when the LLM did not answer every call', () => {
    expect(budgetLabel(2, 1, 2)).toBe('2/2 LLM calls, 1 answered by offline rules');
    expect(budgetLabel(2, 0, 2)).toBe('2/2 rounds, offline rules');
  });
  it('says there is no evidence when nothing could be scored', () => {
    expect(budgetStopReason('no_render', '1/2 rounds, offline rules', []).full).toMatch(/uploads? cannot be rendered.*No attention evidence either way/);
    expect(budgetStopReason('nothing_scored', '1/2 LLM calls', []).full).toBe('Stopped (1/2 LLM calls): no variant passed the guardrails and rendered, so none was scored. No attention evidence either way: test the CSS patch with the A/B plan.');
    expect(budgetStopReason('nothing_scored', '1/2 LLM calls', [], { copyOnly: true }).full).toBe('Stopped (1/2 LLM calls): only copy changes passed the guardrails, and copy is never scored by attention. No attention evidence either way: test the CSS patch with the A/B plan.');
  });
});

describe('declutter guardrail (same policy for LLM and offline rules)', () => {
  it('rejects an LLM declutter that would hide the headline; allows social proof', async () => {
    const { d, calls } = deps({
      llm: async () => ({
        hypotheses: [
          { id: 'a', claim: 'Six elements compete above the fold', evidenceMetricIds: ['M7'], kind: 'attention', ops: [{ opId: 'declutter_above_fold', targetElId: 'h' }] },
          { id: 'b', claim: 'Social proof pulls attention', evidenceMetricIds: ['M4'], kind: 'attention', ops: [{ opId: 'declutter_above_fold', targetElId: 'proof' }] },
        ],
        headlineCandidates: [],
        steps: [{ tool: 'llm.diagnose', summary: '2 hypotheses', ms: 900, model: 'openai/gpt-oss-120b', tokensIn: 1200, tokensOut: 400 }],
      }),
    });
    const { result } = await runAgent({ goal, capture, baseline: perceptionAt(1000, 400) }, d);
    const byHyp = (h:string) => result.variants.find((v) => result.variantHypothesis[v.id] === h)!;
    const hidden = byHyp('h1');
    expect(hidden.status).toBe('rejected');
    expect(hidden.reasons).toContain('declutter would hide the headline "Coffee roasted this week" (protected element)');
    expect(hidden.guardChecks!.find((c) => c.check === 'declutter_target')).toMatchObject({ result: 'fail', target: 'headline "Coffee roasted this week"' });
    expect(hidden.shot).toBeUndefined();
    expect(result.scores.find((s) => s.variantId === hidden.id)).toBeUndefined();
    expect(byHyp('h2').guardChecks!.find((c) => c.check === 'declutter_target')).toMatchObject({ result: 'pass' });
    expect(calls.render).toBeGreaterThan(0);
  });
  it('blocks the goal CTA, the main nav and a block containing the CTA; allows a secondary nav', () => {
    const page:El[] = [
      ...els,
      { id: 'nav1', role: 'nav', bbox: [0, 0, 1440, 64] },
      { id: 'nav2', role: 'nav', bbox: [1100, 860, 300, 30] },
      { id: 'wrap', role: 'other', bbox: [60, 400, 400, 100] },
    ];
    const verdict = (id:string) => checkDeclutter({ ops: [{ opId: 'declutter_above_fold', targetElId: id }] }, page, 'cta');
    expect(verdict('cta').reasons[0]).toMatch(/would hide the goal CTA/);
    expect(verdict('nav1').reasons[0]).toMatch(/would hide the main navigation/);
    expect(verdict('wrap').reasons[0]).toMatch(/would hide a block that contains the goal CTA/);
    expect(verdict('nav2').ok).toBe(true);
    expect(verdict('proof').ok).toBe(true);
    expect(checkDeclutter({ ops: [{ opId: 'cta_scale', targetElId: 'cta' }] }, page, 'cta').checks[0]).toMatchObject({ result: 'n/a' });
  });
});

describe('claims.check in the agent loop', () => {
  it('drops an LLM hypothesis whose number matches no measurement and logs it', async () => {
    const { d } = deps({
      llm: async () => ({
        hypotheses: [
          { id: 'a', claim: 'The CTA gets 57.3% of attention', evidenceMetricIds: ['M1'], kind: 'attention', ops: [{ opId: 'cta_scale', targetElId: 'cta' }] },
          { id: 'b', claim: 'The CTA is hard to read', evidenceMetricIds: ['M5'], kind: 'attention', ops: [{ opId: 'contrast_boost', targetElId: 'cta' }] },
        ],
        headlineCandidates: [],
        steps: [{ tool: 'llm.diagnose', summary: '2 hypotheses', ms: 900, model: 'openai/gpt-oss-120b', tokensIn: 1200, tokensOut: 400 }],
      }),
    });
    const { result } = await runAgent({ goal, capture, baseline: perceptionAt(1000, 400) }, d);
    const check = result.steps.find((s) => s.tool === 'claims.check')!;
    expect(check.summary).toMatch(/^dropped hypothesis 1 \("The CTA gets 57.3% of attention"\): 57.3% matches no measured value$/);
    expect(result.hypotheses.some((h) => h.claim.includes('57.3%'))).toBe(false);
    expect(result.hypotheses.some((h) => h.claim === 'The CTA is hard to read')).toBe(true);
    // the check runs after the LLM step and before the hypotheses are used
    const idx = (t:string) => result.steps.findIndex((s) => s.tool === t);
    expect(idx('llm.diagnose')).toBeLessThan(idx('claims.check'));
  });
});
