// Preprocessing parity with the model's training loader (foveacast-training ueyes_dataset.py):
// Pillow BICUBIC, aspect-preserving, symmetric 126 padding. Expected bytes generated with Pillow 13.0
// (Image.resize(size, Image.BICUBIC)) on the same synthetic 37×23 image.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSession, letterboxFor, predictMap, preprocess, resizeRgbPil, roundHalfEven, type OrtLike } from '@/lib/engine/model';

const expected = JSON.parse(readFileSync(join(__dirname, 'fixtures/pil-bicubic.json'), 'utf8')) as Record<string, number[]>;

function pattern(W:number, H:number) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    data[i] = (x * 7 + y * 13 + ((x * y) % 17)) % 256;
    data[i + 1] = (x * x + 3 * y) % 256;
    data[i + 2] = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 ? 255 : 0;
    data[i + 3] = 255;
  }
  return { width: W, height: H, data };
}

describe('Pillow-exact BICUBIC resize', () => {
  for (const key of Object.keys(expected)) {
    it(`matches Pillow byte for byte: 37×23 → ${key}`, () => {
      const [w, h] = key.split('x').map(Number);
      expect(Array.from(resizeRgbPil(pattern(37, 23), w, h))).toEqual(expected[key]);
    });
  }

  it('letterbox: desktop 1440×900 → 320×200 + 20 px pad top; mobile 390×844 → 111×240', () => {
    expect(letterboxFor(1440, 900)).toEqual({ scaledW: 320, scaledH: 200, padTop: 20, padLeft: 0 });
    expect(letterboxFor(390, 844)).toEqual({ scaledW: 111, scaledH: 240, padTop: 0, padLeft: 104 });
    expect([0.5, 1.5, 2.5, 110.5, 3.4].map(roundHalfEven)).toEqual([0, 2, 2, 110, 3]); // Python round()
  });

  it('pads with 126 and keeps RGB in 0..255 (no mean/std)', () => {
    const { data } = preprocess(pattern(1440, 900));
    const plane = 240 * 320;
    expect(data[0]).toBe(126); // top padding row, R
    expect(data[2 * plane + 239 * 320 + 319]).toBe(126); // bottom padding row, B
    let lo = Infinity, hi = -Infinity;
    for (const v of data) { if (v < lo) lo = v; if (v > hi) hi = v; }
    expect(hi).toBeLessThanOrEqual(255);
    expect(lo).toBeGreaterThanOrEqual(0);
  });
});

const MODEL = join(process.cwd(), 'public/models/foveacast-v3-1s-int8.onnx');
describe.skipIf(!existsSync(MODEL))('geometry', () => {
  it('a lone dark 120×40 box on white: the map peak lands on it (≤ 64 px from its centre)', async () => {
    const ort = (await import('onnxruntime-web/wasm')) as unknown as OrtLike;
    ort.env.wasm.numThreads = 1;
    const W = 1440, H = 900, data = new Uint8ClampedArray(W * H * 4).fill(255);
    for (let y = 600; y < 640; y++) for (let x = 1000; x < 1120; x++) { const i = (y * W + x) * 4; data[i] = data[i + 1] = data[i + 2] = 20; }
    const m = await predictMap(ort, await createSession(ort, new Uint8Array(readFileSync(MODEL))), { width: W, height: H, data });
    let best = 0;
    for (let i = 1; i < m.map.length; i++) if (m.map[i] > m.map[best]) best = i;
    const s = W / m.mapW, px = ((best % m.mapW) + 0.5) * s, py = (Math.floor(best / m.mapW) + 0.5) * s;
    // measured 2026-12-17: peak (1042, 586), 38.5 px from the centre (1060, 620), 14 px above the box;
    // an independent Python onnxruntime reference puts the peak within 4 px of ours
    expect(Math.hypot(px - 1060, py - 620)).toBeLessThan(64);
  });
});
