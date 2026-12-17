'use client';
// Bundled demo runs (/public/demo/{slug}/run.json): the whole flow with ZERO server calls.
import type { AgentStep, DemoRun, DemoSlug, DurationS, Perception, PerceptionWire, Viewport } from '../contracts';
import { fromWire } from '../engine/perceive';
import { backfillDemoRun } from '../agent/replay';

export const DEMOS:{ slug:DemoSlug; title:string; blurb:string; guided?:boolean }[] = [
  { slug: 'brewly', title: 'Brewly: coffee subscription', blurb: '2-minute guided demo', guided: true },
  { slug: 'ledgerly', title: 'Ledgerly: B2B invoicing', blurb: 'Cluttered nav and logo cloud' },
  { slug: 'pulse', title: 'Pulse: control page', blurb: 'A decent page, for comparison' },
];

export async function loadDemoRun(slug:DemoSlug): Promise<DemoRun> {
  const res = await fetch(`/demo/${slug}/run.json`);
  if (!res.ok) throw new Error(`demo ${slug} not found`);
  return backfillDemoRun(await res.json());
}

/** Decode an 8-bit grayscale PNG (path or data URL) into its gray channel. */
export async function decodeGrayPng(src:string): Promise<{ gray:Uint8ClampedArray; width:number; height:number }> {
  const blob = await (await fetch(src)).blob();
  const bmp = await createImageBitmap(blob);
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(bmp.width, bmp.height) : Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
  const ctx = (canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D);
  ctx.drawImage(bmp, 0, 0);
  const rgba = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
  const gray = new Uint8ClampedArray(bmp.width * bmp.height);
  for (let i = 0; i < gray.length; i++) gray[i] = rgba[i * 4];
  bmp.close();
  return { gray, width: bmp.width, height: bmp.height };
}

export async function hydratePerception(w:PerceptionWire): Promise<Perception> {
  const { gray } = await decodeGrayPng(w.mapPng);
  return fromWire(w, gray);
}

export async function demoPerception(run:DemoRun, viewport:Viewport, d:DurationS): Promise<Perception> {
  return hydratePerception(run.perception[viewport][String(d) as '1'|'3']);
}

/**
 * Replay the recorded agent log at a readable pace (no server calls). Calls onStep like the live
 * orchestrator does. `speed` divides the recorded durations (clamped to 250–1200 ms per step).
 */
export async function replayDemoAgent(run:DemoRun, onStep:(s:AgentStep, all:AgentStep[]) => void, opts:{ speed?:number; signal?:AbortSignal } = {}) {
  const all:AgentStep[] = [];
  for (const s of run.agent.steps) {
    if (opts.signal?.aborted) break;
    await new Promise((r) => setTimeout(r, Math.min(1200, Math.max(250, s.ms / (opts.speed ?? 4)))));
    all.push(s);
    onStep(s, all);
  }
  return run.agent;
}
