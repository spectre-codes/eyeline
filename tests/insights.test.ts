import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { OP_IDS, type DemoRun, type El, type Perception, type PercentileTable } from '@/lib/contracts';
import {
  OP_TRADEOFFS,
  computeCognitiveFunnel,
  computeSaliencyCertainty,
  divergingFlowRGBA,
  getVerificationSummary,
  lookupStartupPercentile,
} from '@/lib/engine/insights';

function loadDemo(slug:'brewly'|'ledgerly'|'pulse', file:'run.json'|'run-offline.json' = 'run.json'): DemoRun {
  return JSON.parse(readFileSync(join('public', 'demo', slug, file), 'utf8')) as DemoRun;
}

function loadDemoMap(relPath:string): Float32Array {
  const png = PNG.sync.read(readFileSync(join('public', relPath.replace(/^\//, ''))));
  const n = png.width * png.height;
  const map = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    map[i] = png.data[i * 4];
    sum += map[i];
  }
  if (sum > 0) for (let i = 0; i < n; i++) map[i] /= sum;
  return map;
}

describe('OP_TRADEOFFS', () => {
  it('provides a concise deterministic trade-off for every OpId', () => {
    for (const op of OP_IDS) {
      expect(typeof OP_TRADEOFFS[op]).toBe('string');
      expect(OP_TRADEOFFS[op].length).toBeGreaterThan(20);
    }
    expect(OP_TRADEOFFS.hero_media_dampen).toMatch(/CTA salience/i);
  });
});

describe('divergingFlowRGBA', () => {
  it('returns transparent pixels and zero stats for identical maps', () => {
    const a = new Float32Array([0.25, 0.25, 0.25, 0.25]);
    const res = divergingFlowRGBA(a, new Float32Array(a));
    expect(res.maxGain).toBe(0);
    expect(res.maxDrain).toBe(0);
    expect(res.netShiftMass).toBe(0);
    expect(res.rgba.length).toBe(16);
    expect(Array.from(res.rgba).every((v) => v === 0)).toBe(true);
  });

  it('colors gained pixels Hot Amber, drained pixels Cool Cyan, and computes netShiftMass', () => {
    const before = new Float32Array([0.5, 0.1, 0.2, 0.2]);
    const after = new Float32Array([0.2, 0.4, 0.2, 0.2]);
    const res = divergingFlowRGBA(before, after);
    expect(res.maxGain).toBeCloseTo(0.3, 6);
    expect(res.maxDrain).toBeCloseTo(0.3, 6);
    expect(res.netShiftMass).toBeCloseTo(0.3, 6);

    // Pixel 0 drained (-0.3): Cool Cyan (b > r, alpha > 0)
    expect(res.rgba[2]).toBeGreaterThan(res.rgba[0]);
    expect(res.rgba[3]).toBeGreaterThan(0);

    // Pixel 1 gained (+0.3): Hot Amber (r > b, alpha > 0)
    expect(res.rgba[4]).toBeGreaterThan(res.rgba[6]);
    expect(res.rgba[7]).toBeGreaterThan(0);

    // Pixel 2 & 3 unchanged: transparent
    expect(res.rgba[11]).toBe(0);
    expect(res.rgba[15]).toBe(0);
  });
});

describe('computeCognitiveFunnel', () => {
  it('classifies the 3 recorded demos cleanly (Brewly hero_hijack, Ledgerly cta_starved, Pulse healthy)', () => {
    const expected = { brewly: 'hero_hijack', ledgerly: 'cta_starved', pulse: 'healthy' } as const;
    for (const slug of ['brewly', 'ledgerly', 'pulse'] as const) {
      const run = loadDemo(slug);
      const p1 = { ...run.perception.desktop['1'], map: new Float32Array(1) } as Perception;
      const p3 = { ...run.perception.desktop['3'], map: new Float32Array(1) } as Perception;
      const funnel = computeCognitiveFunnel(p1, p3, run.suggestedGoal.ctaElId, run.capture.elements.desktop);
      expect(funnel.verdict, slug).toBe(expected[slug]);
      expect(funnel.has3s).toBe(true);
      expect(funnel.summary.length).toBeGreaterThan(25);
    }
  });

  it('works cleanly when 3s perception is not loaded yet (undefined)', () => {
    const brewly = loadDemo('brewly');
    const p1 = { ...brewly.perception.desktop['1'], map: new Float32Array(1) } as Perception;
    const funnel = computeCognitiveFunnel(p1, undefined, brewly.suggestedGoal.ctaElId, brewly.capture.elements.desktop);
    expect(funnel.has3s).toBe(false);
    expect(funnel.verdict).toBe('hero_hijack');
    expect(funnel.summary).toMatch(/3s handover pending/i);
    expect(funnel.cta3sPct).toBeUndefined();
  });

  it('classifies compact high-fair-share CTAs (e.g. linear.app 0.596%, 1.69x fair share) as healthy rather than cta_starved', () => {
    const els:El[] = [
      { id: 'h', role: 'headline', bbox: [80, 120, 600, 120] },
      { id: 'cta', role: 'cta_primary', bbox: [80, 300, 114, 40] },
    ];
    const p1:Perception = {
      durationS: 1,
      map: new Float32Array(1),
      mapW: 1,
      mapH: 1,
      elShares: [
        { id: 'h', share: 0.22, density: 0.001, rank: 1 },
        { id: 'cta', share: 0.00596, density: 0.0005, rank: 2 },
      ],
      scanpath: [],
      metrics: [],
    };
    const healthy = computeCognitiveFunnel(p1, undefined, 'cta', els, { ctaFairShare1s: 1.69 });
    expect(healthy.verdict).toBe('healthy');
    expect(healthy.summary).toMatch(/1\.69× its fair share/);

    const starved = computeCognitiveFunnel(p1, undefined, 'cta', els, { ctaFairShare1s: 0.41 });
    expect(starved.verdict).toBe('cta_starved');
  });
});

describe('computeSaliencyCertainty', () => {
  it('returns entropy 0 (high certainty) for a single-pixel spike and 1 (low) for a uniform map', () => {
    const spike = new Float32Array(100);
    spike[42] = 1;
    expect(computeSaliencyCertainty(spike)).toMatchObject({ entropy: 0, level: 'high' });

    const uniform = new Float32Array(100).fill(0.01);
    expect(computeSaliencyCertainty(uniform)).toMatchObject({ entropy: 1, level: 'low' });

    expect(computeSaliencyCertainty(new Float32Array(0))).toMatchObject({ entropy: 1, level: 'low' });
    expect(computeSaliencyCertainty(new Float32Array(10))).toMatchObject({ entropy: 1, level: 'low' });
  });

  it('separates focused vs cluttered real demo saliency maps', () => {
    const pulse = computeSaliencyCertainty(loadDemoMap('/demo/pulse/map-desktop-1s.png'));
    const brewly = computeSaliencyCertainty(loadDemoMap('/demo/brewly/map-desktop-1s.png'));
    const ledgerly = computeSaliencyCertainty(loadDemoMap('/demo/ledgerly/map-desktop-1s.png'));
    expect(pulse.level).toBe('high');
    expect(brewly.level).toBe('moderate');
    expect(ledgerly.level).toBe('low');
    expect(pulse.entropy).toBeLessThan(brewly.entropy);
    expect(brewly.entropy).toBeLessThan(ledgerly.entropy);
  });
});

describe('getVerificationSummary', () => {
  it('derives exact claims and guardrail proof counts on all 6 recorded demo runs', () => {
    expect(getVerificationSummary(loadDemo('brewly', 'run.json').agent)).toEqual({
      claimsChecked: 6,
      claimsCorrected: 1,
      claimsDropped: 1,
      guardrailsChecked: 17,
      guardrailsBlocked: 1,
    });
    expect(getVerificationSummary(loadDemo('ledgerly', 'run.json').agent)).toEqual({
      claimsChecked: 6,
      claimsCorrected: 0,
      claimsDropped: 1,
      guardrailsChecked: 17,
      guardrailsBlocked: 0,
    });
    expect(getVerificationSummary(loadDemo('pulse', 'run.json').agent)).toEqual({
      claimsChecked: 3,
      claimsCorrected: 0,
      claimsDropped: 1,
      guardrailsChecked: 6,
      guardrailsBlocked: 1,
    });
    expect(getVerificationSummary(loadDemo('brewly', 'run-offline.json').agent)).toEqual({
      claimsChecked: 0,
      claimsCorrected: 0,
      claimsDropped: 0,
      guardrailsChecked: 11,
      guardrailsBlocked: 0,
    });
    expect(getVerificationSummary(loadDemo('ledgerly', 'run-offline.json').agent)).toEqual({
      claimsChecked: 0,
      claimsCorrected: 0,
      claimsDropped: 0,
      guardrailsChecked: 16,
      guardrailsBlocked: 0,
    });
    expect(getVerificationSummary(loadDemo('pulse', 'run-offline.json').agent)).toEqual({
      claimsChecked: 0,
      claimsCorrected: 0,
      claimsDropped: 0,
      guardrailsChecked: 3,
      guardrailsBlocked: 0,
    });
  });
});

describe('lookupStartupPercentile', () => {
  it('never fabricates placeholder percentiles when table is null or empty', () => {
    expect(lookupStartupPercentile(0.5, null)).toBeNull();
    expect(lookupStartupPercentile(0.5, { fairShares: [] })).toBeNull();
    expect(lookupStartupPercentile(Number.NaN, { fairShares: [0.2, 0.5, 0.9] })).toBeNull();
  });

  it('computes accurate empirical percentile, median, and ordinal label', () => {
    const table:PercentileTable = {
      fairShares: [0.8, 0.2, 1.0, 0.4, 0.6],
      cohort: 'SaaS landing pages',
    };
    expect(lookupStartupPercentile(0.6, table)).toEqual({
      percentile: 50,
      sampleSize: 5,
      medianFairShare: 0.6,
      label: '50th percentile of SaaS landing pages (n = 5, median 0.60×)',
    });
    expect(lookupStartupPercentile(0.05, table)?.percentile).toBe(0);
    expect(lookupStartupPercentile(1.5, table)?.percentile).toBe(100);

    // Even-length median + ordinal formatting (21st / 11th)
    const even:PercentileTable = { fairShares: [0.2, 0.4, 0.6, 0.8] };
    const r = lookupStartupPercentile(0.4, even)!;
    expect(r.medianFairShare).toBe(0.5);
    expect(r.sampleSize).toBe(4);
  });
});
