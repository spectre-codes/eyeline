// Pinned model artefacts (mirrors scripts/fetch-models.mjs). Files are immutable (sha-pinned), so the
// browser caches them forever in the Cache API and verifies the SHA-256 after download.
import type { DurationS, ModelInfo } from '../contracts';

export const MODEL_PRECISION = (process.env.NEXT_PUBLIC_MODEL_PRECISION === 'fp16' ? 'fp16' : 'int8') as 'int8'|'fp16';

const FILES:Record<'int8'|'fp16', Record<DurationS, { file:string; sha256:string; bytes:number }>> = {
  int8: {
    1: { file: 'foveacast-v3-1s-int8.onnx', sha256: '3d94ce75c9500b61924193a03a098fa1fa704f39fbbf2ea7083ecc00796fab2b', bytes: 31743104 },
    3: { file: 'foveacast-v3-3s-int8.onnx', sha256: 'e02e3071af18e11dbfab8b633dfc601d53662d0d2884d827ab03a8e363707d68', bytes: 31743104 },
  },
  fp16: {
    1: { file: 'foveacast-v3-1s-fp16.onnx', sha256: '4b9fdc2734e36c612a120ab7b0050ae276723160ccc625c6f554e906dd6345d5', bytes: 56549242 },
    3: { file: 'foveacast-v3-3s-fp16.onnx', sha256: '842a23f97908d146b8749e05f6b220bdb495eae76c75cc7252550825585ef76e', bytes: 56549242 },
  },
};

export const MODEL_INFO:ModelInfo = {
  name: 'MSI-Net fine-tuned on UEyes (Foveacast V3)',
  precision: MODEL_PRECISION,
  files: FILES[MODEL_PRECISION],
};

export function modelBaseUrl(): string {
  const b = process.env.NEXT_PUBLIC_MODEL_BASE_URL || '/models/';
  return b.endsWith('/') ? b : `${b}/`;
}

export function modelFile(d:DurationS) {
  return FILES[MODEL_PRECISION][d];
}

export const ATTENTION_MODEL_LABEL = `MSI-Net/UEyes (Foveacast V3, ${MODEL_PRECISION}, in your browser)`;
