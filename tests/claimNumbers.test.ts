import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DemoRun, DiagnosePayload, Hypothesis, Perception } from '@/lib/contracts';
import { checkClaimNumbers, checkClaims, measuredPool } from '@/lib/agent/claimNumbers';
import { buildDiagnosePayload } from '@/lib/agent/run';

// Brewly-like measurements (the payload the LLM sees)
const payload:DiagnosePayload = {
  goal: { action: 'Start a subscription', audience: 'cold_ad', ctaElId: 'cta' },
  viewport: 'desktop',
  metrics: [
    { id: 'M1', label: 'CTA attention share', value: 0.142, unit: '%' },
    { id: 'M2', label: 'CTA rank', value: 5 },
    { id: 'M3', label: 'headline share', value: 19.85, unit: '%' },
    { id: 'M4', label: 'leak', value: 42.16, unit: '%' },
    { id: 'M5', label: 'contrast', value: 2.3, unit: ':1', pass: false },
    { id: 'M7', label: 'elements above the fold', value: 7 },
  ],
  elements: [
    { id: 'hero', role: 'hero_media', share: 41.47, rank: 2, bbox: [700, 100, 700, 720] },
    { id: 'h', role: 'headline', share: 19.85, rank: 1, bbox: [80, 200, 640, 120] },
    { id: 'proof', role: 'social_proof', share: 0.4, rank: 6, bbox: [80, 600, 500, 20] },
    { id: 'cta', role: 'cta_primary', share: 0.142, rank: 5, bbox: [80, 420, 200, 44] },
  ],
  pageText: 'Plans from $14. Watch the 2-min video.',
  palette: [],
  ctaFairShare: 0.214,
};
const reflect:DiagnosePayload = { ...payload, tried: [{ variantId: 'v2', ops: [], status: 'ok', reasons: [], deltas: { M1: 0.019, M1_rel: 0.137, fairShareAfter: 0.243 } }] };
const pool = measuredPool(payload), poolR = measuredPool(reflect);

describe('claims.check: numbers in claims must match the measurements', () => {
  it('corrects the recorded ×100 slip "14 %" → 0.142% (M1), even with a +13.7 % change in the pool', () => {
    const r = checkClaimNumbers('The CTA only gets 14 % of attention while the hero image dominates with 41 % share', poolR);
    expect(r.corrections).toEqual(['14 % → 0.142% (M1)']);
    expect(r.unmatched).toEqual([]);
    expect(r.text).toBe('The CTA only gets 0.142% of attention while the hero image dominates with 41 % share');
  });
  it('accepts display rounding and truncation (0.14, 0.21×, 42%, 19.85%, 2.3:1, rank 5, 7 elements)', () => {
    for (const c of ['The CTA gets 0.14% of attention, only 0.21× its size', 'The CTA ranks #5 and its contrast is 2.3:1, below 4.5:1',
      '42% leaks to other elements; the headline holds 19.85%', 'Seven: 7 elements compete above the fold', 'The CTA fair share is 0.21']) {
      expect(checkClaimNumbers(c, pool)).toMatchObject({ corrections: [], unmatched: [] });
    }
  });
  it('a change only counts when the claim talks about a change', () => {
    expect(checkClaimNumbers('v2 raised the CTA share by 14% relative', poolR).unmatched).toEqual([]);
    expect(checkClaimNumbers('The CTA gets 14% of attention', poolR.filter((x) => x.label !== 'M1' && x.label !== 'CTA share')).unmatched).toEqual(['14%']);
  });
  it('change wording must sit next to the number (recorded Brewly r1: "14 %" is the ×100 slip, not v3\'s +13.7%)', () => {
    const r = checkClaimNumbers('The CTA gets only 14 % of attention while 42 % leaks to the hero image and navigation, so reducing distraction above the fold should lift its fair share.', poolR);
    expect(r.corrections).toEqual(['14 % → 0.142% (M1)']);
    expect(r.unmatched).toEqual([]);
    // change wording next to the number still allows a tried variant's change
    expect(checkClaimNumbers('Muting the hero lifted CTA attention by 14% relative in v2', poolR).unmatched).toEqual([]);
    expect(checkClaimNumbers('v2 gained 14 % relative', poolR).corrections).toEqual([]);
  });

  it('leak wording is about M4 even when "hero" is nearer (linear.app: M4 10.45%, hero 35.2%)', () => {
    const lin = measuredPool({ ...payload, metrics: payload.metrics.map((m) => (m.id === 'M4' ? { ...m, value: 10.45 } : m)), elements: payload.elements.map((e) => (e.id === 'hero' ? { ...e, share: 35.2 } : e)) });
    for (const ok of [
      'Attention leaks to the hero image and other elements, which take 10.45% of first-glance attention',
      'The hero image and other elements pull 10.45% of attention away from the CTA',
      'Visitors get distracted by the hero image: 10.45% of attention goes elsewhere',
      'The hero image alone takes 35.2%, while attention leaks elsewhere', // the hero reading still counts
    ]) expect(checkClaimNumbers(ok, lin).unmatched, ok).toEqual([]);
    // a number that is neither M4 nor the hero share is still dropped
    expect(checkClaimNumbers('Attention leaks to the hero image and other elements: 12% of it', lin).unmatched).toEqual(['12%']);
    // no leak wording: "hero" scopes to the hero share only, as before
    expect(checkClaimNumbers('The hero image takes 10.45% of attention', lin).unmatched).toEqual(['10.45%']);
  });

  it('never corrects into a different subject: "hero 40%" is not the social-proof 0.4%', () => {
    const r = checkClaimNumbers('The hero image takes 40% of attention', pool);
    expect(r.corrections).toEqual([]);
    expect(r.unmatched).toEqual(['40%']);
  });
  it('quoted page text and WCAG versions are not measurements', () => {
    expect(checkClaimNumbers('The "Watch the 2-min video" link and WCAG 2.1 AA: CTA contrast 2.3:1', pool)).toMatchObject({ unmatched: [], corrections: [] });
  });
  it('drops a hypothesis with an unmatched number and logs one claims.check step', () => {
    const hyp = (claim:string):Hypothesis => ({ id: 'x', claim, evidenceMetricIds: ['M1'], ops: [{ opId: 'cta_scale', targetElId: 'cta' }], kind: 'attention' });
    const r = checkClaims([hyp('The CTA only gets 14 % of attention'), hyp('The CTA gets 57.3% of attention'), hyp('The headline holds 19.85%')], reflect);
    expect(r.hypotheses.map((h) => h.claim)).toEqual(['The CTA only gets 0.142% of attention', 'The headline holds 19.85%']);
    expect(r.step).toEqual({ tool: 'claims.check', ms: 0, summary: 'corrected 14 % → 0.142% (M1); dropped hypothesis 2 ("The CTA gets 57.3% of attention"): 57.3% matches no measured value' });
    expect(checkClaims([hyp('The headline holds 19.85%')], payload).step.summary).toBe('1 claim(s), 1 number(s): all match the measurements');
  });
  it('our own offline-rule claims in every recorded demo pass untouched (no false corrections or drops)', () => {
    const dir = join('public', 'demo');
    for (const slug of readdirSync(dir)) {
      for (const file of ['run.json', 'run-offline.json']) {
        let run:DemoRun;
        try { run = JSON.parse(readFileSync(join(dir, slug, file), 'utf8')); } catch { continue; }
        if (run.agent.mode !== 'offline') continue;
        const p = buildDiagnosePayload({ goal: { ...run.suggestedGoal, source: 'demo' }, capture: run.capture, baseline: run.perception.desktop['1'] as unknown as Perception }, 'desktop');
        const diagnose = run.agent.hypotheses.filter((h) => h.id.startsWith('h'));
        const r = checkClaims(diagnose, p);
        expect(r.step.summary, `${slug}/${file}`).toMatch(/all match the measurements/);
        expect(r.hypotheses).toEqual(diagnose);
      }
    }
  });
});
