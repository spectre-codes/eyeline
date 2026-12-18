/// <reference lib="webworker" />
// Web Worker: downloads (Cache API, SHA-256 verified) and runs the attention model with
// onnxruntime-web (WASM), decodes screenshots, and builds the full Perception off the main thread.
import * as ort from 'onnxruntime-web/wasm';
import type { DurationS } from '../contracts';
import { createSession, predictMap, sha256Hex, modelVersionString, type OrtLike, type OrtSessionLike } from './model';
import { buildPerception, type PerceiveContext } from './perceive';

export type WorkerIn =
  | { type:'load'; id:number; durations:DurationS[]; baseUrl:string; files:Record<string, { file:string; sha256:string; bytes:number }>; ortBase:string }
  | { type:'perceive'; id:number; src:string; ctx:PerceiveContext };

export type WorkerOut =
  | { type:'progress'; id:number; durationS:DurationS; loaded:number; total:number; fromCache:boolean }
  | { type:'ready'; id:number; modelVersion:Partial<Record<DurationS, string>>; threads:number }
  | { type:'perception'; id:number; perception:import('../contracts').Perception; ms:number; inferMs:number; modelVersion:string }
  | { type:'error'; id:number; code:'MODEL_DOWNLOAD_FAILED'|'MODEL_LOAD_FAILED'|'WORKER_FAILED'; message:string };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const CACHE = 'eyeline-models-v1';
const sessions = new Map<DurationS, { session:OrtSessionLike; version:string }>();
const loadingByDuration = new Map<DurationS, Promise<void>>();
let ortQueue:Promise<unknown> = Promise.resolve();

function enqueueOrt<T>(fn:()=>Promise<T>): Promise<T> {
  const next = ortQueue.then(fn, fn);
  ortQueue = next.then(() => undefined, () => undefined);
  return next;
}

const post = (m:WorkerOut, transfer:Transferable[] = []) => scope.postMessage(m, transfer);

async function fetchModel(id:number, d:DurationS, url:string, expectedBytes:number): Promise<Uint8Array> {
  try {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(url);
    if (hit) {
      const buf = new Uint8Array(await hit.arrayBuffer());
      post({ type: 'progress', id, durationS: d, loaded: buf.byteLength, total: buf.byteLength, fromCache: true });
      return buf;
    }
  } catch { /* Cache API unavailable: fall through to the network */ }
  const res = await fetch(url);
  if (!res.ok || !res.body) throw Object.assign(new Error(`Model download failed: HTTP ${res.status}`), { code: 'MODEL_DOWNLOAD_FAILED' });
  const total = Number(res.headers.get('Content-Length')) || expectedBytes;
  const reader = res.body.getReader();
  const out = new Uint8Array(total);
  let loaded = 0, lastPost = 0;
  const chunks:Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (loaded + value.byteLength <= out.length) out.set(value, loaded);
    else chunks.push(value);
    loaded += value.byteLength;
    if (loaded - lastPost > 512 * 1024) { lastPost = loaded; post({ type: 'progress', id, durationS: d, loaded, total, fromCache: false }); }
  }
  let bytes = out;
  if (loaded !== out.length) {
    bytes = new Uint8Array(loaded);
    bytes.set(out.subarray(0, Math.min(out.length, loaded)));
    let off = Math.min(out.length, loaded);
    for (const c of chunks) { bytes.set(c, off); off += c.byteLength; }
  }
  post({ type: 'progress', id, durationS: d, loaded, total: loaded, fromCache: false });
  return bytes;
}

async function loadOne(
  o:OrtLike,
  msgId:number,
  d:DurationS,
  baseUrl:string,
  f:{ file:string; sha256:string; bytes:number },
): Promise<void> {
  if (sessions.has(d)) return;
  const existing = loadingByDuration.get(d);
  if (existing) return existing;

  const task = (async () => {
    const url = baseUrl + f.file;
    let bytes:Uint8Array;
    try {
      bytes = await fetchModel(msgId, d, url, f.bytes);
    } catch (e) {
      throw Object.assign(new Error(`Could not download the attention model (${f.file}): ${(e as Error).message}`), { code: 'MODEL_DOWNLOAD_FAILED' });
    }
    const sha = await sha256Hex(bytes);
    if (sha !== f.sha256) {
      try { await (await caches.open(CACHE)).delete(url); } catch { /* ignore */ }
      throw Object.assign(new Error(`Model integrity check failed for ${f.file} (sha256 ${sha.slice(0, 12)}…)`), { code: 'MODEL_DOWNLOAD_FAILED' });
    }
    try {
      const c = await caches.open(CACHE);
      if (!(await c.match(url))) await c.put(url, new Response(bytes.slice(0), { headers: { 'Content-Type': 'application/octet-stream' } }));
    } catch { /* quota: not fatal */ }
    try {
      const session = await enqueueOrt(() => createSession(o, bytes));
      sessions.set(d, { session, version: modelVersionString(f.file, sha) });
    } catch (e) {
      throw Object.assign(new Error(`Model load failed: ${(e as Error).message}`), { code: 'MODEL_LOAD_FAILED' });
    }
  })();

  loadingByDuration.set(d, task);
  try {
    await task;
  } finally {
    if (loadingByDuration.get(d) === task) loadingByDuration.delete(d);
  }
}

async function load(msg:Extract<WorkerIn, { type:'load' }>) {
  const o = ort as unknown as OrtLike;
  o.env.wasm.wasmPaths = msg.ortBase;
  o.env.wasm.proxy = false;
  o.env.wasm.numThreads = (scope as unknown as { crossOriginIsolated?:boolean }).crossOriginIsolated
    ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 1))
    : 1;
  for (const d of msg.durations) {
    const f = msg.files[String(d)];
    if (!f) throw Object.assign(new Error(`Missing model manifest for ${d}s`), { code: 'MODEL_LOAD_FAILED' });
    await loadOne(o, msg.id, d, msg.baseUrl, f);
  }
  const modelVersion:Partial<Record<DurationS, string>> = {};
  sessions.forEach((v, k) => { modelVersion[k] = v.version; });
  post({ type: 'ready', id: msg.id, modelVersion, threads: o.env.wasm.numThreads ?? 1 });
}

async function decode(src:string): Promise<{ width:number; height:number; data:Uint8ClampedArray }> {
  const blob = await (await fetch(src)).blob();
  const bmp = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
  bmp.close();
  return { width: img.width, height: img.height, data: img.data };
}

async function perceive(msg:Extract<WorkerIn, { type:'perceive' }>) {
  const t0 = performance.now();
  const pending = loadingByDuration.get(msg.ctx.durationS);
  if (pending) await pending;
  const s = sessions.get(msg.ctx.durationS);
  if (!s) throw Object.assign(new Error(`model for ${msg.ctx.durationS}s not loaded`), { code: 'MODEL_LOAD_FAILED' });
  const img = await decode(msg.src);
  // analyse the first screen only
  const shotH = Math.min(img.height, msg.ctx.shotH || img.height);
  const first = shotH < img.height ? { width: img.width, height: shotH, data: img.data.subarray(0, img.width * shotH * 4) } : img;
  const m = await enqueueOrt(() => predictMap(ort as unknown as OrtLike, s.session, first));
  const perception = buildPerception(m, { ...msg.ctx, shotW: first.width, shotH: first.height });
  post({ type: 'perception', id: msg.id, perception, ms: Math.round(performance.now() - t0), inferMs: Math.round(m.inferMs), modelVersion: s.version }, [perception.map.buffer]);
}

scope.onmessage = async (ev:MessageEvent<WorkerIn>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'load') {
      await load(msg);
    } else if (msg.type === 'perceive') {
      await perceive(msg);
    }
  } catch (e) {
    const err = e as Error & { code?:string };
    post({ type: 'error', id: msg.id, code: (err.code as 'MODEL_DOWNLOAD_FAILED'|'MODEL_LOAD_FAILED') ?? 'WORKER_FAILED', message: err.message || String(e) });
  }
};
