import { describe, expect, it } from 'vitest';
import type { El } from '@/lib/contracts';
import { METRIC } from '@/lib/contracts';
import { scoreBet } from '@/lib/engine/bet';
import { computeMetrics, elementShares, gridFor } from '@/lib/engine/metrics';
import { normalizeSum, postprocess, preprocess, letterboxFor } from '@/lib/engine/model';
import { buildPerception } from '@/lib/engine/perceive';
import { scanpath } from '@/lib/engine/scanpath';

const W = 1440, H = 900;
const g = gridFor(360, 225, W, H);

function blobMap(blobs:{ x:number; y:number; h:number; s:number }[]): Float32Array {
  const m = new Float32Array(g.mapW * g.mapH);
  for (let y = 0; y < g.mapH; y++) for (let x = 0; x < g.mapW; x++) {
    let v = 0;
    for (const b of blobs) {
      const dx = (x + 0.5) * g.scale - b.x, dy = (y + 0.5) * g.scale - b.y;
      v += b.h * Math.exp(-(dx * dx + dy * dy) / (2 * b.s * b.s));
    }
    m[y * g.mapW + x] = v;
  }
  return normalizeSum(m);
}

let seed = 42;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

describe('element shares', () => {
  it('never sum to more than 1 (random overlapping elements, random map)', () => {
    for (let trial = 0; trial < 20; trial++) {
      const els:El[] = Array.from({ length: 25 }, (_, i) => ({
        id: `e${i}`, role: 'other', bbox: [rnd() * W, rnd() * H * 1.3, 20 + rnd() * 700, 20 + rnd() * 500],
      }));
      const map = normalizeSum(Float32Array.from({ length: g.mapW * g.mapH }, () => rnd()));
      const total = elementShares(map, els, g).reduce((a, s) => a + s.share, 0);
      expect(total).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it('a map with all mass inside one box gives that box share 1', () => {
    const box:El = { id: 'cta', role: 'cta_primary', bbox: [400, 300, 200, 80] };
    const map = new Float32Array(g.mapW * g.mapH);
    for (let y = 0; y < g.mapH; y++) for (let x = 0; x < g.mapW; x++) {
      const cx = (x + 0.5) * g.scale, cy = (y + 0.5) * g.scale;
      if (cx >= 400 && cx < 600 && cy >= 300 && cy < 380) map[y * g.mapW + x] = 1;
    }
    normalizeSum(map);
    const shares = elementShares(map, [box, { id: 'other', role: 'other', bbox: [900, 100, 300, 300] }], g);
    expect(shares.find((s) => s.id === 'cta')!.share).toBeCloseTo(1, 6);
    expect(shares.find((s) => s.id === 'cta')!.rank).toBe(1);
  });

  it('assigns nested pixels to the smallest element (no double counting)', () => {
    const outer:El = { id: 'nav', role: 'nav', bbox: [0, 0, 1440, 80] };
    const inner:El = { id: 'btn', role: 'cta_primary', bbox: [1200, 20, 160, 40] };
    const map = blobMap([{ x: 1280, y: 40, h: 1, s: 10 }]);
    const shares = elementShares(map, [outer, inner], g);
    const b = shares.find((s) => s.id === 'btn')!.share;
    const n = shares.find((s) => s.id === 'nav')!.share;
    expect(b).toBeGreaterThan(n);
    expect(b + n).toBeLessThanOrEqual(1 + 1e-9);
  });

  it('computes M1–M7 with pass flags for contrast and tap target', () => {
    const els:El[] = [
      { id: 'h1', role: 'headline', bbox: [200, 200, 800, 100], text: 'Coffee', color: '#111111', bg: '#ffffff', fontPx: 48 },
      { id: 'cta', role: 'cta_primary', bbox: [200, 400, 180, 48], text: 'Start', color: '#777777', bg: '#ffffff', fontPx: 16 },
      { id: 'logo', role: 'logo', bbox: [20, 20, 120, 40] },
    ];
    const map = blobMap([{ x: 600, y: 250, h: 1, s: 80 }, { x: 290, y: 424, h: 0.5, s: 40 }]);
    const shares = elementShares(map, els, g);
    const metrics = computeMetrics(shares, {
      elements: els, ctaElId: 'cta', viewport: 'desktop', shotW: W, shotH: H,
      mobileElements: [{ id: 'cta', role: 'cta_primary', bbox: [20, 500, 120, 20] }],
    });
    const ids = metrics.map((m) => m.id);
    expect(ids).toEqual(['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7']);
    expect(metrics.find((m) => m.id === METRIC.cta_contrast)!.pass).toBe(false);
    expect(metrics.find((m) => m.id === METRIC.cta_target_ok)!.pass).toBe(false);
    expect(metrics.find((m) => m.id === METRIC.clutter)!.value).toBe(3);
  });
});

describe('scanpath', () => {
  it('3 Gaussian blobs → fixations ordered by blob height, distinct', () => {
    const blobs = [
      { x: 300, y: 200, h: 0.6, s: 30 },
      { x: 1100, y: 700, h: 1.0, s: 30 },
      { x: 700, y: 450, h: 0.3, s: 30 },
    ];
    const path = scanpath(blobMap(blobs), g, 'desktop', [], 3);
    expect(path).toHaveLength(3);
    const near = (p:{ x:number; y:number }, b:{ x:number; y:number }) => Math.hypot(p.x - b.x, p.y - b.y) < 20;
    expect(near(path[0], blobs[1])).toBe(true);
    expect(near(path[1], blobs[0])).toBe(true);
    expect(near(path[2], blobs[2])).toBe(true);
    expect(path.map((p) => p.order)).toEqual([1, 2, 3]);
  });
  it('maps fixations to elements', () => {
    const els:El[] = [{ id: 'cta', role: 'cta_primary', bbox: [1050, 650, 100, 100] }];
    const path = scanpath(blobMap([{ x: 1100, y: 700, h: 1, s: 30 }]), g, 'desktop', els, 1);
    expect(path[0].elId).toBe('cta');
  });
});

describe('bet', () => {
  it('a click on the peak is a hit; a click in a dead corner is a miss', () => {
    const map = blobMap([{ x: 700, y: 400, h: 1, s: 60 }]);
    const p = buildPerception({ map, mapW: g.mapW, mapH: g.mapH }, { durationS: 1, viewport: 'desktop', shotW: W, shotH: H, elements: [], ctaElId: 'x' });
    const r = scoreBet([{ x: 700, y: 400, order: 1 }, { x: 5, y: 5, order: 2 }, { x: 1430, y: 890, order: 3 }], p, W);
    expect(r.hits).toEqual([true, false, false]);
    expect(r.score).toBeCloseTo(1 / 3, 3);
    expect(r.gapPx).toBeGreaterThan(0);
  });
});

describe('model pre/post-processing', () => {
  it('letterboxes 1440×900 into 320×240 with centred padding', () => {
    expect(letterboxFor(1440, 900)).toEqual({ scaledW: 320, scaledH: 200, padTop: 20, padLeft: 0 });
    expect(letterboxFor(390, 844)).toEqual({ scaledW: 111, scaledH: 240, padTop: 0, padLeft: 104 });
  });
  it('preprocess keeps 0..255 RGB, NCHW, pad 126', () => {
    const img = { width: 4, height: 2, data: new Uint8ClampedArray(4 * 2 * 4).fill(200) };
    const { data } = preprocess(img);
    expect(data.length).toBe(3 * 240 * 320);
    expect(data[0]).toBe(126); // top padding row
    expect(data[160 * 320 + 160]).toBeCloseTo(200, 3);
  });
  it('postprocess crops the letterbox: mass placed in the padding never reaches the map', () => {
    const lb = letterboxFor(1440, 900);
    const raw = new Float32Array(240 * 320);
    for (let x = 0; x < 320; x++) raw[5 * 320 + x] = 1; // row 5 is padding (padTop = 20)
    raw[120 * 320 + 160] = 1; // centre
    const { map, mapW, mapH } = postprocess(raw, lb, 1440, 900);
    expect([mapW, mapH]).toEqual([360, 225]);
    let top = 0;
    for (let x = 0; x < mapW; x++) top += map[x];
    expect(top).toBeLessThan(1e-6);
    expect(map.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
  });
});
