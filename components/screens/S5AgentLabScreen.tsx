'use client';
import { useState } from 'react';
import type {
  AgentResult,
  AgentStep,
  El,
  Metric,
  RunSource,
  Variant,
} from '@/lib/contracts';
import { OP_LABELS } from '@/lib/contracts';
import { formatRole } from '../HeatmapCanvas';
import {
  IconAlert,
  IconArrowRight,
  IconCheck,
  IconCpu,
  IconEye,
  IconFlask,
  IconLock,
  IconMonitor,
  IconShield,
  IconSpark,
  IconSpinner,
  IconTerminal,
  IconX,
} from '../Icons';

export type S5AgentLabScreenProps = {
  source: RunSource;
  isDemo: boolean;
  running: boolean;
  steps: AgentStep[];
  agentResult: AgentResult | null;
  previewAgent?: AgentResult | null;
  baselineMetrics: Metric[];
  elements: El[];
  hideSubtitle?: boolean;
  onSkipDemoReplay?: () => void;
  onContinueToReview: () => void;
};

function toolIcon(tool: string) {
  if (tool.startsWith('llm.')) return <IconSpark size={13} className="text-zinc-300" />;
  if (tool.startsWith('rules.')) return <IconCpu size={13} className="text-zinc-400" />;
  if (tool.startsWith('guardrails.')) return <IconShield size={13} className="text-rose-400" />;
  if (tool.startsWith('browser.')) return <IconMonitor size={13} className="text-zinc-300" />;
  if (tool.startsWith('model.')) return <IconEye size={13} className="text-zinc-300" />;
  if (tool.startsWith('agent.')) return <IconFlask size={13} className="text-emerald-400" />;
  return <IconTerminal size={13} className="text-zinc-400" />;
}

export function S5AgentLabScreen({
  source,
  isDemo,
  running,
  steps,
  agentResult,
  previewAgent,
  baselineMetrics,
  elements,
  hideSubtitle = false,
  onSkipDemoReplay,
  onContinueToReview,
}: S5AgentLabScreenProps) {
  const [zoomVariant, setZoomVariant] = useState<Variant | null>(null);

  const metricById = new Map(baselineMetrics.map((m) => [m.id, m]));
  const elById = new Map(elements.map((e) => [e.id, e]));

  // Progressive streaming reveal during demo replay
  const effectiveAgent = agentResult ?? previewAgent ?? null;
  const hasDiagnosed = Boolean(
    agentResult || steps.some((s) => s.tool === 'rules.diagnose' || s.tool === 'llm.diagnose'),
  );
  const hasGuarded = Boolean(
    agentResult || steps.some((s) => s.tool.startsWith('guardrails.')),
  );
  const renderCount = agentResult
    ? 99
    : steps.filter((s) => s.tool === 'browser.render').length;
  const hasReflected = Boolean(
    agentResult || steps.some((s) => s.tool === 'rules.reflect' || s.tool === 'llm.reflect'),
  );

  const hypotheses = hasDiagnosed
    ? (effectiveAgent?.hypotheses ?? []).filter((h) => hasReflected || !h.id.startsWith('r'))
    : [];
  const visibleVariants = hasGuarded
    ? (effectiveAgent?.variants ?? []).filter((v) => {
        if (agentResult) return true;
        const hypId = effectiveAgent?.variantHypothesis[v.id] ?? '';
        return hasReflected || !hypId.startsWith('r');
      })
    : [];
  const variants = visibleVariants.map((v) => {
    if (agentResult || v.status === 'rejected') return v;
    const hypId = effectiveAgent?.variantHypothesis[v.id] ?? '';
    const needsRound2Render = hypId.startsWith('r');
    const isRendered = needsRound2Render ? renderCount >= 2 : renderCount >= 1;
    return isRendered ? v : { ...v, shot: undefined };
  });
  const rejectedCount = variants.filter((v) => v.status === 'rejected').length;
  const okCount = variants.filter((v) => v.status === 'ok').length;

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 lg:px-6">
      {/* Header (max one small neutral status pill) */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="mb-1.5 flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900 px-2.5 py-0.5 text-xs text-zinc-400">
              {running ? (
                <>
                  <IconSpinner size={11} className="text-zinc-300" />
                  <span>Agent running…</span>
                </>
              ) : (
                <>
                  <IconCheck size={11} className="text-emerald-400" />
                  <span>
                    Agent complete · {agentResult?.rounds ?? 1} round{(agentResult?.rounds ?? 1) > 1 ? 's' : ''}
                    {agentResult?.mode === 'offline' ? ' · Offline rules (0 tokens)' : ''}
                    {agentResult?.replay ? ` · Recorded ${agentResult.replay.recordedAt.slice(0, 16).replace('T', ' ')} UTC (replay, no live calls)` : ''}
                  </span>
                </>
              )}
            </span>
          </div>
          <h1 className="text-xl font-semibold text-zinc-100">Agent Lab</h1>
          {!hideSubtitle && (
            <p className="mt-0.5 text-xs text-zinc-400">
              Hypotheses grounded in your metrics, filtered by WCAG/brand/copy guardrails, and {isDemo ? 'replayed from a recorded run' : 'rendered live'}. Variant scores stay locked until Double-Blind Review.
            </p>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          {running && isDemo && onSkipDemoReplay && (
            <button
              type="button"
              onClick={onSkipDemoReplay}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
            >
              Skip replay animation
            </button>
          )}
          <button
            type="button"
            data-testid="start-review-btn"
            disabled={running || !agentResult}
            onClick={onContinueToReview}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <span>Start Double-Blind Review</span>
            <IconArrowRight size={15} />
          </button>
        </div>
      </div>

      {/* Upload mode explicit banner */}
      {source === 'upload' && (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-zinc-800 bg-[#131316] px-4 py-3 text-xs text-zinc-300">
          <IconAlert size={16} className="mt-0.5 shrink-0 text-zinc-400" />
          <div>
            <strong className="font-semibold text-zinc-100">Live variant rendering needs a URL. Here is the CSS patch to try.</strong>
            <span className="ml-1.5 text-zinc-400">
              Uploaded screenshots stay 100% local, so variants are generated as guarded CSS rules rather than live page screenshots.
            </span>
          </div>
        </div>
      )}

      {/* Main Stitch-style layout: Left sticky Agent Log Drawer (4 cols) | Center Hypotheses + Bottom Variant Tiles (8 cols) */}
      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* Left: Always-visible sticky Agent Log Drawer (max-height = viewport, no empty column) */}
        <aside className="flex flex-col rounded-xl border border-zinc-800 bg-[#131316] lg:sticky lg:top-[68px] lg:col-span-4 lg:max-h-[calc(100vh-84px)]">
          <div className="flex shrink-0 items-center justify-between border-b border-zinc-800/80 px-4 py-3">
            <div className="flex items-center gap-2">
              <IconTerminal size={14} className="text-zinc-400" />
              <h2 className="text-xs font-medium text-zinc-200">Agent log</h2>
            </div>
            <span className="text-xs text-zinc-500">
              <span className="font-mono">{steps.length}</span> step{steps.length === 1 ? '' : 's'}
            </span>
          </div>

          <div
            data-testid="agent-log-drawer"
            className="eyeline-scroll flex-1 divide-y divide-zinc-800/60 overflow-y-auto"
          >
            {steps.length === 0 && running && (
              <div className="flex items-center gap-2.5 p-4 text-xs text-zinc-400">
                <IconSpinner size={14} className="text-zinc-300" />
                <span>Diagnosing baseline attention metrics…</span>
              </div>
            )}

            {steps.map((s, idx) => {
              const totalTokens = (s.tokensIn ?? 0) + (s.tokensOut ?? 0);
              const isGuardFail = s.tool.startsWith('guardrails.') && s.summary.includes('rejected');
              return (
                <div key={`${s.tool}-${idx}`} className="px-4 py-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-mono font-medium text-zinc-200">
                      <span className="flex h-5 w-5 items-center justify-center rounded-md bg-[#1a1a1f]">
                        {toolIcon(s.tool)}
                      </span>
                      <span>{s.tool}</span>
                    </div>
                    <div className="flex items-center gap-2 font-mono text-[11px] text-zinc-500">
                      {totalTokens > 0 && (
                        <span className="rounded bg-[#1a1a1f] px-1.5 py-0.5 text-zinc-300">
                          {totalTokens} tok
                        </span>
                      )}
                      <span>{s.ms} ms</span>
                    </div>
                  </div>
                  <p className={`mt-1.5 leading-relaxed ${isGuardFail ? 'text-rose-300' : 'text-zinc-400'}`}>
                    {s.summary}
                  </p>
                  {s.model && (
                    <div className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-[#1a1a1f] px-2 py-0.5 text-xs text-zinc-300">
                      <span>model:</span>
                      <span className="font-mono">{s.model}</span>
                      {s.tokensIn !== undefined && s.tokensOut !== undefined && (
                        <span className="font-mono text-zinc-500">
                          ({s.tokensIn} in / {s.tokensOut} out)
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {running && steps.length > 0 && (
              <div className="flex items-center gap-2 px-4 py-3 text-xs text-zinc-300">
                <IconSpinner size={13} />
                <span>Executing next step…</span>
              </div>
            )}
          </div>
        </aside>

        {/* Right / Center: Hypotheses + Variant Tiles */}
        <div className="space-y-6 lg:col-span-8">
          {/* Hypotheses section */}
          <section aria-labelledby="hypotheses-heading">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="hypotheses-heading" className="text-xs font-medium text-zinc-400">
                Hypotheses (<span className="font-mono">{hypotheses.length}</span>)
              </h2>
              <span className="text-xs text-zinc-500">
                Every claim cites measured metrics (M1–M7)
              </span>
            </div>

            {hypotheses.length === 0 ? (
              <div className="grid gap-3 md:grid-cols-2">
                {[1, 2].map((n) => (
                  <div
                    key={n}
                    className="h-36 animate-pulse rounded-xl border border-zinc-800 bg-[#131316] p-4"
                  >
                    <div className="h-3 w-24 rounded bg-zinc-800" />
                    <div className="mt-3 h-3 w-full rounded bg-zinc-800/70" />
                    <div className="mt-2 h-3 w-4/5 rounded bg-zinc-800/70" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {hypotheses.map((h) => {
                  const isCopy = h.kind === 'copy';
                  return (
                    <article
                      key={h.id}
                      className="flex flex-col justify-between rounded-xl border border-zinc-800 bg-[#131316] p-4"
                    >
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-zinc-300">
                            Hypothesis {h.id.toUpperCase()}
                          </span>
                          {/* Delete zero-information "Attention" badge: tag ONLY Copy */}
                          {isCopy && (
                            <span className="rounded-md bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-300">
                              Copy
                            </span>
                          )}
                        </div>

                        <p className="mt-2 text-xs leading-relaxed text-zinc-200">{h.claim}</p>

                        {/* Evidence metric chips (neutral sans + mono value) */}
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {h.evidenceMetricIds.map((mid) => {
                            const m = metricById.get(mid);
                            return (
                              <span
                                key={mid}
                                className="inline-flex items-center gap-1.5 rounded-md bg-[#1a1a1f] px-2 py-0.5 text-xs text-zinc-300"
                              >
                                <span className="font-medium text-zinc-200">{mid}</span>
                                {m && (
                                  <span className="text-zinc-400">
                                    {m.label.split('(')[0].trim()}{' '}
                                    <span className="font-mono text-zinc-200">
                                      {m.value}
                                      {m.unit && !m.unit.startsWith('of') ? m.unit : ''}
                                    </span>
                                  </span>
                                )}
                              </span>
                            );
                          })}
                        </div>
                      </div>

                      {/* Plain-words operations list */}
                      <div className="mt-3.5 border-t border-zinc-800/80 pt-3">
                        <ul className="space-y-1 text-xs text-zinc-400">
                          {h.ops.map((op, i) => {
                            const target = elById.get(op.targetElId);
                            return (
                              <li key={`${op.opId}-${i}`} className="flex items-start gap-1.5">
                                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-zinc-500" />
                                <span>
                                  <span className="text-zinc-200">{OP_LABELS[op.opId]}</span>
                                  {target && (
                                    <span className="text-zinc-500">
                                      {' '}
                                      ({formatRole(target.role)}
                                      {target.text ? `: "${target.text.slice(0, 22)}"` : ''})
                                    </span>
                                  )}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                        {isCopy && (
                          <p className="mt-2 text-xs text-zinc-400">
                            Checked for page grounding, length, and manipulative wording — never scored by the pixel attention model.
                          </p>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Bottom: Variant Tiles (scores strictly hidden!) */}
          <section aria-labelledby="variants-heading">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <h2 id="variants-heading" className="text-xs font-medium text-zinc-400">
                  Guarded variants (<span className="font-mono">{variants.length}</span>)
                </h2>
                {variants.length > 0 && (
                  <span className="text-xs text-zinc-500">
                    <span className="font-mono">{okCount}</span> passed ·{' '}
                    <span className="font-mono">{rejectedCount}</span> rejected by guardrail
                  </span>
                )}
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-2.5 py-0.5 text-xs text-zinc-400">
                <IconLock size={11} className="text-zinc-400" />
                Scores hidden until your review
              </span>
            </div>

            {variants.length === 0 ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {[1, 2, 3].map((n) => (
                  <div
                    key={n}
                    className="flex flex-col items-center justify-center rounded-xl border border-zinc-800 bg-[#131316] p-8 text-center"
                  >
                    <IconSpinner size={20} className="text-zinc-300" />
                    <span className="mt-2.5 text-xs text-zinc-400">Building &amp; checking variant…</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {variants.map((v) => {
                  const isRejected = v.status === 'rejected';
                  const isRenderFailed = v.status === 'render_failed';
                  const hypId = effectiveAgent?.variantHypothesis[v.id];
                  const hyp = hypotheses.find((h) => h.id === hypId);
                  const isCopy = hyp?.kind === 'copy';
                  const awaitingRender = running && !isRejected && !v.shot && source !== 'upload';

                  return (
                    <div
                      key={v.id}
                      data-testid={`variant-tile-${v.id}`}
                      className={`flex flex-col overflow-hidden rounded-xl border ${
                        isRejected
                          ? 'border-rose-500/35 bg-rose-950/10 sm:col-span-2'
                          : 'border-zinc-800 bg-[#131316]'
                      }`}
                    >
                      {/* Variant header */}
                      <div className="flex items-center justify-between gap-2 border-b border-zinc-800/80 px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-zinc-100">
                            Variant {v.id.toUpperCase()}
                          </span>
                          {isCopy && (
                            <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-xs font-medium text-sky-300">
                              Copy
                            </span>
                          )}
                        </div>

                        {isRejected ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-300">
                            <IconShield size={11} />
                            Rejected by guardrail
                          </span>
                        ) : isRenderFailed ? (
                          <span className="rounded-md bg-zinc-900 px-2 py-0.5 text-xs text-zinc-400">
                            CSS patch only
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md bg-[#1a1a1f] px-2 py-0.5 text-xs text-zinc-400">
                            <IconLock size={10} />
                            Score hidden
                          </span>
                        )}
                      </div>

                      {/* Preview body */}
                      {isRejected ? (
                        <div className="flex flex-1 flex-col justify-between p-4">
                          <div className="rounded-lg bg-rose-950/35 p-3">
                            <div className="text-xs font-medium text-rose-300">
                              Blocked before rendering
                            </div>
                            <ul className="mt-1.5 space-y-1 text-xs text-rose-200/90">
                              {v.reasons.map((r, i) => (
                                <li key={i} className="flex items-start gap-1.5">
                                  <IconX size={13} className="mt-0.5 shrink-0 text-rose-400" />
                                  <span>{r}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                          <div className="mt-3 text-xs text-zinc-400">
                            Proposed ops: {v.ops.map((o) => OP_LABELS[o.opId]).join(' · ')}
                          </div>
                        </div>
                      ) : awaitingRender ? (
                        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                          <IconSpinner size={20} className="text-zinc-300" />
                          <span className="mt-2.5 text-xs text-zinc-400">
                            {isDemo ? `Replaying the recorded render of variant ${v.id.toUpperCase()}…` : `Rendering variant ${v.id.toUpperCase()} on the live page…`}
                          </span>
                        </div>
                      ) : v.shot ? (
                        <div className="flex flex-1 flex-col">
                          <button
                            type="button"
                            onClick={() => setZoomVariant(v)}
                            className="group relative aspect-[16/10] w-full overflow-hidden border-b border-zinc-800/80 bg-zinc-950 text-left"
                            title="Click to inspect full screenshot"
                          >
                            <img
                              src={v.shot.dataUrl}
                              alt={`Rendered variant ${v.id}`}
                              className="h-full w-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.015]"
                            />
                            <span className="absolute right-2 bottom-2 rounded-md bg-zinc-950/85 px-2 py-0.5 text-xs text-zinc-300 opacity-0 transition-opacity group-hover:opacity-100">
                              Click to inspect
                            </span>
                          </button>
                          <div className="p-3.5 text-xs text-zinc-300">
                            <ul className="space-y-1">
                              {v.ops.map((o, i) => (
                                <li key={`${o.opId}-${i}`} className="flex items-center gap-1.5">
                                  <span className="h-1 w-1 rounded-full bg-zinc-500" />
                                  <span>{OP_LABELS[o.opId]}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-1 flex-col justify-between p-4">
                          <div className="space-y-2">
                            <div className="text-xs font-medium text-zinc-200">
                              {v.ops.map((o) => OP_LABELS[o.opId]).join(' + ')}
                            </div>
                            {v.css && (
                              <pre className="eyeline-scroll max-h-36 overflow-auto rounded-lg bg-[#1a1a1f] p-3 font-mono text-[11px] text-zinc-300">
                                {v.css}
                              </pre>
                            )}
                            {v.textChanges.length > 0 && (
                              <div className="space-y-1.5 rounded-lg bg-[#1a1a1f] p-3 text-xs">
                                {v.textChanges.map((tc, i) => (
                                  <div key={i}>
                                    <div className="text-zinc-500 line-through">{tc.from}</div>
                                    <div className="text-emerald-300">{tc.to}</div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Lightbox zoom modal */}
      {zoomVariant?.shot && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Variant ${zoomVariant.id} preview`}
          onClick={() => setZoomVariant(null)}
        >
          <div
            className="max-h-[92vh] w-full max-w-5xl overflow-hidden rounded-xl border border-zinc-700 bg-[#131316]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold text-zinc-100">
                  Variant {zoomVariant.id.toUpperCase()}
                </span>
                <span className="text-zinc-400">
                  {zoomVariant.ops.map((o) => OP_LABELS[o.opId]).join(' · ')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setZoomVariant(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                aria-label="Close preview"
              >
                <IconX size={16} />
              </button>
            </div>
            <div className="p-3">
              <img
                src={zoomVariant.shot.dataUrl}
                alt={`Variant ${zoomVariant.id} full screenshot`}
                className="max-h-[78vh] w-full rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
