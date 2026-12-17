// Element-level attention metrics on the FIRST SCREEN only. Pure, deterministic, 0 tokens.
//
// Element shares: every map pixel is assigned to the SMALLEST element whose box contains the pixel
// centre (no double counting), so shares never sum to more than 1. Pixels outside every element are
// page background and count for nothing. density = share ÷ √(visible area in px²); rank by density.
import { METRIC, type El, type Metric, type Perception, type Role, type Viewport } from '../contracts';
import { aaThreshold, contrastRatio, parseColor } from './color';
import { NO_CHANGE_PP, roundPct } from './ctaStats';

/** Roles whose attention is "on goal". Attention on any other element counts as leak (M4). */
export const GOAL_ROLES: readonly Role[] = ['headline', 'subheadline', 'cta_primary', 'price', 'form'];
/** Roles counted as leak (M4) unless the element is the chosen CTA. */
export const LEAK_ROLES: readonly Role[] = ['nav', 'logo', 'hero_media', 'social_proof', 'cta_secondary', 'other'];

export type Grid = { mapW:number; mapH:number; scale:number; shotW:number; shotH:number };

export function gridFor(mapW:number, mapH:number, shotW:number, shotH:number): Grid {
  return { mapW, mapH, scale: shotW / mapW, shotW, shotH };
}

/** Visible part of a bbox inside the first screen, or null. */
export function clipToScreen(b:El['bbox'], shotW:number, shotH:number): El['bbox']|null {
  const x0 = Math.max(0, b[0]), y0 = Math.max(0, b[1]);
  const x1 = Math.min(shotW, b[0] + b[2]), y1 = Math.min(shotH, b[1] + b[3]);
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  return [x0, y0, x1 - x0, y1 - y0];
}

export function aboveFold(elements:El[], shotW:number, shotH:number): El[] {
  return elements.filter((e) => clipToScreen(e.bbox, shotW, shotH));
}

/**
 * Ownership grid: owner[i] = index into `els` of the smallest element containing map pixel i, or -1.
 * Painter's algorithm: paint larger elements first so smaller (nested) ones overwrite them.
 */
export function ownershipGrid(els:El[], g:Grid): Int32Array {
  const owner = new Int32Array(g.mapW * g.mapH).fill(-1);
  const order = els
    .map((e, i) => ({ i, area: e.bbox[2] * e.bbox[3], id: e.id }))
    .sort((a, b) => b.area - a.area || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const { i } of order) {
    const c = clipToScreen(els[i].bbox, g.shotW, g.shotH);
    if (!c) continue;
    // map pixel (mx,my) centre in shot px = ((mx+0.5)*scale, (my+0.5)*scale); inside if x0 <= cx < x1
    const mx0 = Math.max(0, Math.ceil(c[0] / g.scale - 0.5));
    const mx1 = Math.min(g.mapW - 1, Math.ceil((c[0] + c[2]) / g.scale - 0.5) - 1);
    const my0 = Math.max(0, Math.ceil(c[1] / g.scale - 0.5));
    const my1 = Math.min(g.mapH - 1, Math.ceil((c[1] + c[3]) / g.scale - 0.5) - 1);
    for (let y = my0; y <= my1; y++) {
      const row = y * g.mapW;
      for (let x = mx0; x <= mx1; x++) owner[row + x] = i;
    }
  }
  return owner;
}

export type ElShare = Perception['elShares'][number];

export function elementShares(map:Float32Array, els:El[], g:Grid, owner = ownershipGrid(els, g)): ElShare[] {
  const sums = new Float64Array(els.length);
  for (let p = 0; p < owner.length; p++) if (owner[p] >= 0) sums[owner[p]] += map[p];
  const rows = els
    .map((e, i) => {
      const c = clipToScreen(e.bbox, g.shotW, g.shotH);
      if (!c) return null;
      const share = sums[i];
      return { id: e.id, share, density: share / Math.sqrt(c[2] * c[3]), rank: 0 };
    })
    .filter((r):r is ElShare => r !== null);
  rows
    .slice()
    .sort((a, b) => b.density - a.density || (a.id < b.id ? -1 : 1))
    .forEach((r, k) => { r.rank = k + 1; });
  return rows;
}

// fraction → %: 3 decimals under 1 % (CTA shares are often < 1 %), else 2 (one rule: ctaStats.roundPct)
const pct = (v:number) => roundPct(v * 100);

export type MetricContext = {
  elements:El[];
  ctaElId:string;
  viewport:Viewport;
  shotW:number;
  shotH:number;
  /** mobile elements, for M6 (tap target), looked up by the same id */
  mobileElements?:El[];
};

export function computeMetrics(shares:ElShare[], ctx:MetricContext): Metric[] {
  const byId = new Map(ctx.elements.map((e) => [e.id, e]));
  const shareOf = (id:string) => shares.find((s) => s.id === id);
  const cta = byId.get(ctx.ctaElId);
  const ctaRow = shareOf(ctx.ctaElId);
  const metrics:Metric[] = [];

  metrics.push({ id: METRIC.cta_share, label: 'CTA attention share', value: pct(ctaRow?.share ?? 0), unit: '%' });
  metrics.push({ id: METRIC.cta_rank, label: 'CTA rank (attention density)', value: ctaRow?.rank ?? shares.length + 1, unit: `of ${shares.length}` });

  let headline = 0, leak = 0;
  for (const s of shares) {
    const e = byId.get(s.id);
    if (!e) continue;
    if (e.role === 'headline') headline += s.share;
    if (s.id !== ctx.ctaElId && LEAK_ROLES.includes(e.role)) leak += s.share;
  }
  metrics.push({ id: METRIC.headline_share, label: 'Headline attention share', value: pct(headline), unit: '%' });
  metrics.push({ id: METRIC.leak_share, label: 'Attention leak (nav, logos, hero media, other)', value: pct(leak), unit: '%' });

  const fg = parseColor(cta?.color), bg = parseColor(cta?.bg);
  if (cta && fg && bg) {
    const ratio = contrastRatio(fg, bg);
    const need = aaThreshold(cta.fontPx);
    metrics.push({ id: METRIC.cta_contrast, label: `CTA text contrast (AA needs ${need}:1)`, value: Math.round(ratio * 100) / 100, unit: ':1', pass: ratio >= need });
  }

  const mob = (ctx.viewport === 'mobile' ? ctx.elements : ctx.mobileElements)?.find((e) => e.id === ctx.ctaElId);
  if (mob) {
    const w = mob.bbox[2], h = mob.bbox[3];
    metrics.push({ id: METRIC.cta_target_ok, label: 'Mobile CTA tap target (WCAG 2.2 2.5.8: ≥ 24×24 px)', value: Math.round(Math.min(w, h)), unit: 'px', pass: w >= 24 && h >= 24 });
  }

  metrics.push({ id: METRIC.clutter, label: 'Elements above the fold', value: shares.length, unit: 'elements' });
  return metrics;
}

export function metricValue(metrics:Metric[], id:string): number|undefined {
  return metrics.find((m) => m.id === id)?.value;
}

/**
 * Per-metric delta (variant − baseline) for every metric present in both. Same rule as the CTA
 * stats: |Δ| < 0.005 → exactly 0 ("no change"); else 3 decimals for % metrics, 2 otherwise.
 */
export function metricDeltas(base:Metric[], next:Metric[]): Record<string, number> {
  const out:Record<string, number> = {};
  for (const m of next) {
    const b = base.find((x) => x.id === m.id);
    if (!b) continue;
    const d = m.value - b.value;
    const q = m.unit === '%' ? 1000 : 100;
    out[m.id] = Math.abs(d) < NO_CHANGE_PP ? 0 : Math.round(d * q) / q;
  }
  return out;
}
