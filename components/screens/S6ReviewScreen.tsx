'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentResult,
  BBox,
  El,
  OpId,
  Perception,
  ReviewDecision,
  ReviewState,
  Shot,
  Variant,
} from '@/lib/contracts';
import { METRIC, OP_LABELS } from '@/lib/contracts';
import { topScore } from '@/lib/agent/run';
import { formatDeltaPp, formatRelPct, formatSharePct } from '@/lib/engine/ctaStats';
import { divergingFlowRGBA, OP_TRADEOFFS } from '@/lib/engine/insights';
import { reasonQuality } from '@/lib/run/session';
import { formatBlockDetail, formatFairShare, formatVariantPillDelta, summarizeOpLabels } from '../format';
import { HeatmapCanvas, InfernoLegend, formatRole } from '../HeatmapCanvas';
import { formatTimeShort } from '../TopBar';
import type { VariantPerceptionsMap } from '../types';
import {
  IconAlert,
  IconArrowDown,
  IconArrowRight,
  IconArrowUp,
  IconCheck,
  IconGrip,
  IconLock,
  IconSliders,
  IconUnlock,
  IconX,
} from '../Icons';

export type S6ReviewScreenProps = {
  originalShot: Shot;
  baselinePerception: Perception;
  elements: El[];
  ctaElId: string;
  agent: AgentResult;
  variantPerceptions: VariantPerceptionsMap;
  savedReview?: ReviewState;
  sessionSeed?: string;
  hideSubtitle?: boolean;
  onRevealScores: (review: ReviewState) => void;
  onUpdateDisagreement: (disagreement?: ReviewState['disagreement']) => void;
  onContinueToExport: () => void;
};

type DraftDecision = {
  choice: 'keep' | 'kill' | null;
  reason: string;
};

type CompareLens = 'clean' | 'heatmaps' | 'diverging';

const opKey = (variantId: string, opId: OpId, idx: number) => `${variantId}::${opId}::${idx}`;

function normalizeReason(reason: string): string {
  return reason.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Deterministic per-session FNV-1a seeded Fisher-Yates shuffle (breaks V1-first order bias). */
function shuffleDeterministically<T extends { id: string }>(items: T[], seedStr: string): T[] {
  if (items.length <= 1) return [...items];
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const nextRand = () => {
    h = (Math.imul(1664525, h) + 1013904223) >>> 0;
    return h / 0x100000000;
  };
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  // Ensure order actually differs from raw V1..Vn order when there are >= 2 items
  if (copy.every((item, idx) => item.id === items[idx].id)) {
    const first = copy.shift()!;
    copy.push(first);
  }
  return copy;
}

function optionLetter(idx: number): string {
  return `Option ${String.fromCharCode(65 + (idx % 26))}`;
}

/** Look up VariantCtaStats for a variant from agent.ctaStats (zero recomputation). */
function ctaStatsOf(agent: AgentResult, variantId: string) {
  return agent.ctaStats?.find((s) => s.variantId === variantId);
}

function formatMetricVal(value: number, unit?: string, metricId?: string): string {
  const isShare =
    metricId === METRIC.cta_share ||
    metricId === METRIC.headline_share ||
    metricId === METRIC.leak_share;
  if (isShare) return formatSharePct(value);
  if (!unit) return String(value);
  return unit === '%' || unit === ':1' ? `${value}${unit}` : `${value} ${unit}`;
}

function DivergingFlowLegend({ netShiftMass }: { netShiftMass: number }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
      <span className="font-medium text-cyan-300">Drained</span>
      <span className="text-zinc-600">←</span>
      <div
        className="h-2 w-28 rounded-full border border-white/10"
        style={{
          background:
            'linear-gradient(90deg, rgb(6,182,212) 0%, rgb(8,145,178) 28%, rgba(24,24,27,0.7) 50%, rgb(217,119,6) 72%, rgb(253,224,71) 100%)',
        }}
        aria-label="Diverging attention flow from cool cyan drained distraction through zero to hot amber gained attention"
      />
      <span className="text-zinc-600">→</span>
      <span className="font-medium text-amber-300">Gained</span>
      <span className="font-mono text-zinc-500">
        · {(netShiftMass * 100).toFixed(1)}% shifted
      </span>
    </div>
  );
}

/** Interactive Before/After viewer with Clean, Inferno Heatmaps, and Diverging Flow (After − Before) lenses */
function BeforeAfterSlider({
  originalShot,
  variantShot,
  variantLabel,
  ctaBbox,
  baselinePerception,
  variantPerception,
}: {
  originalShot: Shot;
  variantShot: Shot;
  variantLabel: string;
  ctaBbox?: BBox;
  baselinePerception: Perception;
  variantPerception?: Perception;
}) {
  const defaultSplitPct =
    ctaBbox && originalShot.width > 0
      ? Math.max(
          2.5,
          Math.min(85, Math.floor(((ctaBbox[0] / originalShot.width) * 100 - 1.2) * 2) / 2),
        )
      : 50;
  const [splitPct, setSplitPct] = useState(defaultSplitPct);
  const [lens, setLens] = useState<CompareLens>('clean');
  const [opacity, setOpacity] = useState(0.74);
  const flowCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const flowResult = useMemo(() => {
    if (!variantPerception) return null;
    if (
      baselinePerception.mapW !== variantPerception.mapW ||
      baselinePerception.mapH !== variantPerception.mapH
    ) {
      return null;
    }
    return divergingFlowRGBA(baselinePerception.map, variantPerception.map);
  }, [baselinePerception, variantPerception]);

  useEffect(() => {
    if (lens !== 'diverging' || !flowResult || !flowCanvasRef.current) return;
    const canvas = flowCanvasRef.current;
    canvas.width = baselinePerception.mapW;
    canvas.height = baselinePerception.mapH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const imgData = ctx.createImageData(baselinePerception.mapW, baselinePerception.mapH);
    imgData.data.set(flowResult.rgba);
    ctx.putImageData(imgData, 0, 0);
  }, [lens, flowResult, baselinePerception.mapW, baselinePerception.mapH]);

  const showHeatmaps = lens === 'heatmaps';
  const showDiverging = lens === 'diverging' && Boolean(flowResult);

  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-zinc-800 bg-[#131316] p-3">
      <div className="mb-2.5 flex min-w-0 flex-wrap items-center justify-between gap-2 px-1 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {showDiverging ? (
            <span className="rounded-md bg-[#1a1a1f] px-2 py-0.5 text-zinc-200">
              Attention delta: {variantLabel} − Original
            </span>
          ) : (
            <>
              <span className="rounded-md bg-[#1a1a1f] px-2 py-0.5 text-zinc-300">Left: Original</span>
              <span className="rounded-md bg-[#1a1a1f] px-2 py-0.5 text-zinc-200">
                Right: {variantLabel}
              </span>
            </>
          )}
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2.5">
          {variantPerception && (
            <>
              <div
                role="group"
                aria-label="Comparison lens"
                data-testid="compare-lens-toggle"
                className="flex max-w-full flex-wrap rounded-lg bg-[#1a1a1f] p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  onClick={() => setLens('clean')}
                  className={`rounded-md px-2 py-1 font-medium transition-colors ${
                    lens === 'clean' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Split
                </button>
                <button
                  type="button"
                  onClick={() => setLens('heatmaps')}
                  className={`rounded-md px-2 py-1 font-medium transition-colors ${
                    lens === 'heatmaps' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Heatmaps
                </button>
                {flowResult && (
                  <button
                    type="button"
                    data-testid="lens-diverging-btn"
                    onClick={() => setLens('diverging')}
                    className={`rounded-md px-2 py-1 font-medium transition-colors ${
                      lens === 'diverging'
                        ? 'bg-amber-500/20 text-amber-200'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Diverging Flow (After − Before)
                  </button>
                )}
              </div>
              {lens !== 'clean' && (
                <label className="flex items-center gap-1.5 text-zinc-400">
                  <input
                    type="range"
                    min={0.2}
                    max={1}
                    step={0.05}
                    value={opacity}
                    onChange={(e) => setOpacity(parseFloat(e.target.value))}
                    className="eyeline-range w-20"
                    aria-label="Comparison overlay opacity"
                  />
                  <span className="font-mono text-xs">{Math.round(opacity * 100)}%</span>
                </label>
              )}
            </>
          )}
        </div>
      </div>

      {/* Viewer stage: Diverging Flow overlay OR Split Slider */}
      {showDiverging && flowResult ? (
        <div
          data-testid="diverging-flow-stage"
          className="relative w-full overflow-hidden rounded-lg bg-zinc-950 select-none"
          style={{ aspectRatio: `${originalShot.width} / ${originalShot.height}` }}
        >
          <img
            src={variantShot.dataUrl}
            alt={`${variantLabel} with diverging attention flow overlay`}
            draggable={false}
            className="block h-full w-full object-contain brightness-[0.82]"
          />
          <canvas
            ref={flowCanvasRef}
            aria-label="Diverging attention shift overlay: cool cyan drained distraction, hot amber gained attention"
            className="pointer-events-none absolute inset-0 h-full w-full transition-opacity duration-150"
            style={{ opacity }}
          />
          {ctaBbox && (
            <svg
              viewBox={`0 0 ${originalShot.width} ${originalShot.height}`}
              className="pointer-events-none absolute inset-0 h-full w-full"
              aria-hidden="true"
            >
              <rect
                x={ctaBbox[0]}
                y={ctaBbox[1]}
                width={ctaBbox[2]}
                height={ctaBbox[3]}
                rx={4}
                fill="none"
                stroke="#f59e0b"
                strokeWidth={2.5}
                strokeDasharray="6 4"
              />
            </svg>
          )}
        </div>
      ) : (
        <div
          className="relative w-full overflow-hidden rounded-lg bg-zinc-950 select-none"
          style={{ aspectRatio: `${originalShot.width} / ${originalShot.height}` }}
        >
          <div className="absolute inset-0">
            <HeatmapCanvas
              shot={variantShot}
              perception={showHeatmaps ? variantPerception : null}
              showHeatmap={showHeatmaps}
              heatmapOpacity={opacity}
              showScanpath={showHeatmaps}
              className="h-full w-full rounded-none border-0"
              imgAlt={`${variantLabel} after changes`}
            />
          </div>

          <div
            className="absolute inset-0"
            style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
          >
            <HeatmapCanvas
              shot={originalShot}
              perception={showHeatmaps ? baselinePerception : null}
              showHeatmap={showHeatmaps}
              heatmapOpacity={opacity}
              showScanpath={showHeatmaps}
              className="h-full w-full rounded-none border-0"
              imgAlt="Original landing page before changes"
            />
          </div>

          {/* Vertical divider handle */}
          <div
            className="pointer-events-none absolute top-0 bottom-0 z-10 w-0.5 bg-zinc-100 shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
            style={{ left: `${splitPct}%` }}
          >
            <div className="absolute top-1/2 left-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-zinc-950 bg-zinc-100 text-zinc-950 shadow-lg">
              <IconSliders size={14} />
            </div>
          </div>

          <input
            type="range"
            min={2}
            max={98}
            step={0.5}
            value={splitPct}
            onChange={(e) => setSplitPct(Number(e.target.value))}
            aria-label="Before and after comparison split slider"
            className="absolute inset-0 z-20 h-full w-full cursor-ew-resize opacity-0"
          />
        </div>
      )}

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-zinc-500">
        <span>
          {showDiverging
            ? 'Cool Cyan = distraction drained · Hot Amber = attention gained'
            : `Drag handle or use arrow keys to compare Original vs ${variantLabel}`}
        </span>
        {showHeatmaps && <InfernoLegend />}
        {showDiverging && flowResult && <DivergingFlowLegend netShiftMass={flowResult.netShiftMass} />}
      </div>
    </div>
  );
}

export function S6ReviewScreen({
  originalShot,
  baselinePerception,
  elements,
  ctaElId,
  agent,
  variantPerceptions,
  savedReview,
  sessionSeed,
  hideSubtitle = false,
  onRevealScores,
  onUpdateDisagreement,
  onContinueToExport,
}: S6ReviewScreenProps) {
  const reviewableVariants = useMemo(
    () => agent.variants.filter((v) => v.status !== 'rejected'),
    [agent.variants],
  );
  const shuffleSeed = useMemo(
    () =>
      `${sessionSeed ?? 'session'}::${ctaElId}::${agent.variants.map((v) => v.id).join(',')}::${agent.baselineFairShare}`,
    [sessionSeed, ctaElId, agent.variants, agent.baselineFairShare],
  );
  const shuffledVariants = useMemo(
    () => shuffleDeterministically(reviewableVariants, shuffleSeed),
    [reviewableVariants, shuffleSeed],
  );
  const blindLabelById = useMemo(() => {
    const map = new Map<string, string>();
    shuffledVariants.forEach((v, idx) => map.set(v.id, optionLetter(idx)));
    return map;
  }, [shuffledVariants]);

  const elById = useMemo(() => new Map(elements.map((e) => [e.id, e])), [elements]);
  const hypById = useMemo(() => new Map(agent.hypotheses.map((h) => [h.id, h])), [agent.hypotheses]);

  const isRevealed = Boolean(savedReview?.scoresRevealedAt);

  const labelFor = (id: string, revealed = isRevealed): string => {
    if (id === 'original') return 'Original';
    const blind = blindLabelById.get(id) ?? 'Option';
    return revealed ? `${blind} = ${id.toUpperCase()}` : blind;
  };

  const defaultRanking = useMemo(
    () => [...shuffledVariants.map((v) => v.id), 'original'],
    [shuffledVariants],
  );

  const [ranking, setRanking] = useState<string[]>(
    savedReview?.ranking?.length ? savedReview.ranking : defaultRanking,
  );
  const [dragId, setDragId] = useState<string | null>(null);
  const [zoomImg, setZoomImg] = useState<{ label: string; src: string } | null>(null);
  const [showLockedDetails, setShowLockedDetails] = useState(false);
  const [dismissedCoherenceKey, setDismissedCoherenceKey] = useState<string | null>(null);

  const [drafts, setDrafts] = useState<Record<string, DraftDecision>>(() => {
    const init: Record<string, DraftDecision> = {};
    const seenCounts = new Map<string, number>();
    for (const v of shuffledVariants) {
      v.ops.forEach((op, idx) => {
        const pairKey = `${v.id}::${op.opId}`;
        const occ = seenCounts.get(pairKey) ?? 0;
        seenCounts.set(pairKey, occ + 1);
        const matches = (savedReview?.decisions ?? []).filter(
          (d) => d.variantId === v.id && d.opId === op.opId,
        );
        const saved = matches[occ];
        init[opKey(v.id, op.opId, idx)] = saved
          ? { choice: saved.keep ? 'keep' : 'kill', reason: saved.reason }
          : { choice: null, reason: '' };
      });
    }
    return init;
  });

  const resolvedTopScore = useMemo(
    () => agent.topScore ?? topScore(agent.scores, agent.variants),
    [agent.topScore, agent.scores, agent.variants],
  );
  const topScoreId = resolvedTopScore.variantId ?? undefined;
  const scoredVariantIds = useMemo(
    () => agent.scores.map((s) => s.variantId),
    [agent.scores],
  );
  const initialCompareId = useMemo(() => {
    const firstRankedScored = ranking.find((id) => scoredVariantIds.includes(id));
    return firstRankedScored ?? topScoreId ?? scoredVariantIds[0] ?? '';
  }, [ranking, scoredVariantIds, topScoreId]);

  const [compareId, setCompareId] = useState<string>(initialCompareId);

  const userPick = (savedReview?.ranking ?? ranking)[0] ?? 'original';
  const hasDisagreement = Boolean(isRevealed && topScoreId && userPick !== topScoreId);
  const [disagreeMode, setDisagreeMode] = useState<'keep_mine' | 'use_model'>('keep_mine');
  const [disagreeReason, setDisagreeReason] = useState(savedReview?.disagreement?.reason ?? '');

  function moveRank(id: string, delta: -1 | 1) {
    if (isRevealed) return;
    setRanking((prev) => {
      const idx = prev.indexOf(id);
      const nextIdx = idx + delta;
      if (idx < 0 || nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  }

  function handleDrop(targetId: string) {
    if (isRevealed || !dragId || dragId === targetId) return;
    setRanking((prev) => {
      const from = prev.indexOf(dragId);
      const to = prev.indexOf(targetId);
      if (from < 0 || to < 0) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(from, 1);
      copy.splice(to, 0, moved);
      return copy;
    });
    setDragId(null);
  }

  function setOpChoice(key: string, choice: 'keep' | 'kill') {
    if (isRevealed) return;
    setDrafts((prev) => ({
      ...prev,
      [key]: { choice, reason: prev[key]?.reason ?? '' },
    }));
  }

  function setOpReason(key: string, reason: string) {
    if (isRevealed) return;
    setDrafts((prev) => ({
      ...prev,
      [key]: { choice: prev[key]?.choice ?? null, reason },
    }));
  }

  const allOpEntries = shuffledVariants.flatMap((v) =>
    v.ops.map((op, idx) => ({ variant: v, op, idx, key: opKey(v.id, op.opId, idx) })),
  );

  // Count normalized non-empty reasons across the whole review to catch copy-pasted reasons
  const reasonCounts = new Map<string, number>();
  for (const entry of allOpEntries) {
    const norm = normalizeReason(drafts[entry.key]?.reason ?? '');
    if (norm) reasonCounts.set(norm, (reasonCounts.get(norm) ?? 0) + 1);
  }

  let undecidedCount = 0;
  let invalidKeepCount = 0;
  let duplicateKeepCount = 0;
  for (const entry of allOpEntries) {
    const d = drafts[entry.key];
    if (!d || !d.choice) {
      undecidedCount++;
    } else if (d.choice === 'keep') {
      const qual = reasonQuality(d.reason);
      const norm = normalizeReason(d.reason);
      const isDup = Boolean(norm) && (reasonCounts.get(norm) ?? 0) > 1;
      if (!qual.ok) {
        invalidKeepCount++;
      } else if (isDup) {
        invalidKeepCount++;
        duplicateKeepCount++;
      }
    }
  }
  const canReveal = undecidedCount === 0 && invalidKeepCount === 0;

  // Coherence note before Reveal: #1-ranked variant has zero kept changes (all ops killed)
  const topRankedId = ranking[0];
  const topRankedOps =
    topRankedId && topRankedId !== 'original'
      ? allOpEntries.filter((e) => e.variant.id === topRankedId)
      : [];
  const topRankedAllKilled =
    topRankedOps.length > 0 && topRankedOps.every((e) => drafts[e.key]?.choice === 'kill');
  const coherenceKey = topRankedAllKilled
    ? `${topRankedId}:${topRankedOps.map((e) => drafts[e.key]?.choice).join(',')}`
    : null;
  const showCoherenceNote = Boolean(!isRevealed && coherenceKey && dismissedCoherenceKey !== coherenceKey);

  function handleRevealClick() {
    if (!canReveal) return;
    const decisions: ReviewDecision[] = allOpEntries.map(({ variant, op, key }) => {
      const d = drafts[key];
      const keep = d.choice === 'keep';
      const trimmed = d.reason.trim();
      return {
        variantId: variant.id,
        opId: op.opId,
        keep,
        reason: trimmed || (keep ? '' : 'Not aligned with brand or goal'),
      };
    });
    const nextReview: ReviewState = {
      ranking,
      decisions,
      scoresRevealedAt: new Date().toISOString(),
    };
    onRevealScores(nextReview);
    const preferredCompare = ranking.find((id) => scoredVariantIds.includes(id)) ?? topScoreId ?? scoredVariantIds[0] ?? '';
    if (preferredCompare) setCompareId(preferredCompare);
  }

  const disagreeQuality = reasonQuality(disagreeReason);
  const canProceedToExport =
    !hasDisagreement ||
    disagreeMode === 'use_model' ||
    disagreeQuality.ok;

  function handleExportClick() {
    if (hasDisagreement && topScoreId) {
      if (disagreeMode === 'keep_mine') {
        if (!disagreeQuality.ok) return;
        onUpdateDisagreement({
          pick: userPick,
          topScore: topScoreId,
          reason: disagreeReason.trim(),
        });
      } else {
        onUpdateDisagreement(undefined);
      }
    }
    onContinueToExport();
  }

  const activeCompareVariant: Variant | undefined = agent.variants.find((v) => v.id === compareId);
  const activeScore = agent.scores.find((s) => s.variantId === compareId);
  const lockedRankingLabel = (savedReview?.ranking ?? ranking)
    .map((id) => labelFor(id, true))
    .join(', ');
  const keptDecisionCount = (savedReview?.decisions ?? []).filter((d) => d.keep).length;
  const killedDecisionCount = (savedReview?.decisions ?? []).filter((d) => !d.keep).length;

  const hasScores = agent.scores.length > 0;
  const hasVariants = reviewableVariants.length > 0;

  return (
    <div className="mx-auto w-full max-w-[1440px] min-w-0 overflow-x-hidden px-4 py-6 lg:px-6">
      {/* Header (max one small neutral pill) */}
      <div className="mb-5 flex min-w-0 flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex items-center gap-2">
            {isRevealed && savedReview?.scoresRevealedAt ? (
              <span
                data-testid="review-locked-chip"
                className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900 px-2.5 py-0.5 text-xs text-zinc-300"
              >
                <IconLock size={11} className="text-zinc-400" />
                Review sealed at <span className="font-mono">{formatTimeShort(savedReview.scoresRevealedAt)}</span>
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-zinc-900 px-2.5 py-0.5 text-xs text-zinc-400">
                {hasScores ? 'Human Gate 2 · Double-blind review' : 'Human Gate 2 · Founder review'}
              </span>
            )}
          </div>
          <h1 className="text-xl font-semibold text-zinc-100">
            {isRevealed
              ? hasScores
                ? 'Scores revealed — compare before & after'
                : !hasVariants
                  ? 'Decision sealed — keeping your original page'
                  : 'Review sealed — ready to export'
              : !hasVariants
                ? 'No changes to review — confirm keeping your original page'
                : hasScores
                  ? 'Rank by brand fit and keep or kill each change — before seeing scores'
                  : 'Rank by brand fit and keep or kill each proposed patch'}
          </h1>
          <p className="mt-1 text-xs text-zinc-300">
            Anti-rubber-stamp gate: EYELINE requires your own short rationale per decision so AI never auto-approves changes.
          </p>
          {!hideSubtitle && (
            <p className="mt-0.5 text-xs text-zinc-400">
              {isRevealed
                ? hasScores
                  ? 'Your blind ranking and reasons are locked into the Decision Record. Review the unblinded model deltas and resolve any disagreement below.'
                  : 'Your decisions and reasons are sealed into the Decision Record. Continue to export your report and A/B plan.'
                : !hasVariants
                  ? 'Review the recommendation below and seal your decision into the Decision Record.'
                  : hasScores
                    ? 'Variants are shuffled as Option A / B / C and scores stay hidden until you rank them and record your reasons.'
                    : 'Rank the proposed CSS patches and record a real reason for every change you keep.'}
            </p>
          )}
        </div>

        {isRevealed && (
          <button
            type="button"
            data-testid="continue-to-export-btn"
            disabled={!canProceedToExport}
            onClick={handleExportClick}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <span>Continue to Validate &amp; Export</span>
            <IconArrowRight size={15} />
          </button>
        )}
      </div>

      {/* ═══════════════ POST-REVEAL SECTION ═══════════════ */}
      {isRevealed && (
        <section className="mb-8 space-y-5" aria-label="Revealed scores and before-after comparison">
          {/* Full Agent stopReason (revealed only after double-blind gate) */}
          {agent.stopReason && (
            <div
              data-testid="revealed-stop-reason"
              className="flex items-start gap-2.5 rounded-xl border border-zinc-800 bg-[#131316] px-4 py-3 text-xs text-zinc-300"
            >
              <IconAlert size={14} className="mt-0.5 shrink-0 text-zinc-400" />
              <span>
                <strong className="font-medium text-zinc-200">Agent summary:</strong> {agent.stopReason}
              </span>
            </div>
          )}

          {/* Calm Disagreement Prompt */}
          {hasDisagreement && topScoreId && (
            <div
              data-testid="disagreement-prompt"
              className="rounded-xl border border-zinc-700 bg-[#141418] p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <IconAlert size={18} className="mt-0.5 shrink-0 text-zinc-300" />
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-100">
                      Your pick differs from the model&apos;s. Keep yours?
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                      You ranked <strong className="text-zinc-100">{labelFor(userPick, true)}</strong> #1 for brand and message fit, while the attention model scored{' '}
                      <strong className="text-zinc-100">{labelFor(topScoreId, true)}</strong> highest. Both choices are valid — your decision and reasoning are logged in the Decision Record.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setDisagreeMode('keep_mine')}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      disagreeMode === 'keep_mine'
                        ? 'border-amber-500 bg-amber-500/15 text-amber-200'
                        : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500'
                    }`}
                  >
                    Keep my pick ({labelFor(userPick, true)})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDisagreeMode('use_model');
                      setCompareId(topScoreId);
                    }}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                      disagreeMode === 'use_model'
                        ? 'border-amber-500 bg-amber-500/15 text-amber-200'
                        : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500'
                    }`}
                  >
                    Side with model ({labelFor(topScoreId, true)})
                  </button>
                </div>
              </div>

              {disagreeMode === 'keep_mine' && (
                <div className="mt-3.5 max-w-2xl">
                  <label htmlFor="disagreement-reason" className="block text-xs font-medium text-zinc-200">
                    Why are you keeping {labelFor(userPick, true)} over {labelFor(topScoreId, true)}? (logged in Decision Record)
                  </label>
                  <input
                    id="disagreement-reason"
                    type="text"
                    value={disagreeReason}
                    onChange={(e) => setDisagreeReason(e.target.value)}
                    placeholder="e.g., Keeping our brand tone matters more than extra visual weight on the button"
                    className="mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
                  />
                  {!disagreeQuality.ok && (
                    <p className="mt-1 text-xs text-rose-400">
                      {disagreeQuality.hint ?? 'Say why in your own words'} (4+ words)
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Calm note when variants were scored but none met the ≥ 0.005 pp threshold (no top score / no disagreement) */}
          {agent.scores.length > 0 && !topScoreId && (
            <p
              data-testid="no-top-score-note"
              className="text-xs text-zinc-400"
            >
              {(() => {
                const raw = resolvedTopScore.reason ?? 'No variant changed predicted CTA attention';
                return raw.endsWith('.') ? raw : `${raw}.`;
              })()}
            </p>
          )}

          {/* Before/After Slider + Right Stats Panel */}
          {agent.scores.length > 0 && activeCompareVariant?.shot && activeScore ? (
            <div className="grid min-w-0 gap-6 lg:grid-cols-12">
              <div className="min-w-0 max-w-full space-y-3 lg:col-span-8">
                {/* Variant switcher tabs (unblinded cleanly: Option B = V1 · Top score) */}
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-xs text-zinc-400">Inspecting variant:</span>
                  {agent.scores.map((sc) => {
                    const st = ctaStatsOf(agent, sc.variantId);
                    const deltaPp = st ? st.ctaDeltaPp : (sc.deltas.M1 ?? 0);
                    const isNoChange = st ? st.noChange : deltaPp === 0;
                    const isTop = sc.variantId === topScoreId;
                    const isUserFirst = sc.variantId === userPick;
                    return (
                      <button
                        key={sc.variantId}
                        type="button"
                        onClick={() => setCompareId(sc.variantId)}
                        className={`inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition-colors ${
                          compareId === sc.variantId
                            ? 'border-amber-500 bg-amber-500/15 text-zinc-100'
                            : 'border-zinc-800 bg-[#131316] text-zinc-300 hover:border-zinc-600'
                        }`}
                      >
                        <span className="font-semibold">{labelFor(sc.variantId, true)}</span>
                        <span className="text-zinc-600">·</span>
                        <span
                          className={`font-mono ${
                            isNoChange
                              ? 'font-sans text-zinc-400'
                              : deltaPp > 0
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                          }`}
                        >
                          {st ? formatVariantPillDelta(st) : `CTA ${formatDeltaPp(deltaPp)}`}
                        </span>
                        {isTop && (
                          <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-zinc-200">
                            Top score
                          </span>
                        )}
                        {isUserFirst && (
                          <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-zinc-300">
                            Your #1
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                <BeforeAfterSlider
                  originalShot={originalShot}
                  variantShot={activeCompareVariant.shot}
                  variantLabel={labelFor(activeCompareVariant.id, true)}
                  ctaBbox={elById.get(ctaElId)?.bbox}
                  baselinePerception={baselinePerception}
                  variantPerception={variantPerceptions[activeCompareVariant.id]}
                />
              </div>

              {/* Right Stats Panel */}
              <aside className="flex min-w-0 max-w-full flex-col justify-between rounded-xl border border-zinc-800 bg-[#131316] p-4 sm:p-5 lg:col-span-4">
                <div className="min-w-0">
                  {(() => {
                    const activeSt = ctaStatsOf(agent, activeScore.variantId);
                    return (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-3">
                          <div className="min-w-0">
                            <h2 className="text-xs font-medium text-zinc-200">
                              Predicted shift · {labelFor(activeCompareVariant.id, true)}
                            </h2>
                            <p className="mt-0.5 text-xs text-zinc-500">
                              Original → {labelFor(activeCompareVariant.id, true)} (1 s desktop)
                            </p>
                          </div>
                          {activeSt && (
                            <span
                              className={`shrink-0 rounded-md px-2 py-1 text-xs font-semibold ${
                                activeSt.noChange
                                  ? 'bg-[#1a1a1f] font-normal text-zinc-400'
                                  : activeSt.ctaDeltaPp > 0
                                    ? 'bg-emerald-500/15 font-mono text-emerald-300'
                                    : 'bg-rose-500/15 font-mono text-rose-300'
                              }`}
                            >
                              {activeSt.noChange ? 'no change' : formatDeltaPp(activeSt.ctaDeltaPp)}
                            </span>
                          )}
                        </div>

                        <div className="mt-3 space-y-2">
                          {activeScore.metrics.map((nextM) => {
                            const baseM = baselinePerception.metrics.find((b) => b.id === nextM.id);
                            const isM1 = nextM.id === METRIC.cta_share;
                            const isShareMetric =
                              isM1 ||
                              nextM.id === METRIC.headline_share ||
                              nextM.id === METRIC.leak_share;
                            const delta = isM1 && activeSt
                              ? activeSt.ctaDeltaPp
                              : (activeScore.deltas[nextM.id] ?? 0);
                            const lowerIsBetter =
                              nextM.id === METRIC.leak_share ||
                              nextM.id === METRIC.cta_rank ||
                              nextM.id === METRIC.clutter;
                            const goodDelta = delta !== 0 && (lowerIsBetter ? delta < 0 : delta > 0);
                            const badDelta = delta !== 0 && (lowerIsBetter ? delta > 0 : delta < 0);

                            // M1 renders full VariantCtaStats (absolute first, fair share, relative % in parens; or "no change")
                            if (isM1 && activeSt) {
                              return (
                                <div
                                  key={nextM.id}
                                  data-testid="m1-cta-delta-row"
                                  className="rounded-lg bg-[#1a1a1f] px-3 py-2.5 text-xs"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="flex items-center gap-1.5 text-zinc-300">
                                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs font-medium text-zinc-300">
                                        {nextM.id}
                                      </span>
                                      <span className="truncate">{nextM.label.split('(')[0].trim()}</span>
                                    </span>
                                    <span
                                      className={`shrink-0 text-xs font-medium ${
                                        activeSt.noChange
                                          ? 'text-zinc-500'
                                          : activeSt.ctaDeltaPp > 0
                                            ? 'font-mono text-emerald-400'
                                            : 'font-mono text-rose-400'
                                      }`}
                                    >
                                      {activeSt.noChange ? 'no change' : formatDeltaPp(activeSt.ctaDeltaPp)}
                                    </span>
                                  </div>
                                  <div className="mt-1.5 font-mono text-xs leading-relaxed text-zinc-200">
                                    {activeSt.noChange ? (
                                      <span className="font-sans text-zinc-400">no change</span>
                                    ) : (
                                      <>
                                        <span>
                                          {formatSharePct(activeSt.ctaShareBefore)} →{' '}
                                          <strong>{formatSharePct(activeSt.ctaShareAfter)}</strong> (
                                          {formatDeltaPp(activeSt.ctaDeltaPp)})
                                        </span>
                                        <span className="mt-0.5 block text-zinc-400">
                                          {formatFairShare(activeSt.fairShareBefore)} →{' '}
                                          {formatFairShare(activeSt.fairShareAfter)} fair share (
                                          {formatRelPct(activeSt)})
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              );
                            }

                            const deltaLabel = isShareMetric
                              ? formatDeltaPp(delta)
                              : delta === 0
                                ? 'no change'
                                : `${delta > 0 ? '+' : ''}${delta}`;

                            return (
                              <div
                                key={nextM.id}
                                className="rounded-lg bg-[#1a1a1f] px-3 py-2 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="flex items-center gap-1.5 text-zinc-300">
                                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs font-medium text-zinc-300">
                                      {nextM.id}
                                    </span>
                                    <span className="truncate">{nextM.label.split('(')[0].trim()}</span>
                                  </span>
                                  {nextM.pass !== undefined && (
                                    <span
                                      className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                                        nextM.pass
                                          ? 'bg-emerald-500/15 text-emerald-300'
                                          : 'bg-rose-500/15 text-rose-300'
                                      }`}
                                    >
                                      {nextM.pass ? 'Pass' : 'Fail'}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-1 flex items-baseline justify-between font-mono">
                                  <span className="text-xs text-zinc-400">
                                    {baseM ? formatMetricVal(baseM.value, baseM.unit, baseM.id) : '—'}
                                    <span className="mx-1.5 text-zinc-600">→</span>
                                    <strong className="text-zinc-100">
                                      {formatMetricVal(nextM.value, nextM.unit, nextM.id)}
                                    </strong>
                                  </span>
                                  <span
                                    className={`text-xs font-medium ${
                                      goodDelta
                                        ? 'text-emerald-400'
                                        : badDelta
                                          ? 'text-rose-400'
                                          : 'font-sans text-zinc-500'
                                    }`}
                                  >
                                    {deltaLabel}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    );
                  })()}
                </div>

                <p className="mt-4 border-t border-zinc-800/80 pt-3 text-xs text-zinc-500">
                  Predicted visual attention only — validate any kept change on live traffic in Step 7.
                </p>
              </aside>
            </div>
          ) : (
            <div className="rounded-xl border border-zinc-800 bg-[#131316] p-5 text-xs text-zinc-300">
              {agent.outcome === 'healthy'
                ? 'No changes were recommended because the CTA already meets the attention and contrast thresholds. Your decision to keep the original page is sealed and ready to export.'
                : 'No live-rendered attention scores are available for this run (upload mode or copy-only variants). Your ranking and Keep/Kill decisions are sealed and ready to export.'}
            </div>
          )}
        </section>
      )}

      {/* ═══════════════ COLLAPSED SUMMARY ROW AFTER REVEAL ═══════════════ */}
      {isRevealed && (
        <div className="mb-4 rounded-xl border border-zinc-800 bg-[#131316] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-zinc-300">
              <IconLock size={12} className="shrink-0 text-zinc-400" />
              <span>
                Your ranking: <strong className="font-medium text-zinc-100">{lockedRankingLabel}</strong>
              </span>
              <span className="text-zinc-600">·</span>
              <span>
                kept <span className="font-mono text-zinc-100">{keptDecisionCount}</span>, killed{' '}
                <span className="font-mono text-zinc-100">{killedDecisionCount}</span>
              </span>
            </div>
            <button
              type="button"
              data-testid="toggle-locked-details-btn"
              aria-expanded={showLockedDetails}
              onClick={() => setShowLockedDetails((v) => !v)}
              className="rounded-md bg-[#1a1a1f] px-2.5 py-1 text-xs font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
            >
              Details {showLockedDetails ? '▴' : '▾'}
            </button>
          </div>
        </div>
      )}

      {/* ═══════════════ BLIND RANKING CARDS (collapsed after reveal unless Details expanded) ═══════════════ */}
      {(!isRevealed || showLockedDetails) && (
      <>
      {hasVariants && (
      <section className="mb-8" aria-labelledby="rank-heading">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="rank-heading" className="text-sm font-semibold text-zinc-100">
              1. Rank by &ldquo;fits our brand and message&rdquo;
            </h2>
            <p className="text-xs text-zinc-400">
              {isRevealed
                ? 'Locked ranking recorded in the Decision Record.'
                : hasScores
                  ? 'Drag cards (or use the arrow buttons) to put your #1 brand fit first. No scores are shown.'
                  : 'Drag cards (or use the arrow buttons) to put your #1 brand fit first.'}
            </p>
          </div>
          {!isRevealed && hasScores && (
            <span className="inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-2.5 py-1 text-xs text-zinc-400">
              <IconLock size={11} />
              Double-blind mode active
            </span>
          )}
        </div>

        <div
          className={`grid min-w-0 grid-cols-1 gap-4 ${
            ranking.length <= 2
              ? 'md:grid-cols-2'
              : ranking.length === 3
                ? 'md:grid-cols-3'
                : 'md:grid-cols-2 xl:grid-cols-4'
          }`}
        >
          {ranking.map((itemId, rankIdx) => {
            const isOriginal = itemId === 'original';
            const variant = reviewableVariants.find((v) => v.id === itemId);
            const shot = isOriginal ? originalShot : variant?.shot;
            const sc = isRevealed ? agent.scores.find((s) => s.variantId === itemId) : undefined;
            const displayName = labelFor(itemId, isRevealed);
            const isTopAfterReveal = isRevealed && itemId === topScoreId;

            return (
              <div
                key={itemId}
                draggable={!isRevealed}
                onDragStart={() => !isRevealed && setDragId(itemId)}
                onDragOver={(e) => !isRevealed && e.preventDefault()}
                onDrop={() => handleDrop(itemId)}
                onDragEnd={() => setDragId(null)}
                data-testid={`rank-card-${itemId}`}
                className={`flex min-w-0 max-w-full flex-col overflow-hidden rounded-xl border transition-all ${
                  dragId === itemId
                    ? 'border-amber-400 opacity-60'
                    : rankIdx === 0
                      ? 'border-amber-500/60 bg-[#15151a]'
                      : 'border-zinc-800 bg-[#131316]'
                } ${!isRevealed ? 'cursor-grab active:cursor-grabbing' : ''}`}
              >
                {/* Rank header */}
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 px-3.5 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    {!isRevealed && <IconGrip size={14} className="shrink-0 text-zinc-500" />}
                    <span
                      className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-xs font-semibold ${
                        rankIdx === 0
                          ? 'bg-amber-500 text-zinc-950'
                          : 'bg-zinc-800 text-zinc-200'
                      }`}
                    >
                      #{rankIdx + 1}
                    </span>
                    <span className="truncate text-xs font-semibold text-zinc-100">
                      {displayName}
                    </span>
                    {isTopAfterReveal && (
                      <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                        Top score
                      </span>
                    )}
                  </div>

                  {!isRevealed ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={rankIdx === 0}
                        onClick={() => moveRank(itemId, -1)}
                        aria-label={`Move ${displayName} higher in rank`}
                        className="rounded-md bg-zinc-900 p-1 text-zinc-300 hover:bg-zinc-800 disabled:opacity-30"
                      >
                        <IconArrowUp size={12} />
                      </button>
                      <button
                        type="button"
                        disabled={rankIdx === ranking.length - 1}
                        onClick={() => moveRank(itemId, 1)}
                        aria-label={`Move ${displayName} lower in rank`}
                        className="rounded-md bg-zinc-900 p-1 text-zinc-300 hover:bg-zinc-800 disabled:opacity-30"
                      >
                        <IconArrowDown size={12} />
                      </button>
                    </div>
                  ) : sc ? (
                    (() => {
                      const st = ctaStatsOf(agent, sc.variantId);
                      const dPp = st ? st.ctaDeltaPp : (sc.deltas.M1 ?? 0);
                      const noCh = st ? st.noChange : dPp === 0;
                      return (
                        <span
                          className={`shrink-0 text-xs font-semibold ${
                            noCh
                              ? 'font-normal text-zinc-400'
                              : dPp > 0
                                ? 'font-mono text-emerald-400'
                                : 'font-mono text-rose-400'
                          }`}
                        >
                          {st ? formatVariantPillDelta(st) : `CTA ${formatDeltaPp(dPp)}`}
                        </span>
                      );
                    })()
                  ) : (
                    <span className="shrink-0 text-xs text-zinc-500">
                      {isOriginal ? 'Baseline' : 'Unscored'}
                    </span>
                  )}
                </div>

                {/* Screenshot or CSS body */}
                {shot ? (
                  <button
                    type="button"
                    onClick={() =>
                      setZoomImg({
                        label: isOriginal ? 'Original page' : displayName,
                        src: shot.dataUrl,
                      })
                    }
                    className="group relative aspect-[16/10] w-full overflow-hidden border-b border-zinc-800/80 bg-zinc-950"
                  >
                    <img
                      src={shot.dataUrl}
                      alt={isOriginal ? 'Original screenshot' : `${displayName} screenshot`}
                      className="h-full w-full object-cover object-top"
                    />
                    <span className="absolute right-2 bottom-2 rounded-md bg-zinc-950/85 px-2 py-0.5 text-xs text-zinc-300 opacity-0 transition-opacity group-hover:opacity-100">
                      Zoom
                    </span>
                  </button>
                ) : (
                  <div className="min-w-0 border-b border-zinc-800/80 bg-zinc-950 p-3">
                    <pre className="eyeline-scroll max-h-28 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-zinc-300">
                      {variant?.css || 'Copy change only'}
                    </pre>
                  </div>
                )}

                <div className="min-w-0 p-3 text-xs text-zinc-400">
                  {isOriginal ? (
                    <span>Current page without modifications.</span>
                  ) : (
                    <>
                      <ul className="space-y-1">
                        {summarizeOpLabels((variant?.ops ?? []).map((o) => o.opId)).map((label, i) => (
                          <li key={i} className="truncate text-zinc-300">
                            • {label}
                          </li>
                        ))}
                      </ul>
                      {variant && variant.ops.length > 0 && (
                        <p className="mt-2 break-words border-t border-zinc-800/60 pt-2 text-[11px] leading-snug text-zinc-400">
                          <span className="font-medium text-zinc-300">Known trade-off:</span>{' '}
                          {OP_TRADEOFFS[variant.ops[0].opId]}
                        </p>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
      )}

      {/* ═══════════════ PER-CHANGE KEEP / KILL + INLINE RUBBER-STAMP GUARD ═══════════════ */}
      <section
        aria-labelledby="decisions-heading"
        className="min-w-0 max-w-full overflow-hidden rounded-xl border border-zinc-800 bg-[#131316] p-4 sm:p-5"
      >
        <div className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-3">
          <div className="min-w-0">
            <h2 id="decisions-heading" className="text-sm font-semibold text-zinc-100">
              {hasVariants ? '2. Keep or kill each proposed change' : 'Confirm your decision'}
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              {hasVariants
                ? 'A short reason in your own words (4+ words) is required for every change you keep — prevents rubber-stamping AI suggestions.'
                : 'No patch changes were proposed. Seal this decision to record your baseline metrics and A/B plan.'}
            </p>
          </div>
          {!isRevealed && (
            <div className="shrink-0 text-xs text-zinc-400">
              <span className="font-mono">{allOpEntries.length - undecidedCount}/{allOpEntries.length}</span> decided
            </div>
          )}
        </div>

        {shuffledVariants.length === 0 ? (
          <p className="text-xs text-zinc-400">
            {agent.outcome === 'healthy'
              ? 'No changes were recommended for this page. Lock your review below to export the Decision Record.'
              : 'All variants were rejected by safety guardrails. Click below to lock your review and continue to Export.'}
          </p>
        ) : (
          <div className="space-y-4">
            {shuffledVariants.map((v) => {
              const hyp = hypById.get(agent.variantHypothesis[v.id] ?? '');
              const isCopy = hyp?.kind === 'copy';
              const displayName = labelFor(v.id, isRevealed);
              return (
                <div key={v.id} className="min-w-0 overflow-hidden rounded-lg bg-[#18181d] p-3.5 sm:p-4">
                  <div className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="text-xs font-semibold text-zinc-200">
                        {displayName}
                      </span>
                      {isCopy && (
                        <span className="rounded bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-300">
                          Copy
                        </span>
                      )}
                    </div>
                    {hyp && (
                      <span className="min-w-0 max-w-full break-words text-xs text-zinc-500 sm:max-w-xl sm:truncate">
                        {hyp.claim}
                      </span>
                    )}
                  </div>

                  <div className="space-y-3">
                    {v.ops.map((op, idx) => {
                      const key = opKey(v.id, op.opId, idx);
                      const hasDupOpId = v.ops.filter((o) => o.opId === op.opId).length > 1;
                      const testSuffix = hasDupOpId ? `${v.id}-${op.opId}-${idx}` : `${v.id}-${op.opId}`;
                      const d = drafts[key] ?? { choice: null, reason: '' };
                      const target = elById.get(op.targetElId);
                      const targetDetail = formatBlockDetail(target);
                      const qual = reasonQuality(d.reason);
                      const norm = normalizeReason(d.reason);
                      const isDuplicateReason =
                        d.choice === 'keep' && qual.ok && Boolean(norm) && (reasonCounts.get(norm) ?? 0) > 1;
                      const showGuardError = d.choice === 'keep' && (!qual.ok || isDuplicateReason);
                      const guardErrorText = !qual.ok
                        ? `${qual.hint ?? 'Say why in your own words'} (4+ words)`
                        : 'Use a different reason for each change';

                      return (
                        <div
                          key={key}
                          data-testid={`op-row-${testSuffix}`}
                          className="min-w-0 rounded-lg bg-[#131316] p-3.5"
                        >
                          <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-zinc-100">
                                {OP_LABELS[op.opId]}
                              </div>
                              <div className="mt-0.5 break-words text-xs text-zinc-400">
                                Target:{' '}
                                <span className="text-zinc-300">
                                  {target ? formatRole(target.role) : op.targetElId}
                                </span>
                                {targetDetail ? ` — ${targetDetail}` : ''}
                                {op.targetElId === ctaElId ? ' (Primary CTA)' : ''}
                              </div>
                              <p className="mt-1 break-words text-[11px] text-zinc-400">
                                <span className="font-medium text-zinc-300">Known trade-off:</span>{' '}
                                {OP_TRADEOFFS[op.opId]}
                              </p>
                            </div>

                            {/* Keep / Kill toggle */}
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isRevealed}
                                data-testid={`keep-${testSuffix}`}
                                onClick={() => setOpChoice(key, 'keep')}
                                aria-pressed={d.choice === 'keep'}
                                className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-default ${
                                  d.choice === 'keep'
                                    ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                                    : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-emerald-500/50 hover:text-emerald-200'
                                }`}
                              >
                                <IconCheck size={13} />
                                <span>Keep</span>
                              </button>
                              <button
                                type="button"
                                disabled={isRevealed}
                                data-testid={`kill-${testSuffix}`}
                                onClick={() => setOpChoice(key, 'kill')}
                                aria-pressed={d.choice === 'kill'}
                                className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-default ${
                                  d.choice === 'kill'
                                    ? 'border-rose-500 bg-rose-500/20 text-rose-300'
                                    : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-rose-500/50 hover:text-rose-200'
                                }`}
                              >
                                <IconX size={13} />
                                <span>Kill</span>
                              </button>
                            </div>
                          </div>

                          {/* Reason input (no RigorBadge chip box; inline text only when invalid) */}
                          <div className="mt-3">
                            <label htmlFor={`reason-${key}`} className="sr-only">
                              Reason for {OP_LABELS[op.opId]}
                            </label>
                            <input
                              id={`reason-${key}`}
                              data-testid={`reason-${testSuffix}`}
                              type="text"
                              disabled={isRevealed}
                              value={d.reason}
                              onChange={(e) => setOpReason(key, e.target.value)}
                              placeholder={
                                d.choice === 'keep'
                                  ? 'Required: explain why this fits your brand and visitor goal (4+ words)'
                                  : d.choice === 'kill'
                                    ? 'Optional: explain why you are skipping this change'
                                    : 'Choose Keep or Kill above, then add your reason'
                              }
                              className={`w-full rounded-lg border bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none disabled:opacity-75 ${
                                showGuardError
                                  ? 'border-rose-500/60 focus:border-rose-400'
                                  : 'border-zinc-800 focus:border-amber-500'
                              }`}
                            />
                            {showGuardError && (
                              <p className="mt-1.5 text-xs text-rose-400">
                                {guardErrorText}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Non-blocking coherence note if #1-ranked variant has zero kept changes */}
        {showCoherenceNote && topRankedId && (
          <div
            data-testid="coherence-note"
            className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#1a1a1f] px-4 py-3 text-xs text-zinc-200"
          >
            <div className="flex items-center gap-2">
              <IconAlert size={14} className="shrink-0 text-zinc-400" />
              <span>
                You ranked <strong className="font-semibold text-zinc-100">{labelFor(topRankedId, false)}</strong> first but killed all its changes. Intended?
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="coherence-keep-ranking-btn"
                onClick={() => setDismissedCoherenceKey(coherenceKey)}
                className="rounded-md bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-700"
              >
                Yes, keep ranking
              </button>
              <button
                type="button"
                data-testid="coherence-rerank-btn"
                onClick={() => {
                  document.getElementById('rank-heading')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-500 hover:text-zinc-100"
              >
                Re-rank
              </button>
            </div>
          </div>
        )}

        {/* Reveal Scores Primary CTA */}
        {!isRevealed && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-zinc-800/80 pt-4">
            <div className="text-xs text-zinc-400">
              {undecidedCount > 0 ? (
                <span>
                  Choose <strong className="text-zinc-200">Keep</strong> or{' '}
                  <strong className="text-zinc-200">Kill</strong> on {undecidedCount} remaining change
                  {undecidedCount === 1 ? '' : 's'} to unlock scores.
                </span>
              ) : invalidKeepCount > 0 ? (
                <span className="text-zinc-300">
                  {duplicateKeepCount === invalidKeepCount
                    ? 'Use a different reason for each kept change.'
                    : `Add a distinct reason (4+ words, no "ok/looks good") for ${invalidKeepCount} kept change${invalidKeepCount === 1 ? '' : 's'}.`}
                </span>
              ) : (
                <span className="text-emerald-400">
                  {!hasVariants
                    ? 'Ready to seal your decision and continue to Export.'
                    : hasScores
                      ? 'All changes reviewed. Ready to lock your blind judgments and reveal model scores.'
                      : 'All changes reviewed. Ready to seal your decisions and continue to Export.'}
                </span>
              )}
            </div>

            <button
              type="button"
              data-testid="reveal-scores-btn"
              disabled={!canReveal}
              onClick={handleRevealClick}
              className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <IconUnlock size={15} />
              <span>{agent.scores.length > 0 ? 'Reveal scores' : 'Lock review & continue'}</span>
            </button>
          </div>
        )}
      </section>
      </>
      )}

      {/* Screenshot zoom modal */}
      {zoomImg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={zoomImg.label}
          onClick={() => setZoomImg(null)}
        >
          <div
            className="max-h-[92vh] w-full max-w-5xl overflow-hidden rounded-xl border border-zinc-700 bg-[#131316]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
              <span className="text-xs font-semibold text-zinc-200">{zoomImg.label}</span>
              <button
                type="button"
                onClick={() => setZoomImg(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                aria-label="Close zoom preview"
              >
                <IconX size={16} />
              </button>
            </div>
            <div className="p-3">
              <img
                src={zoomImg.src}
                alt={zoomImg.label}
                className="max-h-[78vh] w-full rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
