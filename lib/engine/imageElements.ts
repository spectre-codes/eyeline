// Upload flow helpers (no DOM available): palette, colours inside a box, and coarse "visual block"
// detection so element shares / rank / clutter still mean something on a plain screenshot.
// Pure functions over RGBA pixels.
import type { BBox, El, Role } from '../contracts';
import { contrastRatio, deltaE2000Rgb, kmeansColors, toHex, type RGB } from './color';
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

// ───────────────────────── upload CTA auto-pick ─────────────────────────
// Roles are unknown on a screenshot. The CTA is pre-selected only when something clearly looks like
// a button; otherwise none is, and the founder draws the box (never "the biggest block").

/** What "button-like" means for an uploaded screenshot. */
export const BUTTON_RULE = {
  minH: 28, maxH: 90, minW: 40, maxW: 480,
  /** buttons are wider than tall (excludes icons, avatars, dots in illustrations) */
  minAspect: 1.8,
  /** narrower than the screenshot (full-width strips are announcement bars / headers) */
  maxWidthFrac: 0.9,
  /** box area below this fraction of the screen: of the screenshot, or of a 1440×900 screen for a
   *  smaller (phone) screenshot, so a full-width phone button still counts */
  maxAreaFrac: 0.03,
  /** fill vs the ring around the box: WCAG contrast ≥ minContrast, or a strong hue change (ΔE2000) */
  minContrast: 2, minDeltaE: 30,
  /** the fill covers most of the box, and something (the label) is drawn on it */
  minFillFrac: 0.5, minLabelFrac: 0.02, maxLabelFrac: 0.5,
  /** ring around the box sampled for "its surroundings" (px) */
  ring: 10,
} as const;

const dist = (a:RGB, b:RGB) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

function ringPixels(img:ImageLike, [x, y, w, h]:BBox, pad:number, maxSamples:number): RGB[] {
  const out:RGB[] = [];
  const x0 = Math.max(0, x - pad), y0 = Math.max(0, y - pad), x1 = Math.min(img.width, x + w + pad), y1 = Math.min(img.height, y + h + pad);
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0) - w * h) / maxSamples)));
  for (let yy = y0; yy < y1; yy += step) for (let xx = x0; xx < x1; xx += step) {
    if (xx >= x && xx < x + w && yy >= y && yy < y + h) continue;
    const i = (yy * img.width + xx) * 4;
    out.push([img.data[i], img.data[i + 1], img.data[i + 2]]);
  }
  return out;
}

export type ButtonCheck = { ok:boolean; why:string; contrast:number; deltaE:number; fill:string; around:string };

/** Does this box look like a button: button-sized, one solid fill with a label, standing out from its surroundings? */
export function buttonLike(img:ImageLike, box:BBox): ButtonCheck {
  const [, , w, h] = box;
  const fail = (why:string):ButtonCheck => ({ ok: false, why, contrast: 0, deltaE: 0, fill: '', around: '' });
  if (h < BUTTON_RULE.minH || h > BUTTON_RULE.maxH) return fail(`height ${h} px outside ${BUTTON_RULE.minH}–${BUTTON_RULE.maxH}`);
  if (w < BUTTON_RULE.minW || w > BUTTON_RULE.maxW) return fail(`width ${w} px outside ${BUTTON_RULE.minW}–${BUTTON_RULE.maxW}`);
  if (w < BUTTON_RULE.minAspect * h) return fail(`not wider than tall (${w}×${h})`);
  if (w >= BUTTON_RULE.maxWidthFrac * img.width) return fail('spans the screenshot width (a bar, not a button)');
  if (w * h >= BUTTON_RULE.maxAreaFrac * Math.max(img.width * img.height, 1440 * 900)) return fail(`area ≥ ${BUTTON_RULE.maxAreaFrac * 100}% of the screen`);
  const inside = samplePixels(img, box, 2500);
  const fill = kmeansColors(inside, 2)[0]?.center;
  const aroundPx = ringPixels(img, box, BUTTON_RULE.ring, 1500);
  const around = kmeansColors(aroundPx, 2)[0]?.center;
  if (!fill || !around) return fail('no pixels');
  const fillFrac = inside.filter((p) => dist(p, fill) <= 40).length / inside.length;
  const labelFrac = inside.filter((p) => dist(p, fill) > 96).length / inside.length;
  const contrast = contrastRatio(fill, around), deltaE = deltaE2000Rgb(fill, around);
  const res = { contrast: Math.round(contrast * 100) / 100, deltaE: Math.round(deltaE), fill: toHex(fill), around: toHex(around) };
  if (fillFrac < BUTTON_RULE.minFillFrac) return { ok: false, why: `no solid fill (${Math.round(fillFrac * 100)}%)`, ...res };
  if (labelFrac < BUTTON_RULE.minLabelFrac || labelFrac > BUTTON_RULE.maxLabelFrac) return { ok: false, why: `no label on the fill (${Math.round(labelFrac * 100)}%)`, ...res };
  if (contrast < BUTTON_RULE.minContrast && deltaE < BUTTON_RULE.minDeltaE) return { ok: false, why: `weak contrast with its surroundings (${res.contrast}:1, ΔE ${res.deltaE})`, ...res };
  return { ok: true, why: 'button-like', ...res };
}

/** Share of the bbox (cells) not reachable from its border without crossing the component: enclosed holes (a label) count as inside. */
function solidity(comp:Int32Array, id:number, gw:number, x0:number, y0:number, x1:number, y1:number): number {
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const outside = new Uint8Array(bw * bh);
  const stack:number[] = [];
  const push = (x:number, y:number) => { const k = (y - y0) * bw + (x - x0); if (!outside[k] && comp[y * gw + x] !== id) { outside[k] = 1; stack.push(k); } };
  for (let x = x0; x <= x1; x++) { push(x, y0); push(x, y1); }
  for (let y = y0; y <= y1; y++) { push(x0, y); push(x1, y); }
  let n = 0;
  while (stack.length) {
    const k = stack.pop()!; n++;
    const x = (k % bw) + x0, y = Math.floor(k / bw) + y0;
    if (x > x0) push(x - 1, y); if (x < x1) push(x + 1, y); if (y > y0) push(x, y - 1); if (y < y1) push(x, y + 1);
  }
  return 1 - n / (bw * bh);
}

/**
 * Solid-fill regions that pass buttonLike: uniform 4 px cells grown into regions of one colour
 * (a label leaves holes; a button's padding keeps the region whole), edges refined to the pixel.
 * Finds buttons that detectBlocks merges with nearby text. Deterministic.
 */
export function detectButtons(img:ImageLike): BBox[] {
  const cell = 4, W = img.width;
  const gw = Math.floor(img.width / cell), gh = Math.floor(img.height / cell);
  const mean = new Float32Array(gw * gh * 3);
  const uni = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    let r = 0, g = 0, b = 0;
    for (let y = gy * cell; y < gy * cell + cell; y++) for (let x = gx * cell; x < gx * cell + cell; x++) {
      const i = (y * W + x) * 4; r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2];
    }
    const n = cell * cell, k = (gy * gw + gx) * 3;
    mean[k] = r / n; mean[k + 1] = g / n; mean[k + 2] = b / n;
    let maxd = 0;
    for (let y = gy * cell; y < gy * cell + cell; y++) for (let x = gx * cell; x < gx * cell + cell; x++) {
      const i = (y * W + x) * 4;
      maxd = Math.max(maxd, Math.abs(img.data[i] - mean[k]) + Math.abs(img.data[i + 1] - mean[k + 1]) + Math.abs(img.data[i + 2] - mean[k + 2]));
    }
    uni[gy * gw + gx] = maxd <= 36 ? 1 : 0;
  }
  const near = (p:number, seed:RGB) => Math.abs(mean[p * 3] - seed[0]) + Math.abs(mean[p * 3 + 1] - seed[1]) + Math.abs(mean[p * 3 + 2] - seed[2]) <= 30;
  const pxNear = (x:number, y:number, seed:RGB) => { const i = (y * W + x) * 4; return Math.abs(img.data[i] - seed[0]) + Math.abs(img.data[i + 1] - seed[1]) + Math.abs(img.data[i + 2] - seed[2]) <= 40; };
  const comp = new Int32Array(gw * gh).fill(-1);
  const out:BBox[] = [];
  for (let start = 0, id = 0; start < uni.length; start++) {
    if (!uni[start] || comp[start] >= 0) continue;
    const seed:RGB = [mean[start * 3], mean[start * 3 + 1], mean[start * 3 + 2]];
    let x0 = gw, y0 = gh, x1 = -1, y1 = -1;
    const stack = [start]; comp[start] = id;
    while (stack.length) {
      const p = stack.pop()!; const x = p % gw, y = (p - x) / gw;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      // 8-connected: JPEG noise at a rounded edge can leave a fill cell touching only diagonally
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if ((dx || dy) && xx >= 0 && xx < gw && yy >= 0 && yy < gh) {
          const q = yy * gw + xx;
          if (uni[q] && comp[q] < 0 && near(q, seed)) { comp[q] = id; stack.push(q); }
        }
      }
    }
    const me = id++;
    // cheap size gate in cells (edges may still grow by < 2 cells each side)
    const cw = (x1 - x0 + 1) * cell, ch = (y1 - y0 + 1) * cell;
    if (ch > BUTTON_RULE.maxH || cw > BUTTON_RULE.maxW || ch + 16 < BUTTON_RULE.minH || cw + 16 < BUTTON_RULE.minW) continue;
    if (solidity(comp, me, gw, x0, y0, x1, y1) < 0.8) continue; // a solid shape (label holes count as inside), not glyphs or a photo
    // refine edges to the pixel: grow while the next row/column is mostly the fill colour
    let px0 = x0 * cell, py0 = y0 * cell, px1 = (x1 + 1) * cell, py1 = (y1 + 1) * cell;
    const rowFill = (y:number) => { let k = 0; for (let x = px0; x < px1; x++) if (pxNear(x, y, seed)) k++; return k / (px1 - px0); };
    const colFill = (x:number) => { let k = 0; for (let y = py0; y < py1; y++) if (pxNear(x, y, seed)) k++; return k / (py1 - py0); };
    for (let i = 0; i < 8 && py0 > 0 && rowFill(py0 - 1) >= 0.5; i++) py0--;
    for (let i = 0; i < 8 && py1 < img.height && rowFill(py1) >= 0.5; i++) py1++;
    for (let i = 0; i < 8 && px0 > 0 && colFill(px0 - 1) >= 0.5; i++) px0--;
    for (let i = 0; i < 8 && px1 < img.width && colFill(px1) >= 0.5; i++) px1++;
    const box:BBox = [px0, py0, px1 - px0, py1 - py0];
    if (buttonLike(img, box).ok) out.push(box);
  }
  return out;
}

const overlap = (a:BBox, b:BBox) =>
  Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
/** the block holds most of the button (layout blocks are the button dilated by a few cells) */
const holds = (block:BBox, button:BBox) => overlap(block, button) >= 0.8 * button[2] * button[3];

export type UploadCtaPick = { bbox:BBox; blockId?:string; contrast:number; deltaE:number };

/**
 * The most prominent button-like box, or null. Candidates: detectButtons (pixel-exact boxes; blockId
 * = a layout block covering the same button, which it replaces) and layout blocks that pass
 * buttonLike themselves. Prominence = area × contrast with its surroundings, ×1.5 in the top 75%.
 */
export function pickUploadCta(img:ImageLike, blocks:El[]): UploadCtaPick|null {
  const cands:UploadCtaPick[] = [];
  const buttons = detectButtons(img);
  for (const box of buttons) {
    const c = buttonLike(img, box);
    // a block that is this button plus padding (button ≥ 40% of it) is replaced by the exact box
    const same = blocks.find((b) => holds(b.bbox, box) && box[2] * box[3] >= 0.4 * b.bbox[2] * b.bbox[3]);
    cands.push({ bbox: box, blockId: same?.id, contrast: c.contrast, deltaE: c.deltaE });
  }
  for (const b of blocks) {
    if (buttons.some((box) => holds(b.bbox, box))) continue; // the button itself is already a candidate
    const c = buttonLike(img, b.bbox);
    if (c.ok) cands.push({ bbox: b.bbox, blockId: b.id, contrast: c.contrast, deltaE: c.deltaE });
  }
  const score = (c:UploadCtaPick) => c.bbox[2] * c.bbox[3] * Math.min(8, Math.max(c.contrast, c.deltaE / 15)) * (c.bbox[1] + c.bbox[3] / 2 < img.height * 0.75 ? 1.5 : 1);
  return cands.sort((a, b) => score(b) - score(a) || a.bbox[1] - b.bbox[1] || a.bbox[0] - b.bbox[0])[0] ?? null;
}

export const UPLOAD_CTA_ID = 'cta_auto';

/**
 * Elements for an uploaded screenshot: layout blocks (role 'other') plus, when one is found, the
 * auto-picked CTA (role cta_primary: the matching block, or a new element 'cta_auto').
 * ctaElId null = nothing button-like: the UI asks the founder to draw the CTA box.
 */
export function uploadElements(img:ImageLike, opts:{ maxBlocks?:number } = {}): { elements:El[]; ctaElId:string|null; note:string } {
  const blocks = detectBlocks(img, { maxBlocks: opts.maxBlocks ?? 36 }).map((b) => elementFromBox(img, b.id, b.role, b.bbox));
  const pick = pickUploadCta(img, blocks);
  if (!pick) return { elements: blocks, ctaElId: null, note: 'No button-like block found: draw a box around your CTA' };
  const where = `${pick.bbox[2]}×${pick.bbox[3]} px at (${pick.bbox[0]}, ${pick.bbox[1]}), contrast ${pick.contrast}:1 with its surroundings`;
  if (pick.blockId) { // that block is the button: keep its id, use the exact box
    return { elements: blocks.map((b) => (b.id === pick.blockId ? elementFromBox(img, b.id, 'cta_primary', pick.bbox) : b)), ctaElId: pick.blockId, note: `Pre-selected a button-like block as the CTA (${where})` };
  }
  return { elements: [elementFromBox(img, UPLOAD_CTA_ID, 'cta_primary', pick.bbox), ...blocks], ctaElId: UPLOAD_CTA_ID, note: `Pre-selected a button-like box as the CTA (${where})` };
}
