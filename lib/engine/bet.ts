// Blind Gaze Bet scoring. A hit = the founder's click lands inside the top-20%-density region
// (the 20% of the first screen with the highest predicted attention). gapPx = mean distance between
// founder click k and predicted fixation k. score = hits / 3.
import type { BetResult, Click, Perception } from '../contracts';

export const TOP_REGION_FRACTION = 0.2;
export const BET_CLICKS = 3;

/** Attention value at the (1 − fraction) quantile: pixels ≥ this are the top region. */
export function topRegionThreshold(map:Float32Array, fraction = TOP_REGION_FRACTION): number {
  const sorted = Float32Array.from(map).sort();
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * (1 - fraction))));
  return sorted[idx];
}

export function mapValueAt(p:Pick<Perception, 'map'|'mapW'|'mapH'>, shotW:number, x:number, y:number): number {
  const scale = shotW / p.mapW;
  const mx = Math.min(p.mapW - 1, Math.max(0, Math.floor(x / scale)));
  const my = Math.min(p.mapH - 1, Math.max(0, Math.floor(y / scale)));
  return p.map[my * p.mapW + mx];
}

/** Boolean mask of the top region on the map grid (for drawing it in the UI). */
export function topRegionMask(map:Float32Array, fraction = TOP_REGION_FRACTION): Uint8Array {
  const t = topRegionThreshold(map, fraction);
  const m = new Uint8Array(map.length);
  for (let i = 0; i < map.length; i++) m[i] = map[i] >= t ? 1 : 0;
  return m;
}

export function scoreBet(clicks:Click[], p:Pick<Perception, 'map'|'mapW'|'mapH'|'scanpath'>, shotW:number): BetResult {
  const ordered = [...clicks].sort((a, b) => a.order - b.order).slice(0, BET_CLICKS);
  const t = topRegionThreshold(p.map);
  const hits = ordered.map((c) => mapValueAt(p, shotW, c.x, c.y) >= t);
  const gaps:number[] = [];
  ordered.forEach((c, k) => {
    const f = p.scanpath.find((s) => s.order === k + 1);
    if (f) gaps.push(Math.hypot(c.x - f.x, c.y - f.y));
  });
  const gapPx = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : 0;
  const score = Math.round((hits.filter(Boolean).length / BET_CLICKS) * 1000) / 1000;
  return { hits, gapPx, score };
}

/** One plain-language line for the "Your intuition vs the model" card. */
export function explainBet(r:BetResult): string {
  const h = r.hits.filter(Boolean).length;
  if (h === 3) return `All 3 of your guesses landed where the model predicts strangers look first. Your page reads the way you think it does.`;
  if (h === 0) return `None of your guesses landed in the top-attention area. Strangers are likely to see a different page than you do; on average your guesses were ${r.gapPx}px from the predicted fixations.`;
  return `${h} of 3 guesses landed in the top-attention area; on average your guesses were ${r.gapPx}px from the predicted fixations. That gap is the curse of knowledge: you know where things are, a stranger doesn't.`;
}
