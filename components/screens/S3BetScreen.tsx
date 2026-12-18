'use client';
import { useRef, useState } from 'react';
import type { Click, El, ModelLoadState, Shot } from '@/lib/contracts';
import { formatRole } from '../HeatmapCanvas';
import { formatTimeShort } from '../TopBar';
import {
  IconArrowLeft,
  IconArrowRight,
  IconInfo,
  IconLock,
  IconSpinner,
  IconUndo,
} from '../Icons';

export type S3BetScreenProps = {
  shot: Shot;
  elements: El[];
  lockedBet?: { clicks: Click[]; lockedAt: string } | null;
  computing: boolean;
  modelState: ModelLoadState;
  isDemo: boolean;
  hideSubtitle?: boolean;
  onLockAndPerceive: (clicks: Click[]) => void;
  onBackToCapture: () => void;
  onGoToReveal: () => void;
};

const MIN_SPOT_DISTANCE_PX = 24;

export function S3BetScreen({
  shot,
  elements,
  lockedBet,
  computing,
  modelState,
  isDemo,
  hideSubtitle = false,
  onLockAndPerceive,
  onBackToCapture,
  onGoToReveal,
}: S3BetScreenProps) {
  const [clicks, setClicks] = useState<Click[]>(lockedBet?.clicks ?? []);
  const [distanceHint, setDistanceHint] = useState<string | null>(null);
  const [showWhy, setShowWhy] = useState(false);
  const canvasBoxRef = useRef<HTMLDivElement | null>(null);

  const isLocked = Boolean(lockedBet?.lockedAt);
  const displayClicks = isLocked && lockedBet ? lockedBet.clicks : clicks;
  const scaleUnit = Math.max(shot.width, shot.height) / 1440;
  const r = Math.max(14, Math.round(19 * scaleUnit));
  const strokeW = Math.max(2, 2.6 * scaleUnit);

  function addSpotIfDistinct(x: number, y: number) {
    const tooClose = clicks.find(
      (c) => Math.hypot(x - c.x, y - c.y) < MIN_SPOT_DISTANCE_PX,
    );
    if (tooClose) {
      setDistanceHint(
        `Too close to spot #${tooClose.order} — pick a distinct place at least ${MIN_SPOT_DISTANCE_PX} px away.`,
      );
      return;
    }
    setDistanceHint(null);
    setClicks((prev) => [...prev, { x, y, order: prev.length + 1 }]);
  }

  function handleCanvasClick(e: React.MouseEvent<HTMLDivElement>) {
    if (isLocked || computing || clicks.length >= 3) return;
    const rect = canvasBoxRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = Math.round(((e.clientX - rect.left) / rect.width) * shot.width);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * shot.height);
    addSpotIfDistinct(x, y);
  }

  function handleKeyboardPick(el: El) {
    if (isLocked || computing || clicks.length >= 3) return;
    const x = Math.round(el.bbox[0] + el.bbox[2] / 2);
    const y = Math.round(el.bbox[1] + el.bbox[3] / 2);
    addSpotIfDistinct(x, y);
  }

  const aboveFoldEls = elements
    .filter((e) => e.bbox[1] < shot.height && e.bbox[2] > 4 && e.bbox[3] > 4)
    .slice(0, 8);

  return (
    <div className="mx-auto w-full max-w-[1280px] min-w-0 overflow-x-hidden px-4 py-4 lg:px-6">
      {/* Header + single neutral pill */}
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            {isLocked && lockedBet ? (
              <span
                data-testid="bet-locked-chip"
                className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900 px-2.5 py-0.5 text-xs text-zinc-300"
              >
                <IconLock size={11} className="text-zinc-400" />
                Bet sealed at <span className="font-mono">{formatTimeShort(lockedBet.lockedAt)}</span>
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-zinc-900 px-2.5 py-0.5 text-xs text-zinc-400">
                Human Gate 1 · Blind gaze bet
              </span>
            )}
          </div>

          <h1 className="text-xl font-semibold text-zinc-100">
            Before EYELINE shows anything: click the 3 places a stranger looks at first, in order.
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
            {!hideSubtitle && (
              <span className="inline-flex items-center gap-1.5 text-zinc-300">
                <IconLock size={12} className="text-zinc-400" />
                The prediction is computed only after you commit.
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowWhy((v) => !v)}
              aria-expanded={showWhy}
              className="inline-flex items-center gap-1 text-zinc-300 underline decoration-zinc-600 underline-offset-4 hover:text-zinc-100"
            >
              <IconInfo size={13} />
              <span>Why this step?</span>
            </button>
          </div>

          {showWhy && (
            <div className="mt-2.5 max-w-2xl rounded-lg bg-[#1a1a1f] px-3.5 py-2.5 text-xs leading-relaxed text-zinc-300">
              Seeing an AI prediction first anchors your judgment and makes every heatmap feel &ldquo;obvious in hindsight.&rdquo; Committing to your guess first is a cognitive-forcing technique (Buçinca et al., CSCW 2021) that gives you an honest baseline before inspecting the model.
            </div>
          )}
        </div>

        {/* Non-blocking download progress if model still loading */}
        {!isDemo && modelState.status === 'loading' && (
          <div className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-[#131316] px-3 py-2 text-xs">
            <span className="text-zinc-300">
              Model loading (<span className="font-mono">{Math.round(modelState.fraction * 100)}%</span>) — place your bet meanwhile
            </span>
            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-amber-500 transition-all"
                style={{ width: `${Math.max(5, Math.round(modelState.fraction * 100))}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Main desaturated screenshot canvas */}
      <div className="rounded-xl border border-zinc-800 bg-[#131316] p-3">
        <div
          ref={canvasBoxRef}
          data-testid="bet-canvas"
          onClick={handleCanvasClick}
          className={`relative mx-auto w-full max-w-[820px] overflow-hidden rounded-lg bg-zinc-950 select-none ${
            !isLocked && !computing && clicks.length < 3 ? 'cursor-crosshair' : 'cursor-default'
          }`}
          style={{ aspectRatio: `${shot.width} / ${shot.height}` }}
        >
          <img
            src={shot.dataUrl}
            alt="Landing page screenshot — click 3 places a stranger looks first"
            draggable={false}
            className="block h-full w-full object-contain saturate-[0.65] brightness-[0.95] transition-[filter] duration-300"
          />

          {/* Placed diamond markers 1-2-3 */}
          <svg
            viewBox={`0 0 ${shot.width} ${shot.height}`}
            className="pointer-events-none absolute inset-0 h-full w-full"
          >
            {displayClicks.length > 1 && (
              <polyline
                points={displayClicks.map((c) => `${c.x},${c.y}`).join(' ')}
                fill="none"
                stroke="#38bdf8"
                strokeWidth={strokeW}
                strokeDasharray={`${7 * scaleUnit} ${5 * scaleUnit}`}
                opacity={0.85}
              />
            )}
            {displayClicks.map((c) => {
              const d = r * 1.15;
              const pts = `${c.x},${c.y - d} ${c.x + d},${c.y} ${c.x},${c.y + d} ${c.x - d},${c.y}`;
              return (
                <g key={c.order}>
                  <polygon
                    points={pts}
                    fill="#0ea5e9"
                    stroke="#f0f9ff"
                    strokeWidth={strokeW}
                  />
                  <text
                    x={c.x}
                    y={c.y}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#09090b"
                    fontSize={Math.max(11, Math.round(14 * scaleUnit))}
                    fontWeight="800"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {c.order}
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Post-lock computing overlay */}
          {computing && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-zinc-950/80 backdrop-blur-[2px]">
              <div className="flex flex-col items-center rounded-xl border border-zinc-700 bg-[#131316] px-7 py-6 text-center shadow-2xl">
                <IconSpinner size={24} className="text-zinc-200" />
                <div className="mt-3 text-sm font-semibold text-zinc-100">
                  Predicting first glance…
                </div>
                <p className="mt-1 max-w-xs text-xs text-zinc-400">
                  {!isDemo && modelState.status === 'loading'
                    ? `Finishing local model download (${Math.round(modelState.fraction * 100)}%) then running Foveacast V3 in your browser.`
                    : 'Computing bottom-up visual saliency, element shares, and approximate scanpath.'}
                </p>
                {lockedBet?.lockedAt && (
                  <span className="mt-3 rounded-full bg-zinc-900 px-2.5 py-0.5 text-xs text-zinc-300">
                    Bet sealed at <span className="font-mono">{formatTimeShort(lockedBet.lockedAt)}</span>
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Inline hint when user clicks within 24px of an existing spot */}
        {!isLocked && distanceHint && (
          <p
            role="status"
            data-testid="bet-distance-hint"
            className="mx-auto mt-2.5 max-w-[820px] rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200"
          >
            {distanceHint}
          </p>
        )}

        {/* Bottom Action Bar */}
        <div className="mx-auto mt-3 flex max-w-[820px] flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onBackToCapture}
              disabled={computing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
            >
              <IconArrowLeft size={14} />
              <span>Capture</span>
            </button>

            <div className="flex items-center gap-1.5 px-1 text-xs">
              {[1, 2, 3].map((num) => {
                const pt = displayClicks[num - 1];
                return (
                  <span
                    key={num}
                    className={`rounded-lg px-2.5 py-1 ${
                      pt
                        ? 'bg-sky-500/15 font-medium text-sky-300'
                        : 'bg-[#1a1a1f] text-zinc-500'
                    }`}
                  >
                    Spot {num}
                  </span>
                );
              })}
            </div>

            {!isLocked && displayClicks.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={computing}
                  onClick={() => {
                    setDistanceHint(null);
                    setClicks((prev) => prev.slice(0, -1));
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 px-2.5 py-2 text-xs text-zinc-300 hover:bg-zinc-800"
                >
                  <IconUndo size={13} />
                  <span>Undo</span>
                </button>
                <button
                  type="button"
                  disabled={computing}
                  onClick={() => {
                    setDistanceHint(null);
                    setClicks([]);
                  }}
                  className="rounded-lg px-2 py-2 text-xs text-zinc-400 hover:text-zinc-200"
                >
                  Clear
                </button>
              </>
            )}
          </div>

          {isLocked ? (
            <button
              type="button"
              onClick={onGoToReveal}
              disabled={computing}
              className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-400"
            >
              <span>View Reveal</span>
              <IconArrowRight size={15} />
            </button>
          ) : (
            <button
              type="button"
              data-testid="lock-bet-btn"
              disabled={clicks.length !== 3 || computing}
              onClick={() => onLockAndPerceive(clicks)}
              className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <IconLock size={15} />
              <span>
                {clicks.length < 3
                  ? `Place ${3 - clicks.length} more spot${3 - clicks.length === 1 ? '' : 's'}`
                  : 'Lock my bet'}
              </span>
            </button>
          )}
        </div>

        {/* Keyboard-accessible alternative */}
        {!isLocked && !computing && clicks.length < 3 && aboveFoldEls.length > 0 && (
          <details className="mx-auto mt-3 max-w-[820px] border-t border-zinc-800/70 pt-2.5 text-xs text-zinc-400">
            <summary className="cursor-pointer select-none text-xs text-zinc-500 hover:text-zinc-300">
              Keyboard access: pick gaze spot #{clicks.length + 1} by element
            </summary>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {aboveFoldEls.map((el) => (
                <button
                  key={el.id}
                  type="button"
                  onClick={() => handleKeyboardPick(el)}
                  className="rounded-lg bg-[#1a1a1f] px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
                >
                  {formatRole(el.role)}
                  {el.text ? `: ${el.text.slice(0, 26)}` : ''}
                </button>
              ))}
            </div>
          </details>
        )}
      </div>
    </div>
  );
}
