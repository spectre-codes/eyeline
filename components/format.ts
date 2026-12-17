import type { El, GuardCheck, OpId, VariantCtaStats, VariantWithChecks } from '@/lib/contracts';
import { OP_LABELS } from '@/lib/contracts';
import { formatDeltaPp, formatRelPct, formatSharePct } from '@/lib/engine/ctaStats';

/** Human-readable label for a detected element (handles upload heuristic blocks cleanly). */
export function formatBlockDetail(el?: El): string {
  if (!el) return '';
  if (el.text?.trim()) return `"${el.text.trim().slice(0, 40)}"`;
  if (el.role === 'other') {
    return `${el.id} (${Math.round(el.bbox[2])}×${Math.round(el.bbox[3])} px)`;
  }
  return '';
}

/** Deduplicate repeated op labels with count suffix, e.g. "Hide a distracting element above the fold (×3)". */
export function summarizeOpLabels(opIds: OpId[]): string[] {
  const counts = new Map<OpId, number>();
  const order: OpId[] = [];
  for (const id of opIds) {
    if (!counts.has(id)) order.push(id);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return order.map((id) => {
    const n = counts.get(id) ?? 1;
    return n > 1 ? `${OP_LABELS[id]} (×${n})` : OP_LABELS[id];
  });
}

/** Format ISO timestamp cleanly for replay provenance lines: "2026-12-17 14:58 UTC" */
export function formatRecordedAt(iso: string): string {
  if (!iso) return '';
  return `${iso.slice(0, 16).replace('T', ' ')} UTC`;
}

const ISO_TS_RE = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g;

/** Replace any raw ISO UTC timestamps in display log strings with "YYYY-MM-DD HH:MM UTC". */
export function formatIsoInText(text: string): string {
  return text.replace(ISO_TS_RE, (iso) => formatRecordedAt(iso));
}

/** Format fair share ratio cleanly (e.g. "0.21×") */
export function formatFairShare(v: number): string {
  return `${v.toFixed(2)}×`;
}

/**
 * Full honest CTA comparison line via lib/engine/ctaStats.ts formatters:
 *   "0.142% → 0.435% (+0.293 pp) · 0.21× → 0.48× fair share (+206%)"
 *   When noChange is true: shows "no change" and omits relative %.
 */
export function formatCtaComparison(st: VariantCtaStats): string {
  const before = formatSharePct(st.ctaShareBefore);
  const after = formatSharePct(st.ctaShareAfter);
  const fair = `${formatFairShare(st.fairShareBefore)} → ${formatFairShare(st.fairShareAfter)} fair share`;
  if (st.noChange) {
    return `${before} → ${after} (no change) · ${fair}`;
  }
  return `${before} → ${after} (${formatDeltaPp(st.ctaDeltaPp)}) · ${fair} (${formatRelPct(st)})`;
}

/** Variant switcher pill label: "V1 · CTA +0.293 pp" or "V1 · CTA no change" */
export function formatVariantPillDelta(st?: VariantCtaStats): string {
  if (!st) return '';
  if (st.noChange) return 'CTA no change';
  return `CTA ${formatDeltaPp(st.ctaDeltaPp)}`;
}

export type GuardChip = {
  label: string;
  result: 'pass' | 'fail' | 'n/a';
  title?: string;
};

/**
 * Summarize per-variant GuardCheck rows into a compact scannable strip.
 * Reads measured values strictly from `variant.guardChecks` (never recomputed).
 */
export function summarizeGuardChecks(v: VariantWithChecks): GuardChip[] {
  const checks = v.guardChecks;
  if (!checks || checks.length === 0) {
    if (v.status === 'rejected') return [];
    return [
      { label: 'Contrast', result: 'pass' },
      { label: 'Brand ΔE', result: 'pass' },
      { label: 'Dark-pattern', result: 'pass' },
      { label: 'Grounding', result: 'pass' },
      { label: 'Layout', result: v.shot ? 'pass' : 'n/a' },
    ];
  }

  const out: GuardChip[] = [];

  const pickBest = (list: GuardCheck[]) =>
    list.find((c) => c.result === 'fail') ??
    list.find((c) => c.result === 'pass') ??
    list[0];

  // 1. Contrast
  const contrast = pickBest(checks.filter((c) => c.check === 'contrast'));
  if (contrast) {
    const valStr = contrast.value !== null ? ` ${contrast.value.toFixed(2)}:1` : '';
    out.push({
      label: `Contrast${valStr}`,
      result: contrast.result,
      title: contrast.detail || contrast.target,
    });
  }

  // 2. Brand palette ΔE
  const palette = pickBest(checks.filter((c) => c.check === 'palette'));
  if (palette) {
    const valStr = palette.value !== null ? ` ${palette.value.toFixed(1)}` : '';
    out.push({
      label: `Brand ΔE${valStr}`,
      result: palette.result,
      title: palette.detail || palette.target,
    });
  }

  // 3. Copy length (only when evaluated on copy variants)
  const copyLen = pickBest(checks.filter((c) => c.check === 'copy_length'));
  if (copyLen && copyLen.result !== 'n/a') {
    const valStr = copyLen.value !== null && copyLen.limit !== null ? ` ${copyLen.value}/${copyLen.limit}w` : '';
    out.push({
      label: `Copy${valStr}`,
      result: copyLen.result,
      title: copyLen.detail || copyLen.target,
    });
  }

  // 4. Dark-pattern
  const dark = pickBest(checks.filter((c) => c.check === 'dark_patterns'));
  if (dark) {
    out.push({
      label: 'Dark-pattern',
      result: dark.result,
      title: dark.detail || dark.target,
    });
  }

  // 5. Grounding
  const ground = pickBest(checks.filter((c) => c.check === 'grounding'));
  if (ground) {
    out.push({
      label: 'Grounding',
      result: ground.result,
      title: ground.detail || ground.target,
    });
  }

  // 5b. Protected declutter target (shown whenever evaluated)
  const declutter = pickBest(checks.filter((c) => c.check === 'declutter_target'));
  if (declutter && declutter.result !== 'n/a') {
    out.push({
      label: declutter.result === 'fail' ? 'Protected element' : 'Declutter target',
      result: declutter.result,
      title: declutter.detail || declutter.target,
    });
  }

  // 6. Layout (combine viewport + overlap)
  const layoutChecks = checks.filter(
    (c) => c.check === 'layout_viewport' || c.check === 'layout_overlap',
  );
  if (layoutChecks.length > 0) {
    const anyFail = layoutChecks.some((c) => c.result === 'fail');
    const anyPass = layoutChecks.some((c) => c.result === 'pass');
    out.push({
      label: 'Layout',
      result: anyFail ? 'fail' : anyPass ? 'pass' : 'n/a',
      title: layoutChecks.map((c) => `${c.target}: ${c.detail ?? c.result}`).join(' · '),
    });
  }

  return out;
}
