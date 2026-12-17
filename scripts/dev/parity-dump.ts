// Parity harness (Node side). For each image: OUR preprocessing → onnxruntime-web (WASM, the same
// runtime + weights as the browser worker) → OUR postprocessing. Dumps float32 blobs + meta so a
// Python onnxruntime reference (scripts/dev/parity_ref.py) can compare.
//   tsx scripts/dev/parity-dump.ts <outDir> <img1.jpg|png> [img2 ...]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { createSession, MODEL_INPUT_H, MODEL_INPUT_W, postprocess, preprocess, type ImageLike, type OrtLike } from '../../lib/engine/model';
import { MODEL_INFO } from '../../lib/engine/modelFiles';

function decode(path:string): ImageLike {
  const buf = readFileSync(path);
  if (path.endsWith('.png')) {
    const png = PNG.sync.read(buf);
    return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
  }
  const img = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
  return { width: img.width, height: img.height, data: img.data };
}

async function main() {
  const [outDir, ...imgs] = process.argv.slice(2);
  mkdirSync(outDir, { recursive: true });
  const ort = (await import('onnxruntime-web/wasm')) as unknown as OrtLike;
  ort.env.wasm.numThreads = 1;
  const meta:Record<string, unknown> = {};
  for (const d of [1, 3] as const) {
    const f = MODEL_INFO.files[d]!;
    const session = await createSession(ort, new Uint8Array(readFileSync(join('public', 'models', f.file))));
    for (const p of imgs) {
      const name = basename(p).replace(/\.(jpe?g|png)$/, '');
      const img = decode(p);
      const { data, letterbox } = preprocess(img);
      const out = await session.run({ input: new ort.Tensor('float32', data, [1, 3, MODEL_INPUT_H, MODEL_INPUT_W]) });
      const raw = new Float32Array((out.output ?? out[session.outputNames[0]]).data as Float32Array);
      const fin = postprocess(raw, letterbox, img.width, img.height);
      writeFileSync(join(outDir, `${name}.input.f32`), Buffer.from(data.buffer));
      writeFileSync(join(outDir, `${name}.${d}s.raw.f32`), Buffer.from(raw.buffer));
      writeFileSync(join(outDir, `${name}.${d}s.map.f32`), Buffer.from(fin.map.buffer));
      meta[name] = { width: img.width, height: img.height, letterbox, mapW: fin.mapW, mapH: fin.mapH };
      console.log(`${d}s ${name} ${img.width}x${img.height} lb=${JSON.stringify(letterbox)} map ${fin.mapW}x${fin.mapH}`);
    }
  }
  writeFileSync(join(outDir, 'meta.json'), JSON.stringify(meta, null, 1));
}
main().catch((e) => { console.error(e); process.exit(1); });
