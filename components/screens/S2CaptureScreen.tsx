'use client';
import { useRef, useState } from 'react';
import type { BBox, CaptureOut, DemoSlug, El, ReplayInfo, RunSource, Viewport } from '@/lib/contracts';
import { DEMOS } from '@/lib/client/demo';
import { withGoalCta } from '@/lib/engine/goalCta';
import { formatIsoInText, formatRecordedAt } from '../format';
import { formatRole } from '../HeatmapCanvas';
import type { CaptureErrorBanner } from '../types';
import {
  IconAlert,
  IconArrowLeft,
  IconArrowRight,
  IconCheck,
  IconCrosshair,
  IconMonitor,
  IconSmartphone,
  IconSpinner,
  IconUpload,
} from '../Icons';

export type S2CaptureScreenProps = {
  source: RunSource;
  url?: string;
  capture: CaptureOut | null;
  capturing: boolean;
  captureError: CaptureErrorBanner | null;
  selectedCtaId: string;
  hideSubtitle?: boolean;
  replay?: ReplayInfo | null;
  onSelectCta: (elId: string) => void;
  onDrawCustomCta?: (bbox: BBox, label?: string) => void;
  onSwitchToDemo: (slug: DemoSlug) => void;
  onBackToGoal: () => void;
  onContinue: () => void;
  betLocked: boolean;
};

const LOADING_NOTES = [
  'Resolving URL safely (SSRF & egress guard)',
  'Opening page in headless Chromium (desktop 1440×900 & mobile 390×844)',
  'Dismissing cookie banners and settling above-the-fold layout',
  'Extracting visible DOM elements, text, and brand color palette',
];

export function S2CaptureScreen({
  source,
  url,
  capture,
  capturing,
  captureError,
  selectedCtaId,
  hideSubtitle = false,
  replay = null,
  onSelectCta,
  onDrawCustomCta,
  onSwitchToDemo,
  onBackToGoal,
  onContinue,
  betLocked,
}: S2CaptureScreenProps) {
  const [viewport, setViewport] = useState<Viewport>('desktop');
  const [hoveredElId, setHoveredElId] = useState<string | null>(null);
  const [drawMode, setDrawMode] = useState(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);
  const [customLabel, setCustomLabel] = useState('');
  const overlayRef = useRef<HTMLDivElement | null>(null);

  // Loading state for live /api/capture
  if (capturing) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 lg:px-6">
        <div className="rounded-xl border border-zinc-800 bg-[#131316] p-6">
          <div className="flex items-center gap-3">
            <IconSpinner size={20} className="text-zinc-300" />
            <div>
              <h1 className="text-base font-semibold text-zinc-100">
                Opening the page in a safe browser (up to ~30 s)
              </h1>
              {url && <p className="mt-0.5 font-mono text-xs text-zinc-400">{url}</p>}
            </div>
          </div>

          <ul className="mt-5 space-y-2.5 border-t border-zinc-800/80 pt-5 text-xs text-zinc-300">
            {LOADING_NOTES.map((note, idx) => (
              <li key={note} className="flex items-center gap-2.5">
                <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
                <span>{note}</span>
                {idx === 1 && <span className="text-xs text-zinc-500">in progress…</span>}
              </li>
            ))}
          </ul>

          <div className="mt-6 border-t border-zinc-800/80 pt-5">
            <p className="mb-3 text-xs text-zinc-400">
              Short on time? Jump straight into an offline bundled demo (zero server calls):
            </p>
            <div className="flex flex-wrap gap-2">
              {DEMOS.map((d) => (
                <button
                  key={d.slug}
                  type="button"
                  onClick={() => onSwitchToDemo(d.slug)}
                  className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:bg-zinc-800"
                >
                  {d.title}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Error state
  if (captureError || !capture) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 lg:px-6">
        <div className="rounded-xl border border-rose-500/30 bg-[#131316] p-6">
          <div className="flex items-start gap-3">
            <IconAlert size={20} className="mt-0.5 shrink-0 text-rose-400" />
            <div>
              <h1 className="text-base font-semibold text-zinc-100">
                {captureError?.code === 'rate_limited'
                  ? 'Live analysis limit reached for this hour'
                  : captureError?.code === 'blocked_by_site'
                    ? 'This site blocks automated capture'
                    : 'Could not capture that URL'}
              </h1>
              <p className="mt-1.5 text-sm text-zinc-300">
                {captureError?.message ?? 'No capture data is available for this session.'}
              </p>
              <p className="mt-2 text-xs text-zinc-400">
                {captureError?.code === 'rate_limited'
                  ? 'The guided demo still works with zero server calls, or you can upload a screenshot locally.'
                  : 'You can upload a screenshot of the page instead (processed 100% in your browser) or try one of the bundled demos.'}
              </p>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onBackToGoal}
              className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
            >
              <IconUpload size={14} />
              <span>Upload a screenshot instead</span>
            </button>
            <button
              type="button"
              onClick={() => onSwitchToDemo('brewly')}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              Try 2-minute guided demo (Brewly)
            </button>
          </div>
        </div>
      </div>
    );
  }

  const desktopShot = capture.shots.find((s) => s.viewport === 'desktop') ?? capture.shots[0];
  const mobileShot = capture.shots.find((s) => s.viewport === 'mobile');
  const activeShot = viewport === 'mobile' && mobileShot ? mobileShot : desktopShot;
  const desktopElements: El[] = withGoalCta(capture.elements.desktop, selectedCtaId);
  const activeElements: El[] =
    viewport === 'mobile' && mobileShot
      ? withGoalCta(capture.elements.mobile, selectedCtaId)
      : desktopElements;
  const selectedEl =
    activeElements.find((e) => e.id === selectedCtaId) ??
    desktopElements.find((e) => e.id === selectedCtaId);
  const needsDrawnCta = source === 'upload' && !selectedEl && !betLocked;
  const hoveredEl = activeElements.find((e) => e.id === hoveredElId);
  const aboveFoldElements = activeElements.filter(
    (e) => e.bbox[1] < activeShot.height && e.bbox[0] < activeShot.width && e.bbox[2] > 2 && e.bbox[3] > 2,
  );

  function toShotCoords(e: React.PointerEvent<HTMLDivElement>) {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x: rx * activeShot.width, y: ry * activeShot.height };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!drawMode || source !== 'upload' || betLocked) return;
    const pt = toShotCoords(e);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragStart(pt);
    setDragCurrent(pt);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!drawMode || !dragStart) return;
    const pt = toShotCoords(e);
    if (pt) setDragCurrent(pt);
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!drawMode || !dragStart || !dragCurrent) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    const x = Math.min(dragStart.x, dragCurrent.x);
    const y = Math.min(dragStart.y, dragCurrent.y);
    const w = Math.abs(dragCurrent.x - dragStart.x);
    const h = Math.abs(dragCurrent.y - dragStart.y);
    setDragStart(null);
    setDragCurrent(null);
    if (w >= 16 && h >= 12 && onDrawCustomCta) {
      onDrawCustomCta([x, y, w, h], customLabel.trim() || undefined);
      setDrawMode(false);
    }
  }

  const draftBox: BBox | null =
    dragStart && dragCurrent
      ? [
          Math.min(dragStart.x, dragCurrent.x),
          Math.min(dragStart.y, dragCurrent.y),
          Math.abs(dragCurrent.x - dragStart.x),
          Math.abs(dragCurrent.y - dragStart.y),
        ]
      : null;

  const scaleUnit = Math.max(activeShot.width, activeShot.height) / 1440;

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 lg:px-6">
      {/* Header row */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-zinc-100">
            Capture &amp; confirm primary CTA
          </h1>
          {!hideSubtitle && (
            <p className="mt-0.5 text-xs text-zinc-400">
              {betLocked
                ? 'View only — your bet is already locked for this run.'
                : 'Click any detected box on the page to confirm which element is your primary call to action.'}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Desktop / Mobile Tabs */}
          <div
            role="tablist"
            aria-label="Viewport preview"
            className="inline-flex rounded-lg bg-zinc-900 p-0.5 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewport === 'desktop'}
              onClick={() => setViewport('desktop')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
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
              role="tab"
              aria-selected={viewport === 'mobile'}
              disabled={!mobileShot}
              onClick={() => mobileShot && setViewport('mobile')}
              title={!mobileShot ? 'Mobile capture requires a live URL' : 'Inspect mobile capture'}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                viewport === 'mobile'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <IconSmartphone size={13} />
              <span>Mobile</span>
            </button>
          </div>

          {source === 'upload' && !betLocked && (
            <button
              type="button"
              data-testid="draw-custom-cta-btn"
              onClick={() => setDrawMode((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                drawMode
                  ? 'border-amber-400 bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40'
                  : needsDrawnCta
                    ? 'border-amber-500 bg-amber-500 text-zinc-950 hover:bg-amber-400'
                    : 'border-zinc-700 bg-zinc-900 font-medium text-zinc-200 hover:border-zinc-500'
              }`}
            >
              <IconCrosshair size={13} />
              <span>{drawMode ? 'Drag on screenshot to draw CTA' : 'Draw custom CTA box'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main 12-col layout */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left/Main screenshot with Mixpanel-style overlay boxes */}
        <div className="lg:col-span-8">
          <div className="rounded-xl border border-zinc-800 bg-[#131316] p-3">
            <div
              ref={overlayRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className={`relative mx-auto overflow-hidden rounded-lg bg-zinc-950 ${
                viewport === 'mobile' ? 'max-w-[390px]' : 'w-full'
              } ${drawMode ? 'cursor-crosshair select-none' : ''}`}
              style={{ aspectRatio: `${activeShot.width} / ${activeShot.height}` }}
            >
              <img
                src={activeShot.dataUrl}
                alt={`Captured ${viewport} screenshot`}
                draggable={false}
                className="block h-full w-full object-contain"
              />

              {/* Element bounding boxes */}
              <svg
                viewBox={`0 0 ${activeShot.width} ${activeShot.height}`}
                className="absolute inset-0 h-full w-full"
              >
                {aboveFoldElements.map((el) => {
                  const [x, y, w, h] = el.bbox;
                  const isSelected = el.id === selectedCtaId;
                  const isHovered = el.id === hoveredElId;
                  const isSuggested = capture.ctaCandidates.includes(el.id);

                  return (
                    <g
                      key={el.id}
                      onMouseEnter={() => setHoveredElId(el.id)}
                      onMouseLeave={() => setHoveredElId((cur) => (cur === el.id ? null : cur))}
                      onClick={() => {
                        if (!drawMode && !betLocked) onSelectCta(el.id);
                      }}
                      className={!drawMode && !betLocked ? 'cursor-pointer' : ''}
                    >
                      <rect
                        x={x}
                        y={y}
                        width={w}
                        height={h}
                        rx={Math.max(2, 4 * scaleUnit)}
                        fill={
                          isSelected
                            ? 'rgba(245, 158, 11, 0.22)'
                            : isHovered
                              ? 'rgba(24, 24, 27, 0.1)'
                              : isSuggested
                                ? 'rgba(245, 158, 11, 0.08)'
                                : 'rgba(24, 24, 27, 0.02)'
                        }
                        stroke={
                          isSelected
                            ? '#f59e0b'
                            : isHovered
                              ? '#18181b'
                              : isSuggested
                                ? 'rgba(245, 158, 11, 0.85)'
                                : 'rgba(113, 113, 122, 0.58)'
                        }
                        strokeWidth={
                          isSelected
                            ? Math.max(2.5, 3.2 * scaleUnit)
                            : isHovered
                              ? Math.max(1.8, 2.2 * scaleUnit)
                              : Math.max(1.1, 1.4 * scaleUnit)
                        }
                        strokeDasharray={
                          !isSelected && !isHovered ? `${5 * scaleUnit} ${4 * scaleUnit}` : undefined
                        }
                      />
                      {(isSelected || isHovered) && (() => {
                        const tagLabel = isSelected ? `Selected CTA · ${formatRole(el.role)}` : formatRole(el.role);
                        const tagW = Math.min(
                          activeShot.width,
                          Math.max(96 * scaleUnit, (tagLabel.length + 1) * 7.2 * scaleUnit),
                        );
                        const tagX = Math.max(0, Math.min(x, activeShot.width - tagW));
                        return (
                          <g className="pointer-events-none">
                            <rect
                              x={tagX}
                              y={Math.max(0, y - Math.round(26 * scaleUnit))}
                              width={tagW}
                              height={Math.round(23 * scaleUnit)}
                              rx={3 * scaleUnit}
                              fill={isSelected ? '#f59e0b' : '#18181b'}
                            />
                            <text
                              x={tagX + 7 * scaleUnit}
                              y={Math.max(15 * scaleUnit, y - 9 * scaleUnit)}
                              fill={isSelected ? '#09090b' : '#f4f4f5'}
                              fontSize={Math.max(10, Math.round(12 * scaleUnit))}
                              fontWeight="600"
                              fontFamily="Inter, system-ui, sans-serif"
                            >
                              {tagLabel}
                            </text>
                          </g>
                        );
                      })()}
                    </g>
                  );
                })}

                {draftBox && (
                  <rect
                    x={draftBox[0]}
                    y={draftBox[1]}
                    width={draftBox[2]}
                    height={draftBox[3]}
                    fill="rgba(245, 158, 11, 0.25)"
                    stroke="#f59e0b"
                    strokeWidth={Math.max(2, 2.5 * scaleUnit)}
                  />
                )}
              </svg>
            </div>

            {/* Subtle hover inspection bar */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-zinc-400">
              <span>
                {hoveredEl ? (
                  <>
                    Hovering: <strong className="text-zinc-200">{formatRole(hoveredEl.role)}</strong>
                    {hoveredEl.text ? ` — "${hoveredEl.text.slice(0, 60)}"` : ''}
                  </>
                ) : (
                  <>
                    <span className="font-mono">{aboveFoldElements.length}</span> elements mapped above the fold{' '}
                    <span className="font-mono">
                      ({activeShot.width}×{activeShot.height})
                    </span>
                  </>
                )}
              </span>
              <span className="text-xs text-zinc-500">
                Click any outlined element to set as primary CTA
              </span>
            </div>
          </div>
        </div>

        {/* Right sidebar: Selected CTA + Candidates + Capture notes */}
        <aside className="flex flex-col gap-3 lg:col-span-4">
          {/* Selected CTA card (outer 12px bordered, inner 8px bg shift no second border) */}
          <div className="rounded-xl border border-zinc-800 bg-[#131316] p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-medium text-zinc-400">Primary CTA</h2>
              {selectedEl && (
                <span className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-2 py-0.5 text-xs text-zinc-300">
                  <IconCheck size={12} className="text-emerald-400" />
                  {source === 'upload' && !selectedEl.id.startsWith('cta_user_')
                    ? 'Auto-detected CTA'
                    : 'Confirmed target'}
                </span>
              )}
            </div>

            {selectedEl ? (
              <div className="mt-3 rounded-lg bg-[#1a1a1f] p-3.5">
                <div className="text-sm font-semibold text-zinc-100">
                  {selectedEl.text
                    ? `"${selectedEl.text.slice(0, 80)}"`
                    : selectedEl.id === 'cta_auto'
                      ? 'Detected CTA button'
                      : `${formatRole(selectedEl.role)} ${selectedEl.id}`}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                  <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-200">
                    {formatRole(selectedEl.role)}
                  </span>
                  <span className="font-mono">
                    {Math.round(selectedEl.bbox[2])}×{Math.round(selectedEl.bbox[3])} px
                  </span>
                  {selectedEl.fontPx && (
                    <span className="font-mono">{Math.round(selectedEl.fontPx)} px font</span>
                  )}
                </div>
                {(selectedEl.color || selectedEl.bg) && (
                  <div className="mt-2.5 flex items-center gap-3 text-xs text-zinc-400">
                    {selectedEl.color && (
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="h-3 w-3 rounded-sm border border-zinc-600"
                          style={{ backgroundColor: selectedEl.color }}
                        />
                        text <span className="font-mono text-zinc-300">{selectedEl.color}</span>
                      </span>
                    )}
                    {selectedEl.bg && (
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="h-3 w-3 rounded-sm border border-zinc-600"
                          style={{ backgroundColor: selectedEl.bg }}
                        />
                        bg <span className="font-mono text-zinc-300">{selectedEl.bg}</span>
                      </span>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div
                data-testid="upload-no-cta-prompt"
                className="mt-3 rounded-lg bg-[#1a1a1f] p-3.5 text-xs text-zinc-200"
              >
                <p className="leading-relaxed">
                  {source === 'upload'
                    ? "We couldn't find a button-like CTA — draw a box around your CTA."
                    : 'No CTA selected yet. Click a box on the screenshot to set your primary CTA.'}
                </p>
                {source === 'upload' && !betLocked && (
                  <button
                    type="button"
                    onClick={() => setDrawMode(true)}
                    className={`mt-2.5 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      drawMode
                        ? 'border border-amber-400 bg-amber-500/20 text-amber-200'
                        : 'bg-amber-500 text-zinc-950 hover:bg-amber-400'
                    }`}
                  >
                    <IconCrosshair size={13} />
                    <span>{drawMode ? 'Drag on screenshot now…' : 'Draw custom CTA box'}</span>
                  </button>
                )}
              </div>
            )}

            {source === 'upload' && !betLocked && (
              <div className="mt-3">
                <label htmlFor="custom-cta-label" className="block text-xs text-zinc-400">
                  Optional CTA button text (before drawing custom box)
                </label>
                <input
                  id="custom-cta-label"
                  type="text"
                  value={customLabel}
                  onChange={(e) => setCustomLabel(e.target.value)}
                  placeholder="e.g., Start free trial"
                  className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
                />
              </div>
            )}

            {/* Quick pick CTA candidates */}
            {capture.ctaCandidates.length > 0 && !betLocked && (
              <div className="mt-3.5">
                <div className="mb-1.5 text-xs text-zinc-400">Suggested CTA candidates</div>
                <div className="flex flex-wrap gap-1.5">
                  {capture.ctaCandidates.map((cid) => {
                    const cand = desktopElements.find((e) => e.id === cid);
                    if (!cand) return null;
                    const active = cid === selectedCtaId;
                    return (
                      <button
                        key={cid}
                        type="button"
                        onClick={() => onSelectCta(cid)}
                        className={`rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                          active
                            ? 'border-amber-500 bg-amber-500/15 font-medium text-amber-200'
                            : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-600'
                        }`}
                      >
                        {cand.text?.slice(0, 28) || (cid === 'cta_auto' ? 'Detected CTA button' : cid)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Accessible keyboard selector */}
            {!betLocked && (
              <div className="mt-3.5">
                <label htmlFor="cta-element-select" className="block text-xs text-zinc-400">
                  Or pick from detected elements
                </label>
                <select
                  id="cta-element-select"
                  value={selectedCtaId}
                  onChange={(e) => onSelectCta(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-zinc-200 focus:border-amber-500 focus:outline-none"
                >
                  <option value="">Select an element…</option>
                  {desktopElements.map((el) => (
                    <option key={el.id} value={el.id}>
                      [{formatRole(el.role)}] {el.text ? el.text.slice(0, 48) : el.id === 'cta_auto' ? 'Detected CTA button' : el.id}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Capture Notes */}
          <div className="rounded-xl border border-zinc-800 bg-[#131316] p-4">
            <h2 className="text-xs font-medium text-zinc-400">Capture log</h2>
            <ul className="mt-2.5 space-y-1.5 text-xs text-zinc-300">
              {replay && (
                <li className="flex items-start gap-2 text-zinc-200">
                  <IconCheck size={13} className="mt-0.5 shrink-0 text-zinc-400" />
                  <span>
                    Recorded run from <span className="font-mono">{formatRecordedAt(replay.recordedAt)}</span>, replayed, no live calls
                  </span>
                </li>
              )}
              {capture.notes.map((n, i) => (
                <li key={`${n}-${i}`} className="flex items-start gap-2">
                  <IconCheck size={13} className="mt-0.5 shrink-0 text-emerald-400" />
                  <span>{formatIsoInText(n)}</span>
                </li>
              ))}
            </ul>
            {capture.palette.length > 0 && (
              <div className="mt-3.5 border-t border-zinc-800/80 pt-3">
                <div className="mb-1.5 text-xs text-zinc-400">Extracted brand palette</div>
                <div className="flex flex-wrap gap-1.5">
                  {capture.palette.slice(0, 8).map((hex) => (
                    <span
                      key={hex}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#1a1a1f] px-2 py-0.5 font-mono text-[11px] text-zinc-300"
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-xs border border-white/15"
                        style={{ backgroundColor: hex }}
                      />
                      {hex}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="flex items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={onBackToGoal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-xs font-medium text-zinc-300 transition-colors hover:bg-zinc-800"
            >
              <IconArrowLeft size={14} />
              <span>Goal</span>
            </button>

            <button
              type="button"
              disabled={!selectedCtaId}
              data-testid="confirm-cta-btn"
              onClick={onContinue}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span>
                {!selectedCtaId
                  ? 'Select or draw a CTA to continue'
                  : betLocked
                    ? 'View Blind Bet'
                    : 'Confirm CTA & continue'}
              </span>
              <IconArrowRight size={15} />
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
