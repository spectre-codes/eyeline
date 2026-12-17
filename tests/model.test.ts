// Determinism: the same image → identical saliency across two runs (two separate sessions).
// Uses the real model weights from public/models (fetched by `npm run models`); skipped if absent.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSession, predictMap, type OrtLike } from '@/lib/engine/model';

const MODEL = join(process.cwd(), 'public/models/foveacast-v3-1s-int8.onnx');
const have = existsSync(MODEL);

function syntheticPage(w:number, h:number) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    let r = 250, g = 248, b = 245;
    if (y < 70) { r = 30; g = 30; b = 40; } // nav bar
    if (x > 180 && x < 900 && y > 220 && y < 300) { r = 20; g = 20; b = 20; } // headline block
    if (x > 180 && x < 400 && y > 360 && y < 420) { r = 200; g = 90; b = 30; } // button
    if (x > 950 && y > 120 && y < 780) { r = (x * 3) & 255; g = (y * 5) & 255; b = 120; } // loud image
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  return { width: w, height: h, data };
}

describe.skipIf(!have)('attention model (onnxruntime-web, WASM)', () => {
  it('same image → identical map across two runs; map sums to 1', async () => {
    const ort = (await import('onnxruntime-web/wasm')) as unknown as OrtLike;
    ort.env.wasm.numThreads = 1;
    const bytes = new Uint8Array(readFileSync(MODEL));
    const img = syntheticPage(1440, 900);
    const s1 = await createSession(ort, bytes);
    const a = await predictMap(ort, s1, img);
    const s2 = await createSession(ort, bytes);
    const b = await predictMap(ort, s2, img);
    expect([a.mapW, a.mapH]).toEqual([360, 225]);
    expect(Buffer.from(a.map.buffer).equals(Buffer.from(b.map.buffer))).toBe(true);
    expect(a.map.reduce((x, y) => x + y, 0)).toBeCloseTo(1, 4);
  });
});
