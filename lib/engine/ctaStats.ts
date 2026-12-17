// CTA statistics per variant + the ONE rounding rule every label uses. Pure, deterministic.
//
//   fair share = (CTA share of first-screen attention) ÷ (CTA share of first-screen area)
//                1.0 = the CTA gets exactly the attention its size alone would earn.
//   "no change" iff |Δ| < NO_CHANGE_PP (0.005 percentage points); then the relative change is 0 too,
//   so "-2 %" and "no change" can never be shown together.
import type { Perception, VariantCtaStats } from '../contracts';

/** below this absolute change (percentage points) a share change is reported as "no change" */
export const NO_CHANGE_PP = 0.005;

type ShareRow = Perception['elShares'][number];

/**
 * Fair share of one element. The visible (first-screen) area comes from the element's own row:
 * metrics.ts stores density = share / √area, so area = (share / density)². Exact, and it is the
 * same clipped area the share was measured on (works for re-measured variant boxes too).
 */
export function fairShareOf(row:ShareRow|undefined, screenW:number, screenH:number): number {
  if (!row || !(row.share > 0) || !(row.density > 0)) return 0;
  const area = (row.share / row.density) ** 2;
  const areaShare = area / (screenW * screenH);
  return areaShare > 0 ? row.share / areaShare : 0;
}

/** Round a percentage for display: 3 decimals under 1 %, else 2. */
export function roundPct(pct:number): number {
  const d = Math.abs(pct) < 1 ? 1000 : 100;
  return Math.round(pct * d) / d;
}

/** Apply the no-change rule to a difference in percentage points. */
export function deltaPp(beforePct:number, afterPct:number): number {
  const d = afterPct - beforePct;
  if (Math.abs(d) < NO_CHANGE_PP) return 0;
  return Math.round(d * 1000) / 1000;
}

export function ctaStatsFor(
  variantId:string,
  baseline:Pick<Perception, 'elShares'>,
  after:Pick<Perception, 'elShares'>,
  ctaElId:string,
  screen:{ w:number; h:number },
): VariantCtaStats {
  const b = baseline.elShares.find((s) => s.id === ctaElId);
  const a = after.elShares.find((s) => s.id === ctaElId);
  const before = (b?.share ?? 0) * 100;
  const afterPct = (a?.share ?? 0) * 100;
  const d = deltaPp(before, afterPct);
  const noChange = d === 0;
  return {
    variantId,
    ctaShareBefore: roundPct(before),
    ctaShareAfter: roundPct(afterPct),
    ctaDeltaPp: d,
    fairShareBefore: Math.round(fairShareOf(b, screen.w, screen.h) * 1000) / 1000,
    fairShareAfter: Math.round(fairShareOf(a, screen.w, screen.h) * 1000) / 1000,
    relChangePct: noChange || before <= 0 ? 0 : Math.round(((afterPct - before) / before) * 1000) / 10,
    noChange,
  };
}

/** "0.155%" / "12.40%" (3 decimals under 1 %). */
export function formatSharePct(pct:number): string {
  return `${Math.abs(pct) < 1 ? pct.toFixed(3) : pct.toFixed(2)}%`;
}

/** "+0.012 pp" / "no change" */
export function formatDeltaPp(d:number): string {
  if (d === 0) return 'no change';
  return `${d > 0 ? '+' : '−'}${Math.abs(d) < 1 ? Math.abs(d).toFixed(3) : Math.abs(d).toFixed(2)} pp`;
}

/** "+87%" / "no change" */
export function formatRelPct(s:Pick<VariantCtaStats, 'noChange'|'relChangePct'>): string {
  if (s.noChange) return 'no change';
  const r = s.relChangePct;
  const mag = Math.abs(r) < 1 ? Math.abs(r).toFixed(1) : String(Math.round(Math.abs(r)));
  return `${r >= 0 ? '+' : '−'}${mag}%`;
}
