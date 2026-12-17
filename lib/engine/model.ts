// Attention model: Foveacast V3 = MSI-Net (Kroner et al. 2020) fine-tuned on UEyes (Jiang et al.,
// CHI 2023), exported to ONNX by github.com/khawkins98/foveacast-training (MIT; weights trained on
// UEyes, CC BY 4.0, attribution required).
//
// Preprocessing contract (read from Foveacast docs/src/pipeline/preprocess.js and
// foveacast-training export_onnx.py):
//   - input tensor "input" float32 [1, 3, 240, 320], NCHW, RGB, values 0..255 (mean subtraction
//     is baked into the graph: do NOT normalise here)
//   - aspect-preserving bilinear resize (align_corners=false) + constant-126 letterbox padding
//   - output tensor "output" float32 [1, 1, 240, 320], already min-max scaled to [0, 1]
// Postprocessing (ours): crop the letterbox padding back out, bilinear-resize to the analysis grid
// (≤ 360 px wide), light Gaussian blur (σ = 5 px at screenshot scale, as in Foveacast), clamp ≥ 0,
// normalise to sum 1.
//
// This module is environment-agnostic: it takes the `ort` namespace as a parameter so the same
// code runs in the browser Web Worker (onnxruntime-web) and in Node scripts (precompute).

export const MODEL_INPUT_H = 240;
export const MODEL_INPUT_W = 320;
export const PAD_VALUE = 126;
/** analysis grid width cap (map pixels); desktop 1440 px → 360 (×4), mobile 390 px → 360 */
export const ANALYSIS_MAX_W = 360;

export type ImageLike = { width:number; height:number; data:Uint8ClampedArray|Uint8Array };
export type Letterbox = { scaledW:number; scaledH:number; padTop:number; padLeft:number };

export function letterboxFor(srcW:number, srcH:number, dstH = MODEL_INPUT_H, dstW = MODEL_INPUT_W): Letterbox {
  const scale = Math.min(dstH / srcH, dstW / srcW);
  const scaledH = Math.max(1, Math.round(srcH * scale));
  const scaledW = Math.max(1, Math.round(srcW * scale));
  return { scaledW, scaledH, padTop: Math.floor((dstH - scaledH) / 2), padLeft: Math.floor((dstW - scaledW) / 2) };
}

const clamp255 = (v:number) => (v < 0 ? 0 : v > 255 ? 255 : v);
const lerp2 = (v00:number, v01:number, v10:number, v11:number, wx:number, wy:number) => {
  const top = v00 + (v01 - v00) * wx;
  const bot = v10 + (v11 - v10) * wx;
  return top + (bot - top) * wy;
};

/** RGBA image → NCHW Float32Array [3*240*320], RGB 0..255, letterboxed with 126. Mirrors Foveacast exactly. */
export function preprocess(img:ImageLike): { data:Float32Array; letterbox:Letterbox } {
  const dstH = MODEL_INPUT_H, dstW = MODEL_INPUT_W;
  const srcW = img.width, srcH = img.height, src = img.data;
  const plane = dstH * dstW;
  const out = new Float32Array(plane * 3).fill(PAD_VALUE);
  const lb = letterboxFor(srcW, srcH);
  const { scaledW, scaledH, padTop, padLeft } = lb;
  const scaleY = srcH / scaledH;
  const scaleX = srcW / scaledW;
  for (let y = 0; y < scaledH; y++) {
    const sy = (y + 0.5) * scaleY - 0.5;
    const y0 = Math.floor(sy), wy = sy - y0;
    const y0c = Math.min(Math.max(y0, 0), srcH - 1), y1c = Math.min(Math.max(y0 + 1, 0), srcH - 1);
    for (let x = 0; x < scaledW; x++) {
      const sx = (x + 0.5) * scaleX - 0.5;
      const x0 = Math.floor(sx), wx = sx - x0;
      const x0c = Math.min(Math.max(x0, 0), srcW - 1), x1c = Math.min(Math.max(x0 + 1, 0), srcW - 1);
      const i00 = (y0c * srcW + x0c) * 4, i01 = (y0c * srcW + x1c) * 4;
      const i10 = (y1c * srcW + x0c) * 4, i11 = (y1c * srcW + x1c) * 4;
      const off = (padTop + y) * dstW + (padLeft + x);
      out[off] = clamp255(lerp2(src[i00], src[i01], src[i10], src[i11], wx, wy));
      out[plane + off] = clamp255(lerp2(src[i00 + 1], src[i01 + 1], src[i10 + 1], src[i11 + 1], wx, wy));
      out[2 * plane + off] = clamp255(lerp2(src[i00 + 2], src[i01 + 2], src[i10 + 2], src[i11 + 2], wx, wy));
    }
  }
  return { data: out, letterbox: lb };
}

/** Bilinear resize of a single-channel map (align_corners=false). */
export function resizeBilinear(src:Float32Array, srcW:number, srcH:number, dstW:number, dstH:number): Float32Array {
  const out = new Float32Array(dstW * dstH);
  const scaleY = srcH / dstH, scaleX = srcW / dstW;
  for (let y = 0; y < dstH; y++) {
    const sy = (y + 0.5) * scaleY - 0.5;
    const y0 = Math.floor(sy), wy = sy - y0;
    const y0c = Math.min(Math.max(y0, 0), srcH - 1), y1c = Math.min(Math.max(y0 + 1, 0), srcH - 1);
    for (let x = 0; x < dstW; x++) {
      const sx = (x + 0.5) * scaleX - 0.5;
      const x0 = Math.floor(sx), wx = sx - x0;
      const x0c = Math.min(Math.max(x0, 0), srcW - 1), x1c = Math.min(Math.max(x0 + 1, 0), srcW - 1);
      out[y * dstW + x] = lerp2(src[y0c * srcW + x0c], src[y0c * srcW + x1c], src[y1c * srcW + x0c], src[y1c * srcW + x1c], wx, wy);
    }
  }
  return out;
}

/** Separable Gaussian blur, clamp-to-edge. Returns a new array. */
export function gaussianBlur(data:Float32Array, w:number, h:number, sigma:number): Float32Array {
  if (!(sigma > 0)) return new Float32Array(data);
  const r = Math.max(1, Math.ceil(3 * sigma));
  const k = new Float32Array(2 * r + 1);
  let ks = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); ks += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= ks;
  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let j = -r; j <= r; j++) {
        const sx = x + j < 0 ? 0 : x + j >= w ? w - 1 : x + j;
        acc += data[row + sx] * k[j + r];
      }
      tmp[row + x] = acc;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let j = -r; j <= r; j++) {
        const sy = y + j < 0 ? 0 : y + j >= h ? h - 1 : y + j;
        acc += tmp[sy * w + x] * k[j + r];
      }
      out[y * w + x] = acc;
    }
  }
  return out;
}

/** In place: clamp negatives to 0 and scale to sum 1 (uniform if the map is empty). */
export function normalizeSum(map:Float32Array): Float32Array {
  let s = 0;
  for (let i = 0; i < map.length; i++) { if (map[i] < 0) map[i] = 0; s += map[i]; }
  if (s <= 0) { map.fill(1 / map.length); return map; }
  for (let i = 0; i < map.length; i++) map[i] /= s;
  return map;
}

export function analysisSize(shotW:number, shotH:number): { mapW:number; mapH:number } {
  const mapW = Math.min(shotW, ANALYSIS_MAX_W);
  return { mapW, mapH: Math.max(1, Math.round((shotH * mapW) / shotW)) };
}

/** Raw 240×320 model output → normalised attention map on the analysis grid of the screenshot. */
export function postprocess(raw:Float32Array, lb:Letterbox, shotW:number, shotH:number): { map:Float32Array; mapW:number; mapH:number } {
  const crop = new Float32Array(lb.scaledW * lb.scaledH);
  for (let y = 0; y < lb.scaledH; y++) {
    for (let x = 0; x < lb.scaledW; x++) {
      crop[y * lb.scaledW + x] = raw[(lb.padTop + y) * MODEL_INPUT_W + (lb.padLeft + x)];
    }
  }
  const { mapW, mapH } = analysisSize(shotW, shotH);
  const resized = resizeBilinear(crop, lb.scaledW, lb.scaledH, mapW, mapH);
  const sigma = Math.max(0.5, (5 * mapW) / shotW);
  const map = gaussianBlur(resized, mapW, mapH, sigma);
  return { map: normalizeSum(map), mapW, mapH };
}

// ── ORT session (environment-agnostic) ──
export type OrtTensorLike = { data:unknown; dims:readonly number[] };
export type OrtSessionLike = { run(feeds:Record<string, unknown>):Promise<Record<string, OrtTensorLike>>; outputNames:readonly string[] };
export type OrtLike = {
  Tensor:new (type:'float32', data:Float32Array, dims:readonly number[]) => unknown;
  InferenceSession:{ create(bytes:Uint8Array, opts?:Record<string, unknown>):Promise<OrtSessionLike> };
  env:{ wasm:{ numThreads?:number; wasmPaths?:unknown; proxy?:boolean } };
};

export async function createSession(ort:OrtLike, bytes:Uint8Array): Promise<OrtSessionLike> {
  return ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
}

/** Run the model on an RGBA image; returns the analysis-grid map (sum 1). */
export async function predictMap(ort:OrtLike, session:OrtSessionLike, img:ImageLike): Promise<{ map:Float32Array; mapW:number; mapH:number; inferMs:number }> {
  const { data, letterbox } = preprocess(img);
  const t0 = performance.now();
  const outputs = await session.run({ input: new ort.Tensor('float32', data, [1, 3, MODEL_INPUT_H, MODEL_INPUT_W]) });
  const inferMs = performance.now() - t0;
  const out = outputs.output ?? outputs[session.outputNames[0]];
  if (!out) throw new Error('model returned no output tensor');
  const raw = new Float32Array(out.data as Float32Array);
  return { ...postprocess(raw, letterbox, img.width, img.height), inferMs };
}

export async function sha256Hex(bytes:Uint8Array|ArrayBuffer): Promise<string> {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest('SHA-256', buf as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export const MODEL_NAME = 'MSI-Net fine-tuned on UEyes (Foveacast V3)';
export function modelVersionString(file:string, sha:string): string {
  return `${file}@sha256:${sha.slice(0, 16)}`;
}
