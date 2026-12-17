import { describe, expect, it } from 'vitest';
import type { El } from '@/lib/contracts';
import { checkCopy, checkDarkPatterns, checkGrounding, checkStyle, preRenderGuard } from '@/lib/engine/guardrails';
import { buildVariant } from '@/lib/engine/ops';
import { offlineDiagnose } from '@/lib/engine/offlineRules';

const pageText = 'Brewly. Fresh roasted coffee delivered every 2 weeks. Plans from $14. Trusted by 12,000 coffee lovers. Pause anytime.';

describe('copy guardrails', () => {
  it('rejects dark-pattern copy', () => {
    expect(checkDarkPatterns('Hurry, only 3 left!').ok).toBe(false);
    expect(checkDarkPatterns('Offer ends tonight').ok).toBe(false);
    expect(checkDarkPatterns("Don't miss your morning cup").ok).toBe(false);
    expect(checkDarkPatterns('FRESH COFFEE EVERY WEEK').ok).toBe(false);
    expect(checkDarkPatterns('Fresh coffee, delivered').ok).toBe(true);
  });
  it('rejects an ungrounded "SOC 2" claim', () => {
    const r = checkGrounding('SOC 2 certified coffee delivery', pageText);
    expect(r.ok).toBe(false);
    expect(r.reasons.join(' ')).toMatch(/SOC 2/);
  });
  it('accepts numbers and prices that are on the page, rejects ones that are not', () => {
    expect(checkGrounding('Coffee from $14, every 2 weeks', pageText).ok).toBe(true);
    expect(checkGrounding('Coffee from $9', pageText).ok).toBe(false);
    expect(checkGrounding('Loved by 50% more people', pageText).ok).toBe(false);
  });
  it('rejects unknown proper nouns', () => {
    expect(checkGrounding('The coffee Starbucks fans switch to', pageText).ok).toBe(false);
    expect(checkGrounding('Fresh coffee from Brewly', pageText).ok).toBe(true);
  });
  it('limits headlines to 12 words', () => {
    expect(checkCopy('Fresh roasted coffee delivered to your door every two weeks with free pause anytime', pageText).ok).toBe(false);
  });
});

describe('style guardrails', () => {
  it('flags AA failures and off-palette colours', () => {
    const r = checkStyle([{ elId: 'cta', label: "'Start'", color: '#999999', bg: '#ffffff', fontPx: 16, newColors: ['#ff00ff'] }], ['#1f3a5f', '#c8742c']);
    expect(r.ok).toBe(false);
    expect(r.reasons.some((x) => x.startsWith('contrast'))).toBe(true);
    expect(r.reasons.some((x) => x.includes('ΔE'))).toBe(true);
  });
});

describe('ops + offline rules', () => {
  const els:El[] = [
    { id: 'h', role: 'headline', bbox: [100, 200, 600, 80], text: 'Fresh coffee', color: '#222222', bg: '#faf7f2', fontPx: 48, selector: 'h1' },
    { id: 'cta', role: 'cta_primary', bbox: [100, 320, 160, 44], text: 'Start', color: '#8a8a8a', bg: '#faf7f2', fontPx: 15, selector: '.hero a.btn' },
    { id: 'hero', role: 'hero_media', bbox: [760, 100, 640, 700], selector: '.hero img' },
    { id: 'logos', role: 'social_proof', bbox: [100, 700, 600, 60], selector: '.logos' },
  ];
  const palette = ['#faf7f2', '#6b3e26', '#c8742c', '#222222'];

  it('cta_emphasis picks a palette colour with AA text and emits CSS for the selector', () => {
    const v = buildVariant('v1', [{ opId: 'cta_emphasis', targetElId: 'cta' }], { elements: els, palette });
    expect(v.css).toContain('.hero a.btn');
    expect(v.css).toContain('font-weight: 600');
    expect(preRenderGuard(v, palette, pageText).ok).toBe(true);
  });

  it('offline rules map weak CTA + high leak + failing contrast to the right ops', () => {
    const hyps = offlineDiagnose({
      perception: {
        elShares: [
          { id: 'hero', share: 0.45, density: 0.001, rank: 2 },
          { id: 'logos', share: 0.1, density: 0.001, rank: 3 },
          { id: 'h', share: 0.15, density: 0.002, rank: 1 },
          { id: 'cta', share: 0.002, density: 0.0002, rank: 6 },
        ],
        metrics: [
          { id: 'M1', label: '', value: 0.2 }, { id: 'M2', label: '', value: 6 }, { id: 'M4', label: '', value: 55 },
          { id: 'M5', label: '', value: 3.2, pass: false },
        ],
      },
      elements: els,
      ctaElId: 'cta',
    });
    const ops = hyps.flatMap((h) => h.ops.map((o) => o.opId));
    expect(ops).toContain('cta_emphasis');
    expect(ops).toContain('whitespace_isolation');
    expect(ops).toContain('hero_media_dampen');
    expect(ops).toContain('declutter_above_fold');
    expect(ops).toContain('contrast_boost');
    expect(hyps.length).toBeLessThanOrEqual(3);
    for (const h of hyps) expect(h.ops.length).toBeLessThanOrEqual(3);
  });

  it('headline_rewrite is a copy change checked by the copy guardrails', () => {
    const v = buildVariant('v2', [{ opId: 'headline_rewrite', targetElId: 'h', params: { to: 'SOC 2 certified coffee' } }], { elements: els, palette });
    expect(v.textChanges[0]).toEqual({ elId: 'h', from: 'Fresh coffee', to: 'SOC 2 certified coffee' });
    expect(preRenderGuard(v, palette, pageText).ok).toBe(false);
  });
});

describe('guardrail rows carry the measured values', () => {
  it('contrast: rounded ratio and the AA limit; the number never contradicts the verdict', () => {
    // #767676 on white = 4.54:1 (passes AA); #777777 on white = 4.48:1 (fails)
    const pass = checkStyle([{ elId: 'cta', label: "'Start'", color: '#767676', bg: '#ffffff', fontPx: 16, newColors: [] }], []);
    expect(pass.checks[0]).toMatchObject({ check: 'contrast', value: 4.54, limit: 4.5, result: 'pass', detail: '#767676 on #ffffff at 16px' });
    const fail = checkStyle([{ elId: 'cta', label: "'Start'", color: '#777777', bg: '#ffffff', fontPx: 16, newColors: [] }], []);
    // 4.478: 2 dp rounds to 4.48 (still < 4.5, kept); 1 dp would round to 4.5, so it is floored to 4.4
    expect(fail.checks[0]).toMatchObject({ check: 'contrast', value: 4.48, limit: 4.5, result: 'fail' });
    expect(fail.reasons[0]).toBe("contrast 4.4 < 4.5 on 'Start'");
    // ordinary failures round normally, matching the M5 metric (2.29:1 → "2.3")
    const low = checkStyle([{ elId: 'cta', label: "'Start'", color: '#e0a080', bg: '#fbf6ef', fontPx: 16, newColors: [] }], []);
    expect(low.checks[0]).toMatchObject({ value: 2.05, result: 'fail' });
    expect(low.reasons[0]).toBe("contrast 2.1 < 4.5 on 'Start'");
  });
  it('palette: ΔE to the nearest brand colour (rounded up), n/a for black/white or no palette', () => {
    const r = checkStyle([{ elId: 'cta', label: "'Start'", color: '#000000', bg: '#ffffff', fontPx: 16, newColors: ['#1f3a5f', '#ff00ff', '#000000'] }], ['#1f3a5f', '#ffffff']);
    const pal = r.checks.filter((c) => c.check === 'palette');
    expect(pal[0]).toMatchObject({ value: 0, limit: 12, result: 'pass', detail: 'nearest brand colour #1f3a5f' });
    expect(pal[1].result).toBe('fail');
    expect(pal[1].value!).toBeGreaterThan(12);
    expect(r.reasons.some((x) => x.includes(`ΔE ${pal[1].value!.toFixed(1)}`))).toBe(true);
    expect(pal[2]).toMatchObject({ result: 'n/a', detail: 'pure black/white text is exempt' });
    expect(checkStyle([{ elId: 'cta', label: 'x', newColors: ['#ff00ff'] }], []).checks[0]).toMatchObject({ result: 'n/a', detail: 'no brand palette captured' });
  });
  it('dark patterns count every hit; grounding counts ungrounded claims', () => {
    expect(checkDarkPatterns('Hurry: last chance, act now').checks[0]).toMatchObject({ value: 3, limit: 0, result: 'fail' });
    expect(checkDarkPatterns('Fresh coffee, delivered').checks[0]).toMatchObject({ value: 0, result: 'pass' });
    expect(checkGrounding('SOC 2 coffee from $9, every 2 weeks', pageText).checks[0]).toMatchObject({ value: 2, limit: 0, result: 'fail' });
    expect(checkCopy('Fresh coffee from Brewly', pageText).checks.map((c) => [c.check, c.value, c.result])).toEqual([
      ['copy_length', 4, 'pass'], ['dark_patterns', 0, 'pass'], ['grounding', 0, 'pass'],
    ]);
  });
});
