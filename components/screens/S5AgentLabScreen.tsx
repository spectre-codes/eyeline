'use client';
import { useState } from 'react';
import {
  METRIC,
  OP_LABELS,
  type AgentResult,
  type AgentStep,
  type DemoRun,
  type El,
  type Metric,
  type Perception,
  type RunSource,
  type VariantWithChecks,
} from '@/lib/contracts';
import { formatSharePct } from '@/lib/engine/ctaStats';
import { getVerificationSummary, OP_TRADEOFFS } from '@/lib/engine/insights';
import {
  formatBlockDetail,
  formatFairShare,
  formatIsoInText,
  formatRecordedAt,
  summarizeGuardChecks,
  summarizeOpLabels,
} from '../format';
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
  baselinePerception?: Perception;
  baselineMetrics: Metric[];
  ctaElId?: string;
  elements: El[];
  hideSubtitle?: boolean;
  recordedSets?: DemoRun['recordedSets'];
  recordedSetMode?: 'llm' | 'offline';
  reviewLocked?: boolean;
  onSwitchRecordedSet?: (mode: 'llm' | 'offline') => void;
  onSkipDemoReplay?: () => void;
  onOpenRedTeam?: () => void;
  onContinueToReview: () => void;
};

function toolIcon(tool: string) {
  if (tool.startsWith('llm.')) return <IconSpark size={13} className="text-zinc-300" />;
  if (tool.startsWith('rules.')) return <IconCpu size={13} className="text-zinc-400" />;
  if (tool.startsWith('guardrails.')) return <IconShield size={13} className="text-rose-400" />;
  if (tool.startsWith('claims.')) return <IconCheck size={13} className="text-zinc-300" />;
  if (tool.startsWith('browser.')) return <IconMonitor size={13} className="text-zinc-300" />;
  if (tool.startsWith('model.')) return <IconEye size={13} className="text-zinc-300" />;
  if (tool.startsWith('agent.')) return <IconFlask size={13} className="text-emerald-400" />;
  return <IconTerminal size={13} className="text-zinc-400" />;
}

const CLAIM_CORRECTION_RE =
  /([^\s,;:(]+(?:\s*(?:px|pp|%|:1|×))?\s*(?:→|->)\s*[^\s,;:(]+(?:\s*(?:px|pp|%|:1|×))?(?:\s*\(M[1-7]\))?)/g;

function renderClaimsSummary(summary: string) {
  const formatted = formatIsoInText(summary);
  const parts = formatted.split(CLAIM_CORRECTION_RE);
  if (parts.length <= 1) return formatted;
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <span
        key={i}
        className="mx-0.5 inline-block rounded bg-[#1a1a1f] px-1.5 py-0.5 font-mono text-[11px] text-zinc-200"
      >
        {part.replace(/\s*->\s*/g, ' → ')}
      </span>
    ) : (
      <span key={i}>{part}</span>
    ),
  );
}

function GuardCheckStrip({ variant }: { variant: VariantWithChecks }) {
  const chips = summarizeGuardChecks(variant);
  if (!chips.length) return null;
  return (
    <div
      data-testid={`guard-checks-${variant.id}`}
      className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-zinc-800/70 bg-[#101014] px-3.5 py-2 text-[11px]"
    >
      {chips.map((c, idx) => (
        <span key={`${c.label}-${idx}`} className="inline-flex items-center gap-1" title={c.title}>
          <span
            className={
              c.result === 'fail'
                ? 'font-medium text-rose-300'
                : c.result === 'pass'
                  ? 'text-zinc-300'
                  : 'text-zinc-500'
            }
          >
            {c.label}{' '}
            {c.result === 'pass' ? (
              <span className="text-emerald-400">✓</span>
            ) : c.result === 'fail' ? (
              <span className="text-rose-400">✗</span>
            ) : (
              <span className="text-zinc-600">n/a</span>
            )}
          </span>
          {idx < chips.length - 1 && <span className="text-zinc-700">·</span>}
        </span>
      ))}
    </div>
  );
}

export function S5AgentLabScreen({
  source,
  isDemo,
  running,
  steps,
  agentResult,
  previewAgent,
  baselinePerception,
  baselineMetrics,
  ctaElId,
  elements,
  hideSubtitle = false,
  recordedSets,
  recordedSetMode = 'llm',
  reviewLocked = false,
  onSwitchRecordedSet,
  onSkipDemoReplay,
  onOpenRedTeam,
  onContinueToReview,
}: S5AgentLabScreenProps) {
  const [zoomVariant, setZoomVariant] = useState<VariantWithChecks | null>(null);

  const metricById = new Map(baselineMetrics.map((m) => [m.id, m]));
  const elById = new Map(elements.map((e) => [e.id, e]));
  const ctaShareRow = ctaElId
    ? baselinePerception?.elShares.find((s) => s.id === ctaElId)
    : undefined;

  // Progressive streaming reveal during demo replay
  const effectiveAgent = agentResult ?? previewAgent ?? null;
  const isHealthy = Boolean(agentResult && agentResult.outcome === 'healthy');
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
  const visibleVariants: VariantWithChecks[] = hasGuarded
    ? (effectiveAgent?.variants ?? []).filter((v) => {
        if (agentResult) return true;
        const hypId = effectiveAgent?.variantHypothesis[v.id] ?? '';
        return hasReflected || !hypId.startsWith('r');
      })
    : [];
  const variants: VariantWithChecks[] = visibleVariants.map((v) => {
    if (agentResult || v.status === 'rejected') return v;
    const hypId = effectiveAgent?.variantHypothesis[v.id] ?? '';
    const needsRound2Render = hypId.startsWith('r');
    const isRendered = needsRound2Render ? renderCount >= 2 : renderCount >= 1;
    return isRendered ? v : { ...v, shot: undefined };
  });
  const rejectedCount = variants.filter((v) => v.status === 'rejected').length;
  const activeReplay = agentResult?.replay ?? previewAgent?.replay ?? null;
  const hasDualRecordedSets = Boolean(recordedSets?.llm && recordedSets?.offline && onSwitchRecordedSet);
  const displayedStopReason = reviewLocked
    ? (agentResult?.stopReason ?? agentResult?.stopReasonBlind)
    : (agentResult?.stopReasonBlind ?? agentResult?.stopReason);

  const guardrailSummaryLabel =
    rejectedCount > 0
      ? `${rejectedCount} rejected by guardrails`
      : variants.length > 0
        ? 'All variants passed guardrails'
        : '';

  const verificationSummary = effectiveAgent
    ? getVerificationSummary(effectiveAgent)
    : null;

  return (
    <div className="mx-auto w-full max-w-[1440px] min-w-0 overflow-x-hidden px-4 py-6 lg:px-6">
      {/* Header (max one small neutral status pill + optional recordedSets toggle) */}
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
                    {isHealthy && (agentResult?.rounds ?? 0) === 0 ? (
                      'Agent complete · Healthy baseline (0 tokens)'
                    ) : (
                      <>
                        Agent complete · {agentResult?.rounds ?? 0} round{(agentResult?.rounds ?? 0) === 1 ? '' : 's'}
                        {agentResult?.llmModels && agentResult.llmModels.length > 0
                          ? ` · Groq ${agentResult.llmModels[0]}`
                          : ' · Offline rules (0 tokens)'}
                      </>
                    )}
                  </span>
                </>
              )}
            </span>
          </div>
          <h1 className="text-xl font-semibold text-zinc-100">Agent Lab</h1>
          {!hideSubtitle && (
            <p className="mt-0.5 text-xs text-zinc-400">
              {isHealthy && variants.length === 0
                ? 'Your CTA already clears the attention and contrast thresholds — no experiment needed.'
                : source === 'upload'
                  ? 'Hypotheses grounded in your metrics and filtered by WCAG/brand guardrails. Uploaded screenshots produce CSS patches without live page scoring.'
                  : `Hypotheses grounded in your metrics, filtered by WCAG/brand/copy guardrails, and ${isDemo ? 'replayed from a recorded run' : 'rendered live'}. Variant scores stay locked until Double-Blind Review.`}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Recorded run switcher (Groq LLM vs Offline rules fallback) */}
          {hasDualRecordedSets && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-zinc-400">Recorded with:</span>
              <div
                role="group"
                aria-label="Recorded run mode"
                data-testid="recorded-set-toggle"
                className="inline-flex rounded-lg bg-[#1a1a1f] p-0.5"
              >
                <button
                  type="button"
                  disabled={running || reviewLocked}
                  title={reviewLocked ? 'Review already sealed for this run' : 'Show recorded Groq LLM run'}
                  onClick={() => onSwitchRecordedSet?.('llm')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                    recordedSetMode === 'llm'
                      ? 'bg-amber-500/20 text-amber-200'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Groq LLM
                </button>
                <button
                  type="button"
                  disabled={running || reviewLocked}
                  title={reviewLocked ? 'Review already sealed for this run' : 'Show recorded deterministic offline rules run'}
                  onClick={() => onSwitchRecordedSet?.('offline')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                    recordedSetMode === 'offline'
                      ? 'bg-amber-500/20 text-amber-200'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Offline rules
                </button>
              </div>
            </div>
          )}

          {onOpenRedTeam && (
            <button
              type="button"
              data-testid="s5-redteam-btn"
              onClick={onOpenRedTeam}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:bg-zinc-800"
            >
              <IconShield size={13} className="text-zinc-300" />
              <span>Break EYELINE</span>
            </button>
          )}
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
            <span>{isHealthy ? 'Continue to Review' : 'Start Double-Blind Review'}</span>
            <IconArrowRight size={15} />
          </button>
        </div>
      </div>

      {/* Healthy outcome card OR blind stopReason summary strip (full stopReason revealed in S6/S7) */}
      {isHealthy && agentResult && (
        <div
          data-testid="healthy-outcome-card"
          className="mb-5 rounded-xl border border-emerald-500/30 bg-[#131316] p-5"
        >
          <div className="flex items-start gap-3">
            <IconCheck size={18} className="mt-0.5 shrink-0 text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">No changes recommended</h2>
              {displayedStopReason && (
                <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                  {displayedStopReason}
                </p>
              )}
              <p className="mt-1.5 text-xs text-zinc-400">
                Original CTA fair share:{' '}
                <span className="font-mono text-zinc-200">
                  {formatFairShare(agentResult.baselineFairShare)}
                </span>
                .{' '}
                {variants.length > 0
                  ? 'Any variants below are optional.'
                  : 'No experiment variants were generated; continue to log this decision.'}
              </p>
            </div>
          </div>
        </div>
      )}

      {!isHealthy && displayedStopReason && (
        <div
          data-testid="agent-stop-reason"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-zinc-800 bg-[#131316] px-4 py-3 text-xs text-zinc-300"
        >
          <IconFlask size={14} className="mt-0.5 shrink-0 text-emerald-400" />
          <span>
            <strong className="font-medium text-zinc-200">Agent summary:</strong> {displayedStopReason}
          </span>
        </div>
      )}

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

      {/* Main Stitch-style layout: Left sticky Agent Log Drawer | Center Hypotheses + Bottom Variant Tiles */}
      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* Left: Always-visible sticky Agent Log Drawer (expands cleanly when healthy with 0 variants) */}
        <aside
          className={`flex flex-col overflow-hidden rounded-xl border border-zinc-800 bg-[#131316] lg:sticky lg:top-[68px] lg:max-h-[calc(100vh-84px)] ${
            isHealthy && hypotheses.length === 0 && variants.length === 0
              ? 'lg:col-span-12'
              : 'lg:col-span-4'
          }`}
        >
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
            className="eyeline-scroll min-h-0 flex-1 divide-y divide-zinc-800/60 overflow-y-auto pb-5"
          >
            {/* First line when replaying a recorded run */}
            {activeReplay && (
              <div
                data-testid="agent-log-replay-note"
                className="bg-[#18181d] px-4 py-2.5 text-xs text-zinc-300"
              >
                Recorded run from{' '}
                <span className="font-mono text-zinc-100">{formatRecordedAt(activeReplay.recordedAt)}</span>, replayed, no live calls
              </div>
            )}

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
                <div key={`${s.tool}-${idx}`} className="px-4 py-2.5 text-xs">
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
                  <p className={`mt-1 break-words leading-relaxed ${isGuardFail ? 'text-rose-300' : 'text-zinc-400'}`}>
                    {s.tool.startsWith('claims.') ? renderClaimsSummary(s.summary) : formatIsoInText(s.summary)}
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

          {steps.length > 6 && (
            <div className="shrink-0 border-t border-zinc-800/80 bg-[#111114] px-4 py-2 text-[11px] text-zinc-500">
              Scroll inside log to read all <span className="font-mono text-zinc-400">{steps.length}</span> steps
            </div>
          )}
        </aside>

        {/* Right / Center: Hypotheses + Variant Tiles */}
        <div className="space-y-6 lg:col-span-8">
          {/* Hypotheses section */}
          {(!isHealthy || hypotheses.length > 0) && (
            <section aria-labelledby="hypotheses-heading">
              <div className="mb-3 flex items-center justify-between">
                <h2 id="hypotheses-heading" className="text-xs font-medium text-zinc-400">
                  Hypotheses (<span className="font-mono">{hypotheses.length}</span>)
                  {isHealthy ? ' · Optional' : ''}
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
                <div className="grid items-start gap-3 md:grid-cols-2">
                  {hypotheses.map((h) => {
                    const isCopy = h.kind === 'copy';
                    return (
                      <article
                        key={h.id}
                        className="flex flex-col rounded-xl border border-zinc-800 bg-[#131316] p-4"
                      >
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-zinc-300">
                              Hypothesis {h.id.toUpperCase()}
                            </span>
                            {isCopy && (
                              <span className="rounded-md bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-300">
                                Copy
                              </span>
                            )}
                          </div>

                          <p className="mt-2 text-xs leading-relaxed text-zinc-200">{h.claim}</p>

                          {/* Evidence metric chips formatted via ctaStats helpers */}
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {h.evidenceMetricIds.map((mid) => {
                              const m = metricById.get(mid);
                              const isM1 = mid === METRIC.cta_share;
                              const isShare =
                                isM1 || mid === METRIC.headline_share || mid === METRIC.leak_share;
                              const valLabel = isM1 && ctaShareRow
                                ? formatSharePct(ctaShareRow.share * 100)
                                : m
                                  ? isShare
                                    ? formatSharePct(m.value)
                                    : `${m.value}${
                                        m.unit && !m.unit.startsWith('of')
                                          ? m.unit === '%' || m.unit === ':1'
                                            ? m.unit
                                            : ` ${m.unit}`
                                          : ''
                                      }`
                                  : '';
                              const fairSuffix =
                                isM1 && effectiveAgent?.baselineFairShare !== undefined
                                  ? ` · ${formatFairShare(effectiveAgent.baselineFairShare)} fair share`
                                  : '';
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
                                        {valLabel}
                                        {fairSuffix}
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
                                        {formatBlockDetail(target) ? `: ${formatBlockDetail(target)}` : ''})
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
          )}

          {/* Bottom: Variant Tiles (scores strictly hidden!) */}
          {(!isHealthy || variants.length > 0) && (
            <section aria-labelledby="variants-heading" className="min-w-0">
              {/* Sleek single-row monochrome Verification Proof Strip */}
              {verificationSummary && (
                <div
                  data-testid="verification-proof-strip"
                  className="mb-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl border border-zinc-800 bg-[#131316] px-4 py-2.5 text-xs text-zinc-300"
                >
                  <IconShield size={13} className="shrink-0 text-zinc-400" />
                  <span>
                    Claims audited:{' '}
                    <span className="font-mono font-medium text-zinc-100">
                      {verificationSummary.claimsChecked}
                    </span>
                  </span>
                  <span className="text-zinc-700">·</span>
                  <span>
                    Auto-corrected:{' '}
                    <span className="font-mono font-medium text-zinc-100">
                      {verificationSummary.claimsCorrected}
                    </span>
                  </span>
                  <span className="text-zinc-700">·</span>
                  <span>
                    Guardrails:{' '}
                    <span className="font-mono font-medium text-zinc-100">
                      {verificationSummary.guardrailsChecked}
                    </span>{' '}
                    checked (
                    <span className="font-mono font-medium text-zinc-100">
                      {verificationSummary.guardrailsBlocked}
                    </span>{' '}
                    blocked)
                  </span>
                  <span className="text-zinc-700">·</span>
                  <span>
                    Cost: <span className="font-mono font-medium text-zinc-100">€0.00</span>
                  </span>
                </div>
              )}

              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <h2 id="variants-heading" className="text-xs font-medium text-zinc-400">
                    Guarded variants (<span className="font-mono">{variants.length}</span>)
                    {isHealthy ? ' · Optional' : ''}
                  </h2>
                  {guardrailSummaryLabel && (
                    <span className="text-xs text-zinc-500">{guardrailSummaryLabel}</span>
                  )}
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-2.5 py-0.5 text-xs text-zinc-400">
                  <IconLock size={11} className="text-zinc-400" />
                  {source === 'upload' ? 'CSS patches only (upload mode)' : 'Scores hidden until your review'}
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
                            {isHealthy && (
                              <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-zinc-400">
                                Optional
                              </span>
                            )}
                          </div>

                          {isRejected ? (
                            <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-300">
                              <IconShield size={11} />
                              Rejected by guardrail
                            </span>
                          ) : isRenderFailed || source === 'upload' ? (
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
                              {isDemo
                                ? `Replaying the recorded render of variant ${v.id.toUpperCase()}…`
                                : `Rendering variant ${v.id.toUpperCase()} on the live page…`}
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
                            <div className="flex-1 p-3.5 text-xs text-zinc-300">
                              <ul className="space-y-1">
                                {v.ops.map((o, i) => (
                                  <li key={`${o.opId}-${i}`} className="flex items-center gap-1.5">
                                    <span className="h-1 w-1 rounded-full bg-zinc-500" />
                                    <span>{OP_LABELS[o.opId]}</span>
                                  </li>
                                ))}
                              </ul>
                              {v.textChanges.length > 0 && (
                                <div className="mt-2.5 rounded-lg bg-[#1a1a1f] p-2.5 text-xs">
                                  {v.textChanges.map((tc, i) => (
                                    <div key={i}>
                                      <div className="text-zinc-500 line-through">{tc.from}</div>
                                      <div className="text-zinc-200">{tc.to}</div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-1 flex-col justify-between p-4">
                            <div className="space-y-2">
                              <div className="text-xs font-medium text-zinc-200">
                                {summarizeOpLabels(v.ops.map((o) => o.opId)).join(' + ')}
                              </div>
                              {v.css && (
                                <pre className="eyeline-scroll max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[#1a1a1f] p-3 font-mono text-[11px] text-zinc-300">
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

                        {/* Deterministic Known trade-off strip (0 tokens; live, upload & demo) */}
                        {v.ops.length > 0 && (
                          <div
                            data-testid={`variant-tradeoff-${v.id}`}
                            className="border-t border-zinc-800/60 bg-[#111115] px-3.5 py-2 text-[11px] leading-relaxed text-zinc-400"
                          >
                            <span className="font-medium text-zinc-300">Known trade-off:</span>{' '}
                            {[...new Set(v.ops.map((o) => o.opId))]
                              .map((opId) => OP_TRADEOFFS[opId])
                              .join(' ')}
                          </div>
                        )}

                        {/* Compact per-variant guardrail check row (always visible on every variant card) */}
                        <GuardCheckStrip variant={v} />
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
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
