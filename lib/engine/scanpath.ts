// Approximate first-look order: Gaussian blur → winner-take-all → inhibition of return (IOR).
// The UI labels this "approximate first-look order": it is a classic Itti–Koch style readout of the
// predicted attention map, not a sequence model.
import type { El, Perception, Viewport } from '../contracts';
import { gaussianBlur } from './model';
import { type Grid, ownershipGrid } from './metrics';

export const IOR_SIGMA_PX:Record<Viewport, number> = { desktop: 60, mobile: 40 };
export const SCANPATH_BLUR_PX = 16;

export function scanpath(
  map:Float32Array,
  g:Grid,
  viewport:Viewport,
  els:El[] = [],
  n = 5,
  owner:Int32Array = ownershipGrid(els, g),
): Perception['scanpath'] {
  const work = gaussianBlur(map, g.mapW, g.mapH, SCANPATH_BLUR_PX / g.scale);
  const sigma = IOR_SIGMA_PX[viewport] / g.scale; // in map pixels
  const twoS2 = 2 * sigma * sigma;
  const radius = Math.ceil(4 * sigma);
  const out:Perception['scanpath'] = [];
  for (let k = 0; k < n; k++) {
    let best = -1, bi = 0;
    for (let i = 0; i < work.length; i++) if (work[i] > best) { best = work[i]; bi = i; }
    if (best <= 0) break;
    const mx = bi % g.mapW, my = Math.floor(bi / g.mapW);
    const o = owner[bi];
    out.push({
      x: Math.round((mx + 0.5) * g.scale),
      y: Math.round((my + 0.5) * g.scale),
      order: k + 1,
      ...(o >= 0 ? { elId: els[o].id } : {}),
    });
    // inhibition of return: suppress a Gaussian neighbourhood around the winner
    for (let y = Math.max(0, my - radius); y <= Math.min(g.mapH - 1, my + radius); y++) {
      for (let x = Math.max(0, mx - radius); x <= Math.min(g.mapW - 1, mx + radius); x++) {
        const d2 = (x - mx) ** 2 + (y - my) ** 2;
        work[y * g.mapW + x] *= 1 - Math.exp(-d2 / twoS2);
      }
    }
  }
  return out;
}
