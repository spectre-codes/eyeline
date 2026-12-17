'use client';
import { useEffect, useRef } from 'react';
import type { BetResult, Click, El, Perception, Shot } from '@/lib/contracts';
import { heatmapRGBA } from '@/lib/engine/perceive';

export type HeatmapCanvasProps = {
  shot: Shot;
  perception?: Perception | null;
  elements?: El[];
  ctaElId?: string;
  showHeatmap?: boolean;
  heatmapOpacity?: number;
  showScanpath?: boolean;
  animateScanpath?: boolean;
  showElements?: boolean;
  highlightedElId?: string | null;
  betClicks?: Click[];
  betResult?: BetResult | null;
  showBetMarkers?: boolean;
  onSelectElement?: (elId: string) => void;
  className?: string;
  imgAlt?: string;
};

const ROLE_SHORT: Record<string, string> = {
  headline: 'Headline',
  subheadline: 'Subheadline',
  cta_primary: 'Primary CTA',
  cta_secondary: 'Secondary CTA',
  nav: 'Nav',
  logo: 'Logo',
  hero_media: 'Hero media',
  social_proof: 'Social proof',
  price: 'Price',
  form: 'Form',
  body_text: 'Body',
  other: 'Block',
};

export function formatRole(role: string): string {
  return ROLE_SHORT[role] ?? role;
}

/** Perceptually uniform Inferno legend bar matching lib/engine/perceive.ts anchor stops. */
export function InfernoLegend({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-center gap-2 text-[11px] text-zinc-400 ${className}`}>
      <span>Low</span>
      <div
        className="h-2 w-24 rounded-full border border-white/10"
        style={{
          background:
            'linear-gradient(90deg, rgb(0,0,4) 0%, rgb(31,12,72) 14%, rgb(85,15,109) 28%, rgb(136,34,106) 42%, rgb(186,54,85) 56%, rgb(227,89,51) 70%, rgb(249,140,10) 84%, rgb(252,255,164) 100%)',
        }}
        aria-label="Inferno attention scale from low to peak"
      />
      <span>Peak</span>
    </div>
  );
}

export function HeatmapCanvas({
  shot,
  perception,
  elements = [],
  ctaElId,
  showHeatmap = true,
  heatmapOpacity = 0.72,
  showScanpath = true,
  animateScanpath = false,
  showElements = false,
  highlightedElId = null,
  betClicks = [],
  betResult = null,
  showBetMarkers = false,
  onSelectElement,
  className = '',
  imgAlt = 'Captured landing page',
}: HeatmapCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !perception || !showHeatmap) return;
    canvas.width = perception.mapW;
    canvas.height = perception.mapH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rgba = heatmapRGBA(perception.map);
    const imgData = ctx.createImageData(perception.mapW, perception.mapH);
    imgData.data.set(rgba);
    ctx.putImageData(imgData, 0, 0);
  }, [perception, showHeatmap]);

  const scaleUnit = Math.max(shot.width, shot.height) / 1440;
  const rModel = Math.max(12, Math.round(18 * scaleUnit));
  const rBet = Math.max(12, Math.round(17 * scaleUnit));
  const strokeW = Math.max(1.8, 2.5 * scaleUnit);

  const scanpath = perception?.scanpath ?? [];
  const firstThree = scanpath.slice(0, 3);
  const pathPoints = scanpath.map((pt) => `${pt.x},${pt.y}`).join(' ');
  const firstThreePoints = firstThree.map((pt) => `${pt.x},${pt.y}`).join(' ');

  return (
    <div
      className={`relative w-full overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950 select-none ${className}`}
      style={{ aspectRatio: `${shot.width} / ${shot.height}` }}
    >
      {/* Base screenshot */}
      <img
        src={shot.dataUrl}
        alt={imgAlt}
        draggable={false}
        className="block h-full w-full object-contain"
      />

      {/* Perceptual Inferno heatmap overlay */}
      {perception && showHeatmap && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full transition-opacity duration-150"
          style={{ opacity: heatmapOpacity }}
        />
      )}

      {/* Vector overlay: elements, scanpath, founder bet markers */}
      <svg
        viewBox={`0 0 ${shot.width} ${shot.height}`}
        className="pointer-events-none absolute inset-0 h-full w-full"
        aria-hidden="true"
      >
        {/* Element boxes (all when showElements is true, or single highlighted element on hover) */}
        {(showElements || highlightedElId) &&
          elements.map((el) => {
            const isHighlighted = highlightedElId === el.id;
            const isCta = ctaElId === el.id;
            if (!showElements && !isHighlighted) return null;
            const [x, y, w, h] = el.bbox;
            if (y > shot.height || x > shot.width || w < 2 || h < 2) return null;
            return (
              <g
                key={el.id}
                className={onSelectElement ? 'pointer-events-auto cursor-pointer' : ''}
                onClick={onSelectElement ? () => onSelectElement(el.id) : undefined}
              >
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx={Math.max(2, 4 * scaleUnit)}
                  fill={
                    isHighlighted
                      ? 'rgba(245, 158, 11, 0.18)'
                      : isCta
                        ? 'rgba(245, 158, 11, 0.12)'
                        : 'rgba(255, 255, 255, 0.03)'
                  }
                  stroke={isHighlighted || isCta ? '#f59e0b' : 'rgba(255, 255, 255, 0.45)'}
                  strokeWidth={isHighlighted || isCta ? strokeW * 1.15 : strokeW * 0.65}
                  strokeDasharray={!isHighlighted && !isCta ? `${6 * scaleUnit} ${4 * scaleUnit}` : undefined}
                />
                {(isHighlighted || isCta) && (
                  <g>
                    <rect
                      x={x}
                      y={Math.max(0, y - Math.round(24 * scaleUnit))}
                      width={Math.max(76 * scaleUnit, (formatRole(el.role).length + (isCta ? 6 : 0)) * 9 * scaleUnit)}
                      height={Math.round(22 * scaleUnit)}
                      rx={3 * scaleUnit}
                      fill={isCta ? '#f59e0b' : '#18181b'}
                      stroke={isCta ? '#f59e0b' : 'rgba(255,255,255,0.2)'}
                      strokeWidth={scaleUnit}
                    />
                    <text
                      x={x + 6 * scaleUnit}
                      y={Math.max(15 * scaleUnit, y - 8 * scaleUnit)}
                      fill={isCta ? '#09090b' : '#fafafa'}
                      fontSize={Math.max(10, Math.round(12 * scaleUnit))}
                      fontWeight="600"
                      fontFamily="Inter, system-ui, sans-serif"
                    >
                      {isCta ? `CTA · ${formatRole(el.role)}` : formatRole(el.role)}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

        {/* Model predicted fixation scanpath */}
        {showScanpath && scanpath.length > 0 && (
          <g>
            {/* Full subtle line through 1..5 */}
            {scanpath.length > 1 && (
              <polyline
                points={pathPoints}
                fill="none"
                stroke="rgba(251, 191, 36, 0.35)"
                strokeWidth={strokeW}
                strokeDasharray={`${6 * scaleUnit} ${5 * scaleUnit}`}
              />
            )}
            {/* Primary 1->2->3 line (animated once on reveal) */}
            {firstThree.length > 1 && (
              <polyline
                points={firstThreePoints}
                fill="none"
                stroke="#fbbf24"
                strokeWidth={strokeW * 1.25}
                strokeLinecap="round"
                strokeLinejoin="round"
                className={animateScanpath ? 'eyeline-scanpath-line' : ''}
              />
            )}

            {/* Fixation circles */}
            {scanpath.map((pt, idx) => {
              const isTop3 = pt.order <= 3;
              const radius = isTop3 ? rModel : Math.round(rModel * 0.72);
              return (
                <g
                  key={`fix-${pt.order}`}
                  className={animateScanpath ? 'eyeline-scanpath-node' : ''}
                  style={animateScanpath ? { animationDelay: `${idx * 180 + 120}ms` } : undefined}
                >
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={radius + strokeW}
                    fill="rgba(9, 9, 11, 0.65)"
                  />
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={radius}
                    fill={isTop3 ? '#f59e0b' : '#27272a'}
                    stroke={isTop3 ? '#fef3c7' : '#fbbf24'}
                    strokeWidth={strokeW * 0.85}
                  />
                  <text
                    x={pt.x}
                    y={pt.y}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill={isTop3 ? '#09090b' : '#fde68a'}
                    fontSize={Math.max(10, Math.round((isTop3 ? 14 : 11) * scaleUnit))}
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {pt.order}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {/* Founder's blind bet markers (distinct diamond shape + sky color) */}
        {showBetMarkers &&
          betClicks.map((click, idx) => {
            const hit = betResult?.hits?.[idx];
            const d = rBet * 1.15;
            const points = `${click.x},${click.y - d} ${click.x + d},${click.y} ${click.x},${click.y + d} ${click.x - d},${click.y}`;
            return (
              <g key={`bet-${click.order}`}>
                <polygon
                  points={points}
                  fill="#0ea5e9"
                  stroke={hit === true ? '#a7f3d0' : hit === false ? '#fecdd3' : '#e0f2fe'}
                  strokeWidth={strokeW * 1.1}
                />
                <text
                  x={click.x}
                  y={click.y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="#09090b"
                  fontSize={Math.max(10, Math.round(13 * scaleUnit))}
                  fontWeight="800"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {click.order}
                </text>
              </g>
            );
          })}
      </svg>
    </div>
  );
}
