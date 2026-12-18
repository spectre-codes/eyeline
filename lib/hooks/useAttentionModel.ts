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

export type WorkerLike = {
  postMessage(msg:WorkerIn, transfer?:Transferable[]):void;
  onmessage:((ev:MessageEvent<WorkerOut>)=>void)|null;
  onerror:((ev:Event|ErrorEvent)=>void)|null;
};

export class AttentionClient {
  private worker:WorkerLike|null = null;
  private workerFactory:()=>WorkerLike;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private listeners = new Set<()=>void>();
  private durationPromises = new Map<DurationS, Promise<void>>();
  private loadedDurations = new Set<DurationS>();
  private activeForeground = new Set<DurationS>();
  private modelVersion:Partial<Record<DurationS, string>> = {};
  private threads = 1;
  private progress = new Map<DurationS, { loaded:number; total:number; fromCache:boolean }>();
  state:ModelLoadState = { status: 'idle' };

  constructor(workerFactory?:()=>WorkerLike) {
    this.workerFactory = workerFactory ?? (() => new Worker(new URL('../engine/attention.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike);
  }

  subscribe = (fn:()=>void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getState = () => this.state;
  private set(s:ModelLoadState) { this.state = s; this.listeners.forEach((l) => l()); }

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker;
    const w = this.workerFactory();
    w.onmessage = (ev:MessageEvent<WorkerOut>) => this.onMessage(ev.data);
    w.onerror = (ev) => {
      const msg = (ev as ErrorEvent)?.message || 'attention worker crashed';
      this.set({ status: 'error', code: 'WORKER_FAILED', message: msg });
      this.pending.forEach((p) => p.reject(new Error(msg)));
      this.pending.clear();
      this.durationPromises.clear();
      this.loadedDurations.clear();
      this.activeForeground.clear();
      this.progress.clear();
      this.modelVersion = {};
      this.worker = null;
    };
    this.worker = w;
    return w;
  }

  private onMessage(m:WorkerOut) {
    if (m.type === 'progress') {
      this.progress.set(m.durationS, { loaded: m.loaded, total: m.total, fromCache: m.fromCache });
      // Once 1s is ready, background 3s prefetch must never regress state back to 'loading'.
      if (this.state.status === 'ready') return;
      const tracked = this.activeForeground.size > 0 ? Array.from(this.activeForeground) : [m.durationS];
      let loaded = 0, total = 0, fromCache = true;
      for (const d of tracked) {
        const p = this.progress.get(d);
        if (p) {
          loaded += p.loaded;
          total += p.total;
          fromCache &&= p.fromCache;
        }
      }
      const expected = tracked.reduce((a, d) => a + (MODEL_INFO.files[d]?.bytes ?? 0), 0);
      const tot = Math.max(total, expected, 1);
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

  private loadSingle(d:DurationS, background:boolean): Promise<void> {
    if (this.loadedDurations.has(d)) return Promise.resolve();
    const existing = this.durationPromises.get(d);
    if (existing) return existing;

    const f = MODEL_INFO.files[d];
    if (!f) return Promise.reject(Object.assign(new Error(`Missing model manifest for ${d}s`), { code: 'MODEL_LOAD_FAILED' }));

    if (!background && this.state.status !== 'ready') {
      this.activeForeground.add(d);
      if (this.state.status === 'idle' || this.state.status === 'error') {
        this.set({ status: 'loading', durationS: d, fraction: 0, loadedBytes: 0, totalBytes: f.bytes, fromCache: false });
      }
    }

    const id = this.nextId++;
    const ortBase = typeof location !== 'undefined' ? new URL('/ort/', location.href).href : '/ort/';
    const p = (async () => {
      try {
        const m = await this.call({ type: 'load', id, durations: [d], baseUrl: modelBaseUrl(), files: { [String(d)]: f }, ortBase });
        if (m.type === 'ready') {
          Object.assign(this.modelVersion, m.modelVersion);
          for (const k of Object.keys(m.modelVersion)) this.loadedDurations.add(Number(k) as DurationS);
          this.loadedDurations.add(d);
          this.threads = m.threads;
          this.activeForeground.delete(d);
          const sorted = Array.from(this.loadedDurations).sort((a, b) => a - b) as DurationS[];
          this.set({ status: 'ready', durations: sorted, modelVersion: { ...this.modelVersion }, threads: this.threads });
        }
      } catch (e) {
        const err = e as Error & { code?:string };
        this.activeForeground.delete(d);
        this.durationPromises.delete(d);
        if (!background && this.state.status !== 'ready') {
          this.set({ status: 'error', code: (err.code as 'MODEL_DOWNLOAD_FAILED') ?? 'MODEL_LOAD_FAILED', message: err.message });
        }
        throw err;
      }
    })();
    this.durationPromises.set(d, p);
    return p;
  }

  /**
   * Download (once, cached) and initialise attention model durations.
   * Defaults to 1s-first (31.7 MB) so `state` becomes `ready` immediately, then automatically
   * lazy-loads 3s in the background. Safe to call repeatedly.
   */
  async load(durations:DurationS[] = [1], opts:{ background?:boolean; prefetch3s?:boolean } = {}): Promise<void> {
    const background = opts.background ?? false;
    const missing = durations.filter((d) => !this.loadedDurations.has(d));
    if (missing.length > 0) {
      await Promise.all(missing.map((d) => this.loadSingle(d, background)));
    }
    const shouldPrefetch3s =
      (opts.prefetch3s ?? true) &&
      !background &&
      durations.includes(1) &&
      !this.loadedDurations.has(3) &&
      !this.durationPromises.has(3) &&
      Boolean(MODEL_INFO.files[3]);
    if (shouldPrefetch3s) {
      void this.loadSingle(3, true).catch(() => { /* retried transparently if 3s perceive is requested */ });
    }
  }

  /**
   * Run the model on a screenshot and compute shares, metrics and scanpath.
   * Awaits only the requested durationS (transparently awaiting background 3s if needed).
   * INTEGRITY: call this only after the bet is locked (see lib/run/session.ts perceiveAfterLock).
   */
  async perceive(shot:Shot, ctx:Omit<PerceiveContext, 'shotW'|'shotH'|'viewport'> & Partial<Pick<PerceiveContext, 'viewport'>>): Promise<PerceiveResult> {
    await this.load([ctx.durationS], { prefetch3s: ctx.durationS === 1 });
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
    if (opts.autoLoad && c && state.status === 'idle') c.load([1]).catch(() => { /* surfaced via state */ });
  }, [opts.autoLoad, c, state.status]);
  const load = useCallback((durations?:DurationS[]) => getAttentionClient().load(durations), []);
  const perceive = useCallback((shot:Shot, ctx:Parameters<AttentionClient['perceive']>[1]) => getAttentionClient().perceive(shot, ctx), []);
  return { state, load, perceive, info: MODEL_INFO };
}
