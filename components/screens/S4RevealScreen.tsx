'use client';
import { useState } from 'react';
import { METRIC, type BetResult, type CaptureOut, type Click, type DurationS, type El, type Perception, type Viewport } from '@/lib/contracts';
import { fairShareOf, formatSharePct } from '@/lib/engine/ctaStats';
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

  const mobileShot = capture.shots.find((s) => s.viewport === 'mobile');
  const desktopShot = capture.shots.find((s) => s.viewport === 'desktop') ?? capture.shots[0];
  const activeShot = viewport === 'mobile' && mobileShot ? mobileShot : desktopShot;
  const activeElements: El[] =
    viewport === 'mobile' && mobileShot ? capture.elements.mobile : capture.elements.desktop;
  const activePerception: Perception | undefined = perceptions[viewport]?.[durationS];
  const isComputing = loadingKey === `${viewport}-${durationS}`;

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

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 lg:px-6">
      {/* Top Bar: Lyssna-style layer tabs + duration toggle + viewport + opacity */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#131316] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Layer Tabs */}
          <div
            role="tablist"
            aria-label="Visualization layer"
            className="inline-flex rounded-lg bg-[#1a1a1f] p-0.5 text-xs"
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
                className={`rounded-md px-2.5 py-1.5 font-medium transition-colors ${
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
            className="inline-flex rounded-lg bg-[#1a1a1f] p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => handleDurationChange(1)}
              className={`rounded-md px-2.5 py-1.5 font-medium transition-colors ${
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
              className={`rounded-md px-2.5 py-1.5 font-medium transition-colors ${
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
            className="inline-flex rounded-lg bg-[#1a1a1f] p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => handleViewportChange('desktop')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 font-medium transition-colors ${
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
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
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
        <div className="flex flex-wrap items-center gap-4 text-xs">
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
                className="eyeline-range w-24"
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

      {/* Main grid: Canvas + Intuition card (8 cols) | Hotjar-style stats & element list (4 cols) */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left/Center Canvas Column */}
        <div className="space-y-4 lg:col-span-8">
          <div className="rounded-xl border border-zinc-800 bg-[#131316] p-3">
            <div className={`relative mx-auto ${viewport === 'mobile' ? 'max-w-[390px]' : 'w-full'}`}>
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
                <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-zinc-950/75">
                  <div className="flex items-center gap-2.5 rounded-lg bg-zinc-900 px-4 py-2.5 text-xs text-zinc-200">
                    <IconSpinner size={15} className="text-zinc-200" />
                    <span>Computing {durationS} s {viewport} attention map in your browser…</span>
                  </div>
                </div>
              )}
            </div>

            {/* Canvas Legend */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 px-1 text-xs text-zinc-400">
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 font-mono text-[9px] font-bold text-zinc-950">
                    1
                  </span>
                  <span>Model approximate first-look order</span>
                </span>
                {viewport === 'desktop' && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-3 w-3 rotate-45 border border-sky-200 bg-sky-500" />
                    <span>Your blind bet (1–3)</span>
                  </span>
                )}
              </div>
              <InfernoLegend />
            </div>
          </div>

          {/* Left Card: Your intuition vs the model (nested cards: bg shift, no second border) */}
          <div
            data-testid="intuition-vs-model-card"
            className="rounded-xl border border-zinc-800 bg-[#131316] p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">
                  Your intuition vs the model
                </h2>
                <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-zinc-300">
                  {hitsCount} of 3 guesses landed in the top-attention area (mean gap{' '}
                  <span className="font-mono">{betResult.gapPx}</span>&nbsp;px). The model is a prediction, not ground truth{' '}
                  <span className="whitespace-nowrap">
                    (<button
                      type="button"
                      onClick={onOpenModelCard}
                      className="inline text-zinc-200 underline decoration-zinc-500 underline-offset-4 hover:text-zinc-100"
                    >
                      see model card
                    </button>).
                  </span>{' '}
                  Use the gap as a reason to look again.
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-3">
                <div className="rounded-lg bg-[#1a1a1f] px-3.5 py-2 text-center">
                  <div className="text-xs text-zinc-400">Bet score</div>
                  <div className="mt-0.5 font-mono text-lg font-semibold text-zinc-100">
                    {hitsCount}/3
                    <span className="ml-1 font-sans text-xs font-normal text-zinc-400">hits</span>
                  </div>
                </div>
                <div className="rounded-lg bg-[#1a1a1f] px-3.5 py-2 text-center">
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

        {/* Right Panel: Metrics with neutral M1-M7 chips + Element Attention Share List */}
        <aside className="flex flex-col gap-4 lg:col-span-4">
          {/* Metrics Panel */}
          <div className="rounded-xl border border-zinc-800 bg-[#131316] p-4">
            <div className="mb-3 flex items-center justify-between">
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
                    className="flex items-center justify-between gap-2 rounded-lg bg-[#1a1a1f] px-3 py-2 text-xs"
                  >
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
                );
              })}
            </div>
          </div>

          {/* Element Attention Share List (accessible text equivalent of the heatmap) */}
          <div className="rounded-xl border border-zinc-800 bg-[#131316] p-4">
            <div className="mb-3 flex items-center justify-between">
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
                    className={`w-full rounded-lg px-3 py-2 text-left transition-colors ${
                      highlightedElId === row.id
                        ? 'bg-zinc-800 ring-1 ring-amber-500/50'
                        : isCta
                          ? 'bg-[#1f1d18] ring-1 ring-amber-500/35'
                          : 'bg-[#1a1a1f] hover:bg-zinc-800/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-medium text-zinc-200">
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
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-5 py-3 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-400"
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
