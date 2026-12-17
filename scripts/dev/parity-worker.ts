// Worker-vs-Node parity: the SAME images through (a) the browser Web Worker (onnxruntime-web WASM in
// headless Chromium, browser JPEG decoder) and (b) Node (onnxruntime-web WASM, jpeg-js/pngjs).
// Prints Pearson CC and max |Δ| of the final sum-1 maps. Needs `next dev` (uses /dev/engine's hook).
//   tsx scripts/dev/parity-worker.ts http://localhost:3123 img1.jpg [img2.png ...]
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { launchBrowser } from '../../lib/server/browser';
import { createSession, predictMap, type ImageLike, type OrtLike } from '../../lib/engine/model';
import { MODEL_INFO } from '../../lib/engine/modelFiles';

const decode = (p:string): ImageLike => {
  const buf = readFileSync(p);
  if (p.endsWith('.png')) { const png = PNG.sync.read(buf); return { width: png.width, height: png.height, data: new Uint8Array(png.data) }; }
  const j = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
  return { width: j.width, height: j.height, data: j.data };
};
const cc = (a:ArrayLike<number>, b:ArrayLike<number>) => {
  let ma = 0, mb = 0; for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; } ma /= a.length; mb /= b.length;
  let ab = 0, aa = 0, bb = 0; for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; ab += x * y; aa += x * x; bb += y * y; }
  return ab / Math.sqrt(aa * bb);
};

async function main() {
  const [base, ...imgs] = process.argv.slice(2);
  const ort = (await import('onnxruntime-web/wasm')) as unknown as OrtLike;
  ort.env.wasm.numThreads = 1;
  const browser = await launchBrowser({ egressGuard: false }); // our own local dev server
  try {
    const page = await browser.newPage();
    await page.goto(`${base}/dev/engine`);
    await page.waitForFunction(() => /model: (ready|error)/.test(document.querySelector('[data-testid=model-state]')?.textContent ?? ''), null, { timeout: 180_000 });
    console.log('worker:', await page.textContent('[data-testid=model-state]'));
    for (const d of [1, 3] as const) {
      const session = await createSession(ort, new Uint8Array(readFileSync(join('public', 'models', MODEL_INFO.files[d]!.file))));
      for (const p of imgs) {
        const img = decode(p);
        const node = await predictMap(ort, session, img);
        const dataUrl = `data:image/${p.endsWith('.png') ? 'png' : 'jpeg'};base64,${readFileSync(p).toString('base64')}`;
        const w = await page.evaluate(([u, width, height, dur]) => (window as unknown as { __eyelineWorkerMap:(u:string, w:number, h:number, d:number) => Promise<{ map:number[]; mapW:number; mapH:number }> }).__eyelineWorkerMap(u as string, width as number, height as number, dur as number), [dataUrl, img.width, img.height, d] as const);
        let maxAbs = 0, maxV = 0;
        for (let i = 0; i < w.map.length; i++) { maxAbs = Math.max(maxAbs, Math.abs(w.map[i] - node.map[i])); maxV = Math.max(maxV, node.map[i]); }
        console.log(`${d}s ${basename(p).padEnd(14)} worker ${w.mapW}x${w.mapH} vs node ${node.mapW}x${node.mapH}  CC ${cc(w.map, node.map).toFixed(6)}  max|Δ| ${(maxAbs / maxV * 100).toFixed(3)}% of peak${maxAbs === 0 ? '  (bit-identical)' : ''}`);
      }
    }
  } finally {
    await browser.close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
