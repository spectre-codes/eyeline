// Dev helper: compare CTA share/lift for the original vs a variant screenshot at 1 s and 3 s.
import { readFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import type { DemoRun, DurationS } from '../../lib/contracts';
import { createSession, predictMap, type OrtLike } from '../../lib/engine/model';
import { buildPerception } from '../../lib/engine/perceive';
import { MODEL_INFO } from '../../lib/engine/modelFiles';
async function main() {
  const [slug, vid] = process.argv.slice(2);
  const run:DemoRun = JSON.parse(readFileSync(`public/demo/${slug}/run.json`, 'utf8'));
  const ort = (await import('onnxruntime-web/wasm')) as unknown as OrtLike;
  ort.env.wasm.numThreads = 1;
  const cta = run.suggestedGoal.ctaElId;
  for (const d of [1, 3] as DurationS[]) {
    const s = await createSession(ort, new Uint8Array(readFileSync(`public/models/${MODEL_INFO.files[d]!.file}`)));
    for (const [name, path] of [['original', `public/demo/${slug}/desktop.jpg`], [vid, `public/demo/${slug}/${vid}.jpg`]]) {
      const img = jpeg.decode(readFileSync(path), { formatAsRGBA: true });
      const m = await predictMap(ort, s, { width: img.width, height: img.height, data: img.data });
      const p = buildPerception(m, { durationS: d, viewport: 'desktop', shotW: img.width, shotH: img.height, elements: run.capture.elements.desktop, ctaElId: cta });
      const sh = p.elShares.find((x) => x.id === cta)!;
      console.log(`${d}s ${name.padEnd(8)} cta share ${(sh.share * 100).toFixed(3)}%  rank ${sh.rank}  M3 ${p.metrics[2].value} M4 ${p.metrics[3].value}`);
    }
  }
}
main();
