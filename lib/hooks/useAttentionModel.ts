'use client';
// useAttentionModel(): the UI's handle on the in-browser attention model (Web Worker + ONNX Runtime Web).
//
//   const model = useAttentionModel({ autoLoad: true });   // S1: start the download in the background
//   model.state  → ModelLoadState (idle | loading{fraction} | ready | error)
//   await model.perceive(shot, ctx)                       // S3 after "Lock my bet": returns Perception
//
// One worker per tab (module singleton), shared by every component that calls the hook.
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { DurationS, ModelLoadState, Perception, Shot } from '../contracts';
import type { PerceiveContext } from '../engine/perceive';
import type { WorkerIn, WorkerOut } from '../engine/attention.worker';
import { MODEL_INFO, modelBaseUrl } from '../engine/modelFiles';

export type PerceiveResult = Perception & { ms:number; inferMs:number; modelVersion:string };

type Pending = { resolve:(v:WorkerOut)=>void; reject:(e:Error)=>void };

class AttentionClient {
  private worker:Worker|null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private listeners = new Set<()=>void>();
  private loadPromise:Promise<void>|null = null;
  private progress = new Map<DurationS, { loaded:number; total:number; fromCache:boolean }>();
  state:ModelLoadState = { status: 'idle' };

  subscribe = (fn:()=>void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getState = () => this.state;
  private set(s:ModelLoadState) { this.state = s; this.listeners.forEach((l) => l()); }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('../engine/attention.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev:MessageEvent<WorkerOut>) => this.onMessage(ev.data);
    w.onerror = (ev) => {
      const msg = ev.message || 'attention worker crashed';
      this.set({ status: 'error', code: 'WORKER_FAILED', message: msg });
      this.pending.forEach((p) => p.reject(new Error(msg)));
      this.pending.clear();
      this.worker = null;
      this.loadPromise = null;
    };
    this.worker = w;
    return w;
  }

  private onMessage(m:WorkerOut) {
    if (m.type === 'progress') {
      this.progress.set(m.durationS, { loaded: m.loaded, total: m.total, fromCache: m.fromCache });
      let loaded = 0, total = 0, fromCache = true;
      this.progress.forEach((p) => { loaded += p.loaded; total += p.total; fromCache &&= p.fromCache; });
      const expected = Object.values(MODEL_INFO.files).reduce((a, f) => a + (f?.bytes ?? 0), 0);
      const tot = Math.max(total, expected);
      this.set({ status: 'loading', durationS: m.durationS, fraction: Math.min(0.999, loaded / tot), loadedBytes: loaded, totalBytes: tot, fromCache });
      return;
    }
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    if (m.type === 'error') p.reject(Object.assign(new Error(m.message), { code: m.code }));
    else p.resolve(m);
  }

  private call(msg:WorkerIn, transfer:Transferable[] = []): Promise<WorkerOut> {
    const w = this.ensureWorker();
    return new Promise((resolve, reject) => {
      this.pending.set(msg.id, { resolve, reject });
      w.postMessage(msg, transfer);
    });
  }

  /** Download (once, cached) and initialise the 1 s and 3 s models. Safe to call repeatedly. */
  load(durations:DurationS[] = [1, 3]): Promise<void> {
    if (this.state.status === 'ready' && durations.every((d) => (this.state as { durations:DurationS[] }).durations.includes(d))) return Promise.resolve();
    if (this.loadPromise) return this.loadPromise;
    this.set({ status: 'loading', durationS: durations[0], fraction: 0, loadedBytes: 0, fromCache: false });
    const files:Record<string, { file:string; sha256:string; bytes:number }> = {};
    for (const d of durations) { const f = MODEL_INFO.files[d]; if (f) files[String(d)] = f; }
    const id = this.nextId++;
    this.loadPromise = this.call({ type: 'load', id, durations, baseUrl: modelBaseUrl(), files, ortBase: new URL('/ort/', location.href).href })
      .then((m) => {
        if (m.type === 'ready') this.set({ status: 'ready', durations: Object.keys(m.modelVersion).map(Number) as DurationS[], modelVersion: m.modelVersion, threads: m.threads });
      })
      .catch((e:Error & { code?:string }) => {
        this.set({ status: 'error', code: (e.code as 'MODEL_DOWNLOAD_FAILED') ?? 'MODEL_LOAD_FAILED', message: e.message });
        this.loadPromise = null;
        throw e;
      });
    return this.loadPromise;
  }

  /**
   * Run the model on a screenshot and compute shares, metrics and scanpath.
   * INTEGRITY: call this only after the bet is locked (see lib/run/session.ts perceiveAfterLock).
   */
  async perceive(shot:Shot, ctx:Omit<PerceiveContext, 'shotW'|'shotH'|'viewport'> & Partial<Pick<PerceiveContext, 'viewport'>>): Promise<PerceiveResult> {
    await this.load([1, 3]);
    const id = this.nextId++;
    const m = await this.call({ type: 'perceive', id, src: shot.dataUrl, ctx: { ...ctx, viewport: ctx.viewport ?? shot.viewport, shotW: shot.width, shotH: shot.height } });
    if (m.type !== 'perception') throw new Error('unexpected worker reply');
    return { ...m.perception, ms: m.ms, inferMs: m.inferMs, modelVersion: m.modelVersion };
  }
}

let client:AttentionClient|null = null;
/** Module singleton (also usable outside React, e.g. by the agent orchestrator). */
export function getAttentionClient(): AttentionClient {
  if (!client) client = new AttentionClient();
  return client;
}

const SERVER_STATE:ModelLoadState = { status: 'idle' };

export function useAttentionModel(opts:{ autoLoad?:boolean } = {}) {
  const c = typeof window === 'undefined' ? null : getAttentionClient();
  const state = useSyncExternalStore(
    c ? c.subscribe : () => () => {},
    c ? c.getState : () => SERVER_STATE,
    () => SERVER_STATE,
  );
  useEffect(() => {
    if (opts.autoLoad && c && state.status === 'idle') c.load().catch(() => { /* surfaced via state */ });
  }, [opts.autoLoad, c, state.status]);
  const load = useCallback(() => getAttentionClient().load(), []);
  const perceive = useCallback((shot:Shot, ctx:Parameters<AttentionClient['perceive']>[1]) => getAttentionClient().perceive(shot, ctx), []);
  return { state, load, perceive, info: MODEL_INFO };
}
