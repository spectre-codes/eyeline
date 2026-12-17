#!/usr/bin/env node
// Fetch the attention-model weights (Foveacast V3: MSI-Net fine-tuned on UEyes)
// from the foveacast-training GitHub release into public/models/, verifying SHA-256.
//
// Runs automatically before `next build` (the "prebuild" script), so the weights are
// served as static files by Vercel and never committed to git.
//
// Licences: foveacast-training code + released weights: MIT (Ken Hawkins).
// MSI-Net architecture: MIT (Kroner et al. 2020). Training data: UEyes (Jiang et al.,
// CHI 2023), CC BY 4.0, attribution required (see README "AI Disclosure").
//
// Env:
//   EYELINE_MODEL_PRECISION=int8|fp16   (default int8: ~32 MB per duration, same test-split
//                                        quality as fp32 per the release's quality.json)
//   EYELINE_SKIP_MODEL_FETCH=1           skip (e.g. when NEXT_PUBLIC_MODEL_BASE_URL points
//                                        at an external host such as a Hugging Face model repo)
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RELEASE = 'https://github.com/khawkins98/foveacast-training/releases/download/v0.2.0';

export const MODELS = {
  int8: {
    '1s': { asset: 'foveacast-v3-1s-int8.onnx', sha256: '3d94ce75c9500b61924193a03a098fa1fa704f39fbbf2ea7083ecc00796fab2b', size: 31743104 },
    '3s': { asset: 'foveacast-v3-3s-int8.onnx', sha256: 'e02e3071af18e11dbfab8b633dfc601d53662d0d2884d827ab03a8e363707d68', size: 31743104 },
  },
  fp16: {
    '1s': { asset: 'foveacast-v3-1s-fp16.onnx', sha256: '4b9fdc2734e36c612a120ab7b0050ae276723160ccc625c6f554e906dd6345d5', size: 56549242 },
    '3s': { asset: 'foveacast-v3-3s-fp16.onnx', sha256: '842a23f97908d146b8749e05f6b220bdb495eae76c75cc7252550825585ef76e', size: 56549242 },
  },
};

const sha = (buf) => createHash('sha256').update(buf).digest('hex');

function copyOrtRuntime() {
  // onnxruntime-web WASM runtime, served same-origin from /ort/ (ort.env.wasm.wasmPaths = '/ort/')
  const src = join(ROOT, 'node_modules', 'onnxruntime-web', 'dist');
  const dst = join(ROOT, 'public', 'ort');
  mkdirSync(dst, { recursive: true });
  for (const f of ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) copyFileSync(join(src, f), join(dst, f));
  console.log('[models] copied onnxruntime-web WASM runtime to public/ort/');
}

async function main() {
  copyOrtRuntime();
  if (process.env.EYELINE_SKIP_MODEL_FETCH === '1') {
    console.log('[models] EYELINE_SKIP_MODEL_FETCH=1, skipping');
    return;
  }
  const precision = process.env.EYELINE_MODEL_PRECISION === 'fp16' ? 'fp16' : 'int8';
  const outDir = join(ROOT, 'public', 'models');
  mkdirSync(outDir, { recursive: true });
  const manifest = { precision, source: RELEASE, files: {} };

  for (const [dur, m] of Object.entries(MODELS[precision])) {
    const dest = join(outDir, m.asset);
    if (existsSync(dest) && sha(readFileSync(dest)) === m.sha256) {
      console.log(`[models] ${m.asset} present, sha256 ok`);
    } else {
      console.log(`[models] downloading ${m.asset} (${(m.size / 1e6).toFixed(1)} MB)...`);
      let lastErr;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const res = await fetch(`${RELEASE}/${m.asset}`, { redirect: 'follow' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const buf = Buffer.from(await res.arrayBuffer());
          const got = sha(buf);
          if (got !== m.sha256) throw new Error(`sha256 mismatch: expected ${m.sha256}, got ${got}`);
          writeFileSync(dest, buf);
          lastErr = undefined;
          break;
        } catch (e) {
          lastErr = e;
          console.warn(`[models] attempt ${attempt} failed: ${e.message}`);
        }
      }
      if (lastErr) throw lastErr;
      console.log(`[models] ${m.asset} ok`);
    }
    manifest.files[dur] = { file: m.asset, sha256: m.sha256, bytes: m.size };
  }
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log('[models] wrote public/models/manifest.json');
}

main().catch((e) => {
  console.error('[models] FAILED:', e);
  process.exit(1);
});
