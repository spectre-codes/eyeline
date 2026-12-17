// Upload flow helpers (no DOM available): palette, colours inside a box, and coarse "visual block"
// detection so element shares / rank / clutter still mean something on a plain screenshot.
// Pure functions over RGBA pixels.
import type { BBox, El, Role } from '../contracts';
import { deltaE2000Rgb, kmeansColors, toHex, type RGB } from './color';
import type { ImageLike } from './model';

function samplePixels(img:ImageLike, box:BBox|null, maxSamples:number): RGB[] {
  const [bx, by, bw, bh] = box ?? [0, 0, img.width, img.height];
  const x0 = Math.max(0, Math.floor(bx)), y0 = Math.max(0, Math.floor(by));
  const x1 = Math.min(img.width, Math.ceil(bx + bw)), y1 = Math.min(img.height, Math.ceil(by + bh));
  const area = Math.max(1, (x1 - x0) * (y1 - y0));
  const step = Math.max(1, Math.floor(Math.sqrt(area / maxSamples)));
  const out:RGB[] = [];
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const i = (y * img.width + x) * 4;
      out.push([img.data[i], img.data[i + 1], img.data[i + 2]]);
    }
  }
  return out;
}

/** Up to `k` brand-ish colours of the first screen (k-means, deduped at ΔE2000 < 6). */
export function paletteFromImage(img:ImageLike, k = 5): string[] {
  const clusters = kmeansColors(samplePixels(img, null, 6000), k + 3);
  const picked:RGB[] = [];
  for (const c of clusters) {
    if (picked.every((p) => deltaE2000Rgb(p, c.center) >= 6)) picked.push(c.center);
    if (picked.length >= k) break;
  }
  return picked.map(toHex);
}

/** Background (dominant) and foreground (second cluster) colours inside a box: for a button, bg + text. */
export function boxColors(img:ImageLike, box:BBox): { bg:string; color:string } {
  const clusters = kmeansColors(samplePixels(img, box, 2500), 2);
  const bg = clusters[0]?.center ?? [255, 255, 255];
  const fg = clusters[1]?.center ?? bg;
  return { bg: toHex(bg), color: toHex(fg) };
}

/** Make an element from a box the founder drew on an uploaded screenshot. */
export function elementFromBox(img:ImageLike, id:string, role:Role, box:BBox, text?:string): El {
  const { bg, color } = boxColors(img, box);
  return { id, role, bbox: box.map(Math.round) as BBox, text, color, bg, fontPx: role === 'headline' ? Math.max(24, Math.round(box[3] * 0.6)) : Math.round(Math.min(24, Math.max(12, box[3] * 0.35))) };
}

/**
 * Coarse layout blocks: cells (8 px) whose colour differs from the page background are "ink";
 * ink is dilated to merge words/lines into blocks, then connected components → boxes.
 * Deterministic. Returns role 'other' elements with ids b1..bn (largest first), capped.
 */
export function detectBlocks(img:ImageLike, opts:{ cell?:number; maxBlocks?:number; minArea?:number } = {}): El[] {
  const cell = opts.cell ?? 8;
  const maxBlocks = opts.maxBlocks ?? 40;
  const minArea = opts.minArea ?? 600;
  const gw = Math.ceil(img.width / cell), gh = Math.ceil(img.height / cell);
  const bg = kmeansColors(samplePixels(img, null, 4000), 3)[0]?.center ?? [255, 255, 255];
  const ink = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let diff = 0, n = 0;
      for (let y = gy * cell; y < Math.min(img.height, (gy + 1) * cell); y += 2) {
        for (let x = gx * cell; x < Math.min(img.width, (gx + 1) * cell); x += 2) {
          const i = (y * img.width + x) * 4;
          const d = Math.abs(img.data[i] - bg[0]) + Math.abs(img.data[i + 1] - bg[1]) + Math.abs(img.data[i + 2] - bg[2]);
          if (d > 48) diff++;
          n++;
        }
      }
      ink[gy * gw + gx] = n && diff / n > 0.08 ? 1 : 0;
    }
  }
  // dilate horizontally by 2 cells and vertically by 1 (text lines → paragraphs)
  const dil = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    if (!ink[y * gw + x]) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy >= 0 && yy < gh && xx >= 0 && xx < gw) dil[yy * gw + xx] = 1;
    }
  }
  const label = new Int32Array(gw * gh).fill(-1);
  const boxes:{ x0:number; y0:number; x1:number; y1:number }[] = [];
  for (let start = 0; start < dil.length; start++) {
    if (!dil[start] || label[start] >= 0) continue;
    const id = boxes.length;
    const b = { x0: Infinity, y0: Infinity, x1: -1, y1: -1 };
    const stack = [start];
    label[start] = id;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % gw, y = Math.floor(p / gw);
      b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y);
      for (const q of [p - 1, p + 1, p - gw, p + gw]) {
        if (q < 0 || q >= dil.length) continue;
        if ((q === p - 1 && x === 0) || (q === p + 1 && x === gw - 1)) continue;
        if (dil[q] && label[q] < 0) { label[q] = id; stack.push(q); }
      }
    }
    boxes.push(b);
  }
  const screenArea = img.width * img.height;
  return boxes
    .map((b) => {
      const x = b.x0 * cell, y = b.y0 * cell;
      const w = Math.min(img.width, (b.x1 + 1) * cell) - x, h = Math.min(img.height, (b.y1 + 1) * cell) - y;
      return [x, y, w, h] as BBox;
    })
    .filter((bb) => bb[2] * bb[3] >= minArea && bb[2] * bb[3] < screenArea * 0.6)
    .sort((a, b) => b[2] * b[3] - a[2] * a[3] || a[1] - b[1] || a[0] - b[0])
    .slice(0, maxBlocks)
    .map((bbox, i) => ({ id: `b${i + 1}`, role: 'other' as Role, bbox }));
}
