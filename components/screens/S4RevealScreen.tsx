'use client';
import { useEffect, useMemo, useState } from 'react';
import {
  METRIC,
  type BetResult,
  type CaptureOut,
  type Click,
  type DurationS,
  type El,
  type Perception,
  type PercentileTable,
  type Viewport,
} from '@/lib/contracts';
import { fairShareOf, formatSharePct } from '@/lib/engine/ctaStats';
import {
  computeCognitiveFunnel,
  computeSaliencyCertainty,
  lookupStartupPercentile,
} from '@/lib/engine/insights';
import { formatBlockDetail, formatFairShare } from '../format';
import { HeatmapCanvas, InfernoLegend, formatRole } from '../HeatmapCanvas';
import type { PerceptionCache } from '../types';
import {
  IconArrowRight,
  IconCheck,
  IconCpu,
  IconFlask,
  IconMonitor,
  IconSmartphone,
  IconSpinner,
  IconX,
} from '../Icons';

type ViewMode = 'heatmap' | 'scanpath' | 'original' | 'elements';

export type S4RevealScreenProps = {
  capture: CaptureOut;
  ctaElId: string;
  perceptions: PerceptionCache;
  betClicks: Click[];
  betResult: BetResult;
  loadingKey: string | null;
  onRequestPerception: (viewport: Viewport, durationS: DurationS) => void;
  onOpenModelCard: () => void;
  onRunAgent: () => void;
  agentAlreadyRan: boolean;
};

function fairShareFraming(fs: number): string {
  if (fs >= 1.0) return 'Earns ≥ 1.00× its size-expected fair share of attention.';
  if (fs >= 0.75) return 'Slightly below 1.00× size-expected fair share.';
  return 'Below 1.00× fair share — smaller share than its screen area alone would earn.';
}

const FUNNEL_BADGE = {
  healthy: { label: 'Healthy handover', cls: 'bg-emerald-500/15 text-emerald-300' },
  hero_hijack: { label: 'Hero hijack', cls: 'bg-amber-500/15 text-amber-200' },
  cta_starved: { label: 'CTA starved', cls: 'bg-rose-500/15 text-rose-300' },
} as const;

const CERTAINTY_BADGE = {
  high: { label: 'High focus', cls: 'bg-emerald-500/15 text-emerald-300' },
  moderate: { label: 'Moderate focus', cls: 'bg-amber-500/15 text-amber-200' },
  low: { label: 'Scattered gaze', cls: 'bg-zinc-800 text-zinc-300' },
} as const;

export function S4RevealScreen({
  capture,
  ctaElId,
  perceptions,
  betClicks,
  betResult,
  loadingKey,
  onRequestPerception,
  onOpenModelCard,
  onRunAgent,
  agentAlreadyRan,
}: S4RevealScreenProps) {
  const [viewport, setViewport] = useState<Viewport>('desktop');
  const [durationS, setDurationS] = useState<DurationS>(1);
  const [viewMode, setViewMode] = useState<ViewMode>('heatmap');
  const [opacity, setOpacity] = useState(0.72);
  const [showBetMarkers, setShowBetMarkers] = useState(true);
  const [highlightedElId, setHighlightedElId] = useState<string | null>(null);
  const [showAllElements, setShowAllElements] = useState(false);
  const [percentileTable, setPercentileTable] = useState<PercentileTable | null>(null);

  // Optionally load real measured benchmark table if /data/percentiles.json exists (ZERO placeholder data).
  useEffect(() => {
    let cancelled = false;
    fetch('/data/percentiles.json')
      .then((res) => (res.ok ? res.json() : null))
      .then((raw) => {
        if (cancelled || !raw || typeof raw !== 'object') return;
        const arr = Array.isArray(raw.sortedFairShares)
          ? raw.sortedFairShares
          : Array.isArray(raw.fairShares)
            ? raw.fairShares
            : [];
        if (arr.length > 0) {
          setPercentileTable({
            fairShares: arr,
            cohort: 'live startup landing pages',
            source: typeof raw.method === 'string' ? raw.method : undefined,
          });
        }
      })
      .catch(() => {
        /* Absent or offline: hide badge cleanly */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const mobileShot = capture.shots.find((s) => s.viewport === 'mobile');
  const desktopShot = capture.shots.find((s) => s.viewport === 'desktop') ?? capture.shots[0];
  const activeShot = viewport === 'mobile' && mobileShot ? mobileShot : desktopShot;
  const activeElements: El[] =
    viewport === 'mobile' && mobileShot ? capture.elements.mobile : capture.elements.desktop;
  const p1s: Perception | undefined = perceptions[viewport]?.[1];
  const p3s: Perception | undefined = perceptions[viewport]?.[3];
  const activePerception: Perception | undefined = perceptions[viewport]?.[durationS];
  const isComputing = loadingKey === `${viewport}-${durationS}`;
  const isComputing3s = loadingKey === `${viewport}-3`;

  function handleViewportChange(vp: Viewport) {
    if (vp === 'mobile' && !mobileShot) return;
    setViewport(vp);
    if (!perceptions[vp]?.[durationS]) {
      onRequestPerception(vp, durationS);
    }
  }

  function handleDurationChange(d: DurationS) {
    setDurationS(d);
    if (!perceptions[viewport]?.[d]) {
      onRequestPerception(viewport, d);
    }
  }

  const hitsCount = betResult.hits.filter(Boolean).length;
  const elById = new Map(activeElements.map((e) => [e.id, e]));
  const sortedShares = [...(activePerception?.elShares ?? [])].sort((a, b) => b.share - a.share);
  const visibleShares =
    showAllElements || sortedShares.length <= 10
      ? sortedShares
      : (() => {
          const top = sortedShares.slice(0, 8);
          if (!top.some((r) => r.id === ctaElId)) {
            const ctaRow = sortedShares.find((r) => r.id === ctaElId);
            if (ctaRow) top.push(ctaRow);
          }
          return top;
        })();
  const maxShare = Math.max(0.01, sortedShares[0]?.share ?? 0.01);
  const ctaShareRow = activePerception?.elShares.find((s) => s.id === ctaElId);
  const ctaFairShare = activePerception
    ? fairShareOf(ctaShareRow, activeShot.width, activeShot.height)
    : null;

  // Desktop 1s fair share for startup benchmark comparison (benchmark table is 1440x900 1s)
  const desktop1sCtaRow = perceptions.desktop?.[1]?.elShares.find((s) => s.id === ctaElId);
  const desktop1sFairShare =
    perceptions.desktop?.[1] && desktopShot
      ? fairShareOf(desktop1sCtaRow, desktopShot.width, desktopShot.height)
      : null;

  const cognitiveFunnel = useMemo(() => {
    if (!p1s) return null;
    const row1s = p1s.elShares.find((s) => s.id === ctaElId);
    const row3s = p3s?.elShares.find((s) => s.id === ctaElId);
    const ctaFairShare1s = activeShot ? fairShareOf(row1s, activeShot.width, activeShot.height) : undefined;
    const ctaFairShare3s = p3s && activeShot ? fairShareOf(row3s, activeShot.width, activeShot.height) : undefined;
    return computeCognitiveFunnel(p1s, p3s, ctaElId, activeElements, { ctaFairShare1s, ctaFairShare3s });
  }, [p1s, p3s, ctaElId, activeElements, activeShot]);

  const saliencyCertainty = useMemo(
    () => (activePerception ? computeSaliencyCertainty(activePerception.map) : null),
    [activePerception],
  );

  const startupPercentile = useMemo(
    () =>
      desktop1sFairShare !== null && viewport === 'desktop' && durationS === 1
        ? lookupStartupPercentile(desktop1sFairShare, percentileTable)
        : null,
    [desktop1sFairShare, viewport, durationS, percentileTable],
  );

  return (
    <div className="mx-auto w-full max-w-[1440px] min-w-0 overflow-x-hidden px-4 py-6 lg:px-6">
      {/* Top Bar: layer tabs + duration toggle + viewport + opacity */}
      <div className="mb-5 flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#131316] px-3 py-2.5 sm:px-4">
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {/* Layer Tabs */}
          <div
            role="tablist"
            aria-label="Visualization layer"
            className="flex max-w-full flex-wrap rounded-lg bg-[#1a1a1f] p-0.5 text-xs"
          >
            {(
              [
                { id: 'heatmap', label: 'Heat map' },
                { id: 'scanpath', label: 'Scanpath' },
                { id: 'elements', label: 'Elements' },
                { id: 'original', label: 'Original' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={viewMode === tab.id}
                onClick={() => setViewMode(tab.id)}
                className={`rounded-md px-2 py-1.5 font-medium transition-colors sm:px-2.5 ${
                  viewMode === tab.id
                    ? 'bg-zinc-800 text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Viewing duration toggle: 1s vs 3s */}
          <div
            role="group"
            aria-label="Viewing duration"
            className="flex max-w-full flex-wrap rounded-lg bg-[#1a1a1f] p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => handleDurationChange(1)}
              className={`rounded-md px-2 py-1.5 font-medium transition-colors sm:px-2.5 ${
                durationS === 1
                  ? 'bg-amber-500/20 text-amber-200'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              First glance (1 s)
            </button>
            <button
              type="button"
              onClick={() => handleDurationChange(3)}
              className={`rounded-md px-2 py-1.5 font-medium transition-colors sm:px-2.5 ${
                durationS === 3
                  ? 'bg-amber-500/20 text-amber-200'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Quick scan (3 s)
            </button>
          </div>

          {/* Viewport toggle */}
          <div
            role="group"
            aria-label="Viewport"
            className="flex max-w-full flex-wrap rounded-lg bg-[#1a1a1f] p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => handleViewportChange('desktop')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1.5 font-medium transition-colors sm:px-2.5 ${
                viewport === 'desktop'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <IconMonitor size={13} />
              <span>Desktop</span>
            </button>
            <button
              type="button"
              disabled={!mobileShot}
              onClick={() => handleViewportChange('mobile')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1.5 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:px-2.5 ${
                viewport === 'mobile'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <IconSmartphone size={13} />
              <span>Mobile</span>
            </button>
          </div>
        </div>

        {/* Opacity slider + bet markers toggle */}
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3 text-xs sm:gap-4">
          {viewMode === 'heatmap' && (
            <label className="flex items-center gap-2 text-zinc-400">
              <span>Opacity</span>
              <input
                type="range"
                min={0.15}
                max={1}
                step={0.05}
                value={opacity}
                onChange={(e) => setOpacity(parseFloat(e.target.value))}
                className="eyeline-range w-20 sm:w-24"
                aria-label="Heatmap overlay opacity"
              />
              <span className="w-8 font-mono text-xs text-zinc-300">
                {Math.round(opacity * 100)}%
              </span>
            </label>
          )}

          {viewport === 'desktop' && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-zinc-300">
              <input
                type="checkbox"
                checked={showBetMarkers}
                onChange={(e) => setShowBetMarkers(e.target.checked)}
                className="h-3.5 w-3.5 accent-sky-400"
              />
              <span>My bet</span>
            </label>
          )}
        </div>
      </div>

      {/* Main grid: Canvas + Intuition + Funnel (8 cols) | Stats & element list (4 cols) */}
      <div className="grid min-w-0 gap-6 lg:grid-cols-12">
        {/* Left/Center Canvas Column */}
        <div className="min-w-0 max-w-full space-y-4 lg:col-span-8">
          <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-zinc-800 bg-[#131316] p-3">
            <div className={`relative mx-auto min-w-0 max-w-full ${viewport === 'mobile' ? 'max-w-[390px]' : 'w-full'}`}>
              <HeatmapCanvas
                key={`${viewport}-${durationS}`}
                shot={activeShot}
                perception={activePerception}
                elements={activeElements}
                ctaElId={ctaElId}
                showHeatmap={viewMode === 'heatmap'}
                heatmapOpacity={opacity}
                showScanpath={viewMode === 'heatmap' || viewMode === 'scanpath'}
                animateScanpath={viewport === 'desktop' && durationS === 1}
                showElements={viewMode === 'elements'}
                highlightedElId={highlightedElId}
                betClicks={viewport === 'desktop' ? betClicks : []}
                betResult={viewport === 'desktop' ? betResult : null}
                showBetMarkers={viewport === 'desktop' && showBetMarkers && viewMode !== 'original'}
                imgAlt={`${viewport} landing page with predicted ${durationS}s attention overlay`}
              />

              {isComputing && (
                <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-zinc-950/75 p-3">
                  <div className="flex items-center gap-2.5 rounded-lg bg-zinc-900 px-3.5 py-2.5 text-xs text-zinc-200">
                    <IconSpinner size={15} className="shrink-0 text-zinc-200" />
                    <span>Computing {durationS} s {viewport} attention map in your browser…</span>
                  </div>
                </div>
              )}
            </div>

            {/* Canvas Legend */}
            <div className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-2.5 px-1 text-xs text-zinc-400">
              <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-amber-500 font-mono text-[9px] font-bold text-zinc-950">
                    1
                  </span>
                  <span>Model approximate first-look order</span>
                </span>
                {viewport === 'desktop' && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-3 w-3 shrink-0 rotate-45 border border-sky-200 bg-sky-500" />
                    <span>Your blind bet (1–3)</span>
                  </span>
                )}
              </div>
              <InfernoLegend className="shrink-0" />
            </div>
          </div>

          {/* 1s → 3s Cognitive Reading Funnel card */}
          {cognitiveFunnel && (
            <div
              data-testid="cognitive-funnel-card"
              className="min-w-0 max-w-full rounded-xl border border-zinc-800 bg-[#131316] p-4 sm:p-5"
            >
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-zinc-100">
                    1 s → 3 s Cognitive reading funnel
                  </h2>
                  <span
                    className={`rounded-md px-2 py-0.5 text-xs font-medium ${FUNNEL_BADGE[cognitiveFunnel.verdict].cls}`}
                  >
                    {FUNNEL_BADGE[cognitiveFunnel.verdict].label}
                  </span>
                </div>
                {!cognitiveFunnel.has3s && (
                  <button
                    type="button"
                    disabled={isComputing3s}
                    onClick={() => onRequestPerception(viewport, 3)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 disabled:opacity-50"
                  >
                    {isComputing3s && <IconSpinner size={12} />}
                    <span>{isComputing3s ? 'Computing 3 s…' : 'Load 3 s handover'}</span>
                  </button>
                )}
              </div>

              <p className="mt-2 break-words text-xs leading-relaxed text-zinc-300">
                {cognitiveFunnel.summary}
              </p>

              <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <div className="min-w-0 rounded-lg bg-[#1a1a1f] px-3 py-2">
                  <div className="text-[11px] text-zinc-400">Headline capture</div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-zinc-100">
                    {formatSharePct(cognitiveFunnel.headline1sPct)}
                    {cognitiveFunnel.headline3sPct !== undefined && (
                      <span className="text-zinc-400">
                        {' '}→ {formatSharePct(cognitiveFunnel.headline3sPct)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="min-w-0 rounded-lg bg-[#1a1a1f] px-3 py-2">
                  <div className="text-[11px] text-zinc-400">CTA handover</div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-zinc-100">
                    {formatSharePct(cognitiveFunnel.cta1sPct)}
                    {cognitiveFunnel.cta3sPct !== undefined && (
                      <span className="text-zinc-400">
                        {' '}→ {formatSharePct(cognitiveFunnel.cta3sPct)}
                      </span>
                    )}
                  </div>
                </div>
                {(cognitiveFunnel.hero1sPct ?? 0) > 0 && (
                  <div className="col-span-2 min-w-0 rounded-lg bg-[#1a1a1f] px-3 py-2 sm:col-span-1">
                    <div className="text-[11px] text-zinc-400">Hero media draw</div>
                    <div className="mt-0.5 font-mono text-xs font-semibold text-zinc-100">
                      {formatSharePct(cognitiveFunnel.hero1sPct ?? 0)}
                      {cognitiveFunnel.hero3sPct !== undefined && (
                        <span className="text-zinc-400">
                          {' '}→ {formatSharePct(cognitiveFunnel.hero3sPct)}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Left Card: Your intuition vs the model */}
          <div
            data-testid="intuition-vs-model-card"
            className="min-w-0 max-w-full rounded-xl border border-zinc-800 bg-[#131316] p-4 sm:p-5"
          >
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-zinc-100">
                  Your intuition vs the model
                </h2>
                <p className="mt-1.5 max-w-2xl break-words text-xs leading-relaxed text-zinc-300">
                  {hitsCount} of 3 guesses landed in the top-attention area (mean gap{' '}
                  <span className="font-mono">{betResult.gapPx}</span>&nbsp;px). The model is a prediction, not ground truth (
                  <button
                    type="button"
                    onClick={onOpenModelCard}
                    className="inline text-zinc-200 underline decoration-zinc-500 underline-offset-4 hover:text-zinc-100"
                  >
                    see model card
                  </button>
                  ). Use the gap as a reason to look again.
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-2.5 sm:gap-3">
                <div className="rounded-lg bg-[#1a1a1f] px-3 py-2 text-center sm:px-3.5">
                  <div className="text-xs text-zinc-400">Bet score</div>
                  <div className="mt-0.5 font-mono text-lg font-semibold text-zinc-100">
                    {hitsCount}/3
                    <span className="ml-1 font-sans text-xs font-normal text-zinc-400">hits</span>
                  </div>
                </div>
                <div className="rounded-lg bg-[#1a1a1f] px-3 py-2 text-center sm:px-3.5">
                  <div className="text-xs text-zinc-400">Mean gap</div>
                  <div className="mt-0.5 font-mono text-lg font-semibold text-zinc-100">
                    {betResult.gapPx}
                    <span className="ml-1 font-sans text-xs font-normal text-zinc-400">px</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-zinc-800/80 pt-3">
              {betResult.hits.map((hit, idx) => (
                <span
                  key={idx}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs ${
                    hit
                      ? 'bg-emerald-500/12 text-emerald-300'
                      : 'bg-[#1a1a1f] text-zinc-400'
                  }`}
                >
                  {hit ? <IconCheck size={12} /> : <IconX size={12} />}
                  <span>
                    Guess {idx + 1}: {hit ? 'Inside top-20% area' : 'Outside top-20%'}
                  </span>
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Right Panel: Metrics with neutral M1-M7 chips + Certainty + Percentile + Element List */}
        <aside className="flex min-w-0 max-w-full flex-col gap-4 lg:col-span-4">
          {/* Metrics Panel */}
          <div className="min-w-0 max-w-full rounded-xl border border-zinc-800 bg-[#131316] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-medium text-zinc-400">
                Predicted attention metrics ({durationS} s)
              </h2>
              <button
                type="button"
                onClick={onOpenModelCard}
                className="inline-flex items-center gap-1 text-xs text-zinc-300 underline decoration-zinc-600 underline-offset-4 hover:text-zinc-100"
              >
                <IconCpu size={12} />
                <span>Model card</span>
              </button>
            </div>

            {/* Saliency Certainty (Entropy) Pill */}
            {saliencyCertainty && (
              <div
                data-testid="saliency-certainty-pill"
                title={saliencyCertainty.note}
                className="mb-3 rounded-lg bg-[#1a1a1f] px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-zinc-400">Saliency certainty (entropy)</span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${CERTAINTY_BADGE[saliencyCertainty.level].cls}`}
                    >
                      {CERTAINTY_BADGE[saliencyCertainty.level].label}
                    </span>
                    <span className="font-mono text-[11px] text-zinc-300">
                      H={saliencyCertainty.entropy.toFixed(2)}
                    </span>
                  </span>
                </div>
                <p className="mt-1 break-words text-[11px] leading-snug text-zinc-400">
                  {saliencyCertainty.note}
                </p>
              </div>
            )}

            {/* Optional Startup Percentile Badge (renders ONLY when real percentiles.json loads) */}
            {startupPercentile && (
              <div
                data-testid="startup-percentile-badge"
                className="mb-3 rounded-lg border border-zinc-800/80 bg-[#17171c] px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-1.5">
                  <span className="font-medium text-zinc-200">Startup CTA benchmark</span>
                  <span className="font-mono text-xs font-semibold text-amber-300">
                    P{startupPercentile.percentile}
                  </span>
                </div>
                <p className="mt-0.5 break-words text-[11px] text-zinc-300">
                  {startupPercentile.label}
                </p>
                <p className="mt-0.5 text-[11px] text-zinc-500">
                  CTA auto-picked by heuristic, n={startupPercentile.sampleSize}
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              {(activePerception?.metrics ?? []).map((m) => {
                const isM1 = m.id === METRIC.cta_share;
                const isShareMetric =
                  isM1 || m.id === METRIC.headline_share || m.id === METRIC.leak_share;
                const valueDisplay = isM1 && ctaShareRow
                  ? formatSharePct(ctaShareRow.share * 100)
                  : isShareMetric
                    ? formatSharePct(m.value)
                    : `${m.value}${m.unit ? (m.unit === '%' || m.unit === ':1' ? m.unit : ` ${m.unit}`) : ''}`;

                return (
                  <div
                    key={m.id}
                    className="min-w-0 rounded-lg bg-[#1a1a1f] px-3 py-2 text-xs"
                  >
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-xs font-medium text-zinc-300">
                          {m.id}
                        </span>
                        <span className="truncate text-zinc-300" title={m.label}>
                          {m.label}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 font-mono">
                        <span className="font-semibold text-zinc-100">
                          {valueDisplay}
                          {isM1 && ctaFairShare !== null && (
                            <span className="ml-1.5 font-normal text-zinc-400">
                              · {formatFairShare(ctaFairShare)} fair
                            </span>
                          )}
                        </span>
                        {m.pass !== undefined && (
                          <span
                            className={`rounded px-1.5 py-0.5 font-sans text-xs font-medium ${
                              m.pass
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {m.pass ? 'Pass' : 'Fail'}
                          </span>
                        )}
                      </div>
                    </div>
                    {isM1 && ctaFairShare !== null && (
                      <p className="mt-1 break-words text-[11px] leading-snug text-zinc-400">
                        {fairShareFraming(ctaFairShare)}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Element Attention Share List (accessible text equivalent of the heatmap) */}
          <div className="min-w-0 max-w-full rounded-xl border border-zinc-800 bg-[#131316] p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-xs font-medium text-zinc-400">Element attention breakdown</h2>
              <span className="text-xs text-zinc-500">Hover to inspect</span>
            </div>

            <div
              className="space-y-1.5"
              aria-label="Text equivalent of attention heatmap by element"
            >
              {visibleShares.map((row) => {
                const el = elById.get(row.id);
                const isCta = row.id === ctaElId;
                const pct = row.share * 100;
                const barWidth = Math.max(2, Math.round((row.share / maxShare) * 100));
                const detailText = formatBlockDetail(el);
                return (
                  <button
                    key={row.id}
                    type="button"
                    onMouseEnter={() => setHighlightedElId(row.id)}
                    onMouseLeave={() => setHighlightedElId(null)}
                    onFocus={() => setHighlightedElId(row.id)}
                    onBlur={() => setHighlightedElId(null)}
                    className={`w-full min-w-0 overflow-hidden rounded-lg px-3 py-2 text-left transition-colors ${
                      highlightedElId === row.id
                        ? 'bg-zinc-800 ring-1 ring-amber-500/50'
                        : isCta
                          ? 'bg-[#1f1d18] ring-1 ring-amber-500/35'
                          : 'bg-[#1a1a1f] hover:bg-zinc-800/80'
                    }`}
                  >
                    <div className="flex min-w-0 items-center justify-between gap-2 text-xs">
                      <span className="min-w-0 truncate font-medium text-zinc-200">
                        {isCta && (
                          <span className="mr-1.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-xs font-medium text-amber-200">
                            CTA
                          </span>
                        )}
                        {formatRole(el?.role ?? 'other')}
                        {detailText ? (
                          <span className="ml-1.5 font-normal text-zinc-400">
                            {el?.text ? detailText.slice(0, 28) : detailText}
                          </span>
                        ) : null}
                      </span>
                      <span className="shrink-0 font-mono text-xs text-zinc-200">
                        {formatSharePct(pct)}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
                      <div
                        className={`h-full rounded-full ${isCta ? 'bg-amber-400' : 'bg-zinc-500'}`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </button>
                );
              })}
              {sortedShares.length > 10 && (
                <button
                  type="button"
                  onClick={() => setShowAllElements((v) => !v)}
                  className="mt-1 w-full rounded-lg bg-[#1a1a1f] px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
                >
                  {showAllElements
                    ? 'Show fewer elements'
                    : `Show all ${sortedShares.length} elements`}
                </button>
              )}
            </div>
          </div>

          {/* Primary Action */}
          <button
            type="button"
            data-testid="run-agent-btn"
            onClick={onRunAgent}
            className="inline-flex w-full max-w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-5 py-3 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-400"
          >
            <IconFlask size={16} />
            <span>{agentAlreadyRan ? 'Open Agent Lab' : 'Run the agent'}</span>
            <IconArrowRight size={15} />
          </button>
        </aside>
      </div>
    </div>
  );
}
