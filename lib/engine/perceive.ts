// Assemble a Perception (element shares, metrics, scanpath) from an attention map. Pure.
import type { DurationS, El, Perception, PerceptionWire, Viewport } from '../contracts';
import { computeMetrics, elementShares, gridFor, ownershipGrid } from './metrics';
import { scanpath } from './scanpath';
import { withGoalCta } from './goalCta';

export type PerceiveContext = {
  durationS:DurationS;
  viewport:Viewport;
  shotW:number;
  shotH:number;
  elements:El[];
  ctaElId:string;
  mobileElements?:El[];
};

export function buildPerception(m:{ map:Float32Array; mapW:number; mapH:number }, ctx:PerceiveContext): Perception {
  // the confirmed CTA is the goal CTA, whatever role capture guessed (M4 then counts the demoted one as leak)
  const elements = withGoalCta(ctx.elements, ctx.ctaElId);
  const mobileElements = ctx.mobileElements && withGoalCta(ctx.mobileElements, ctx.ctaElId);
  const g = gridFor(m.mapW, m.mapH, ctx.shotW, ctx.shotH);
  const owner = ownershipGrid(elements, g);
  const elShares = elementShares(m.map, elements, g, owner);
  const metrics = computeMetrics(elShares, { elements, ctaElId: ctx.ctaElId, viewport: ctx.viewport, shotW: ctx.shotW, shotH: ctx.shotH, mobileElements });
  const path = scanpath(m.map, g, ctx.viewport, elements, 5, owner);
  return { durationS: ctx.durationS, map: m.map, mapW: m.mapW, mapH: m.mapH, elShares, scanpath: path, metrics };
}

/** Recompute shares/metrics for a different CTA choice without re-running the model. */
export function rescorePerception(p:Perception, ctx:Omit<PerceiveContext, 'durationS'>): Perception {
  return buildPerception(p, { ...ctx, durationS: p.durationS });
}

/** 8-bit quantisation of a map (max → 255) for PNG storage / canvas rendering. */
export function mapToGray8(map:Float32Array): Uint8ClampedArray {
  let max = 0;
  for (let i = 0; i < map.length; i++) if (map[i] > max) max = map[i];
  const out = new Uint8ClampedArray(map.length);
  if (max <= 0) return out;
  for (let i = 0; i < map.length; i++) out[i] = Math.round((map[i] / max) * 255);
  return out;
}

/** Inverse of mapToGray8 (sum-normalised). Values are proportional, so shares are preserved up to 8-bit rounding. */
export function gray8ToMap(gray:ArrayLike<number>): Float32Array {
  const out = new Float32Array(gray.length);
  let s = 0;
  for (let i = 0; i < gray.length; i++) { out[i] = gray[i]; s += gray[i]; }
  if (s > 0) for (let i = 0; i < out.length; i++) out[i] /= s;
  return out;
}

/** Wire → Perception given the decoded 8-bit map (browser decodes mapPng with a canvas). */
export function fromWire(w:PerceptionWire, gray:ArrayLike<number>): Perception {
  const { mapPng: _p, modelVersion: _v, ms: _m, ...rest } = w;
  return { ...rest, map: gray8ToMap(gray) };
}

/**
 * Inferno colormap (matplotlib, perceptually uniform, colourblind-safe), 9 anchor stops interpolated.
 * Returns [r,g,b] for t in [0,1].
 */
const INFERNO:[number, number, number][] = [
  [0, 0, 4], [31, 12, 72], [85, 15, 109], [136, 34, 106], [186, 54, 85],
  [227, 89, 51], [249, 140, 10], [249, 201, 50], [252, 255, 164],
];
export function inferno(t:number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t)) * (INFERNO.length - 1);
  const i = Math.min(INFERNO.length - 2, Math.floor(x));
  const f = x - i;
  const a = INFERNO[i], b = INFERNO[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f].map(Math.round) as [number, number, number];
}

/**
 * RGBA overlay pixels (mapW×mapH) for drawing on a canvas and scaling up with CSS/drawImage.
 * Alpha ramps with attention so low-attention areas stay see-through; multiply by the UI opacity slider.
 */
export function heatmapRGBA(map:Float32Array, opts:{ gamma?:number; floor?:number } = {}): Uint8ClampedArray {
  const gamma = opts.gamma ?? 0.6, floor = opts.floor ?? 0.04;
  let max = 0;
  for (let i = 0; i < map.length; i++) if (map[i] > max) max = map[i];
  const out = new Uint8ClampedArray(map.length * 4);
  for (let i = 0; i < map.length; i++) {
    const t = max > 0 ? Math.pow(map[i] / max, gamma) : 0;
    const [r, g, b] = inferno(t);
    out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b;
    out[i * 4 + 3] = t < floor ? 0 : Math.round(Math.min(1, t * 1.15) * 255);
  }
  return out;
}
