import { describe, expect, it } from 'vitest';
import type { CaptureOut, DiagnosePayload, El, GoalContract, RenderReq } from '@/lib/contracts';
import { runAgent, type AgentDeps } from '@/lib/agent/run';
import { applyGoalCta, withGoalCta } from '@/lib/engine/goalCta';
import { buildPerception } from '@/lib/engine/perceive';
import { normalizeSum } from '@/lib/engine/model';
import { contrastRatio, parseColor } from '@/lib/engine/color';

// linear.app-like first screen: capture guessed "Get started" as the main CTA; the user confirms "Sign up"
const W = 1440, H = 900, mapW = 360, mapH = 225;
const els:El[] = [
  { id: 'nav', role: 'nav', bbox: [400, 20, 640, 40], text: 'Product Resources Pricing', selector: 'nav' },
  { id: 'signup', role: 'cta_secondary', bbox: [1300, 24, 90, 32], text: 'Sign up', color: '#ffffff', bg: '#5e6ad2', fontPx: 14, selector: '.signup' },
  { id: 'h', role: 'headline', bbox: [80, 200, 900, 120], text: 'Plan and build your product', color: '#f7f8f8', bg: '#08090a', fontPx: 64, selector: 'h1' },
  { id: 'getstarted', role: 'cta_primary', bbox: [80, 380, 140, 44], text: 'Get started', color: '#08090a', bg: '#f7f8f8', fontPx: 15, selector: '.start' },
  { id: 'hero', role: 'hero_media', bbox: [80, 480, 1280, 420], selector: '.hero' },
];
const mobileEls:El[] = els.map((e) => ({ ...e, bbox: [e.bbox[0] / 4, e.bbox[1], Math.max(44, e.bbox[2] / 4), e.bbox[3]] as El['bbox'] }));
const blob = (cx:number, cy:number) => {
  const m = new Float32Array(mapW * mapH);
  for (let y = 0; y < mapH; y++) for (let x = 0; x < mapW; x++) m[y * mapW + x] = Math.exp(-(((x - cx / 4) ** 2) + ((y - cy / 4) ** 2)) / (2 * 30 ** 2));
  return normalizeSum(m);
};
const perceive = (ctaElId:string, elements = els) => buildPerception({ map: blob(400, 420), mapW, mapH }, { durationS: 1, viewport: 'desktop', shotW: W, shotH: H, elements, ctaElId, mobileElements: mobileEls });
const capture:Pick<CaptureOut, 'shots'|'elements'|'pageText'|'palette'> = {
  shots: [{ viewport: 'desktop', width: W, height: H, dataUrl: 'data:,' }],
  elements: { desktop: els, mobile: mobileEls },
  pageText: 'Linear. Plan and build your product. Get started. Sign up.',
  palette: ['#5e6ad2', '#08090a', '#f7f8f8'],
};
const goal:GoalContract = { action: 'Sign up', audience: 'cold_ad', ctaElId: 'signup', source: 'url', url: 'https://linear.app' };

describe('the confirmed CTA drives the whole run (override of the captured role)', () => {
  it('withGoalCta promotes the confirmed element and demotes the previous cta_primary', () => {
    const out = withGoalCta(els, 'signup');
    expect(out.find((e) => e.id === 'signup')!.role).toBe('cta_primary');
    expect(out.find((e) => e.id === 'getstarted')!.role).toBe('cta_secondary');
    expect(out.filter((e) => e.role === 'cta_primary')).toHaveLength(1);
    expect(applyGoalCta(capture, 'signup').elements.mobile.find((e) => e.id === 'signup')!.role).toBe('cta_primary');
    expect(withGoalCta(els, 'unknown')).toBe(els);
  });

  it('metrics: M1/M2/M5/M6 are the confirmed CTA, and the demoted "Get started" now counts as leak (M4)', () => {
    const p = perceive('signup');
    const m = (id:string) => p.metrics.find((x) => x.id === id)!;
    const share = (id:string) => p.elShares.find((s) => s.id === id)!;
    expect(m('M1').value).toBeCloseTo(share('signup').share * 100, 2);
    expect(m('M2').value).toBe(share('signup').rank);
    expect(m('M5').label).toMatch(/CTA text contrast/);
    // Sign up's colours (white on #5e6ad2), not Get started's (#08090a on #f7f8f8, ≈ 18:1)
    expect(m('M5').value).toBeCloseTo(contrastRatio(parseColor('#ffffff')!, parseColor('#5e6ad2')!), 2);
    expect(m('M6')).toBeDefined();
    // leak = nav + hero + the demoted Get started (it is no longer a goal element)
    const leak = (['nav', 'hero', 'getstarted'] as const).reduce((a, id) => a + share(id).share, 0) * 100;
    expect(m('M4').value).toBeCloseTo(leak, 1);
    // same map, no override: Get started is on-goal, so the leak is smaller
    expect(perceive('getstarted').metrics.find((x) => x.id === 'M4')!.value).toBeLessThan(m('M4').value);
  });

  it('LLM payload, offline ops and the declutter guardrail all target the confirmed CTA', async () => {
    const payloads:DiagnosePayload[] = [];
    const deps:AgentDeps = {
      llm: async (_kind, payload) => { payloads.push(payload); return { fallback: 'offline', reason: 'test', steps: [] }; },
      render: async (req:RenderReq) => ({ shots: req.variants.map((v) => ({ variantId: v.id, shot: capture.shots[0], elements: els.map((e) => ({ ...e })), layout: { ctaInViewport: true, overlapsHeadline: false } })) }),
      perceive: async () => perceive('signup'),
    };
    const { result } = await runAgent({ goal, capture, baseline: perceive('signup') }, deps);
    const roleOf = (id:string) => payloads[0].elements.find((e) => e.id === id)?.role;
    expect(payloads[0].goal.ctaElId).toBe('signup');
    expect(roleOf('signup')).toBe('cta_primary');
    expect(roleOf('getstarted')).toBe('cta_secondary');
    // every CTA op of the offline rules targets Sign up, never Get started
    const ctaOps = result.hypotheses.flatMap((h) => h.ops).filter((o) => o.opId.startsWith('cta_') || o.opId === 'whitespace_isolation' || o.opId === 'contrast_boost');
    expect(ctaOps.length).toBeGreaterThan(0);
    expect(ctaOps.every((o) => o.targetElId === 'signup')).toBe(true);
  });

  it('an LLM declutter of the confirmed CTA is blocked even though capture called it cta_secondary', async () => {
    const deps:AgentDeps = {
      llm: async () => ({
        hypotheses: [{ id: 'a', claim: 'Too many buttons compete', evidenceMetricIds: ['M7'], kind: 'attention', ops: [{ opId: 'declutter_above_fold', targetElId: 'signup' }] }],
        headlineCandidates: [],
        steps: [{ tool: 'llm.diagnose', summary: '1 hypothesis', ms: 900, model: 'openai/gpt-oss-120b', tokensIn: 1000, tokensOut: 200 }],
      }),
      render: async (req:RenderReq) => ({ shots: req.variants.map((v) => ({ variantId: v.id, shot: capture.shots[0], elements: els, layout: { ctaInViewport: true, overlapsHeadline: false } })) }),
      perceive: async () => perceive('signup'),
    };
    const { result } = await runAgent({ goal, capture, baseline: perceive('signup') }, deps);
    const v = result.variants.find((x) => x.ops.some((o) => o.targetElId === 'signup' && o.opId === 'declutter_above_fold'))!;
    expect(v.status).toBe('rejected');
    expect(v.reasons[0]).toMatch(/would hide the goal CTA "Sign up"/);
  });
});
