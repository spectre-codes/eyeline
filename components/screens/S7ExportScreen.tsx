'use client';
import { useEffect, useMemo, useState } from 'react';
import type { DecisionRecord, Perception, RunSession } from '@/lib/contracts';
import { getVerificationSummary } from '@/lib/engine/insights';
import { checkIntegrity, verifyRecord } from '@/lib/engine/record';
import { sampleSize } from '@/lib/engine/stats';
import { generatePreviewSnippet } from '@/lib/export/bookmarklet';
import { generatePlaywrightSpec } from '@/lib/export/playwrightSpec';
import { buildExport } from '@/lib/run/session';
import { formatCtaComparison } from '../format';
import { formatRole } from '../HeatmapCanvas';
import { formatTimeWithSeconds } from '../TopBar';
import type { ExportArtifact } from '../types';
import {
  IconAlert,
  IconCheck,
  IconCopy,
  IconDownload,
  IconRefresh,
  IconShield,
  IconSpinner,
  IconTerminal,
} from '../Icons';

export type S7ExportScreenProps = {
  session: RunSession;
  baseline: Perception;
  shotW: number;
  attentionModel: string;
  pageTitle?: string;
  hideSubtitle?: boolean;
  onStartNewRun: () => void;
};

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function S7ExportScreen({
  session,
  baseline,
  shotW,
  attentionModel,
  pageTitle,
  hideSubtitle = false,
  onStartNewRun,
}: S7ExportScreenProps) {
  const [baselinePct, setBaselinePct] = useState(
    session.goal?.baseline ? Math.round(session.goal.baseline * 1000) / 10 : 3,
  );
  const [mdePct, setMdePct] = useState(20);
  const [dailyVisitors, setDailyVisitors] = useState(session.goal?.dailyVisitors ?? 500);
  const [artifact, setArtifact] = useState<ExportArtifact | null>(null);
  const [copiedCss, setCopiedCss] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [copiedBookmarklet, setCopiedBookmarklet] = useState(false);
  const [verifyState, setVerifyState] = useState<'idle' | 'verifying' | 'ok' | 'fail'>('idle');
  const [previewTab, setPreviewTab] = useState<'none' | 'md' | 'json' | 'playwright'>('none');

  const abPlan: DecisionRecord['abPlan'] = useMemo(() => {
    const safeBase = Math.min(0.95, Math.max(0.001, (Number.isFinite(baselinePct) ? baselinePct : 3) / 100));
    const safeMde = Math.min(2, Math.max(0.02, (Number.isFinite(mdePct) ? mdePct : 20) / 100));
    const safeDaily = Math.max(1, Number.isFinite(dailyVisitors) ? Math.round(dailyVisitors) : 500);
    return sampleSize(safeBase, safeMde, safeDaily);
  }, [baselinePct, mdePct, dailyVisitors]);

  useEffect(() => {
    let cancelled = false;
    async function generate() {
      if (
        !session.goal ||
        !session.bet ||
        !session.perceptionAt ||
        !session.agent ||
        !session.review ||
        !session.capture
      ) {
        return;
      }
      const elements = session.capture.elements.desktop;
      const out = await buildExport({
        session: {
          ...session,
          goal: session.goal,
          bet: session.bet,
          perceptionAt: session.perceptionAt,
          agent: session.agent,
          review: session.review,
        },
        opCtx: {
          elements,
          palette: session.capture.palette,
          pageBg: elements.find((e) => e.role === 'headline')?.bg,
        },
        attentionModel,
        baseline,
        shotW,
        abPlan,
        title: pageTitle ? `EYELINE Decision Record — ${pageTitle}` : 'EYELINE Decision Record',
      });
      if (!cancelled) {
        setArtifact({
          css: out.css,
          textChanges: out.textChanges,
          record: out.record,
          recordJson: out.recordJson,
          markdown: out.markdown,
          shortHash: out.shortHash,
          fullHash: out.record.sha256 ?? '',
          integrityOk: checkIntegrity(out.record),
        });
        setVerifyState('idle');
      }
    }
    generate();
    return () => {
      cancelled = true;
    };
  }, [session, baseline, shotW, attentionModel, abPlan, pageTitle]);

  const elById = useMemo(
    () => new Map((session.capture?.elements.desktop ?? []).map((e) => [e.id, e])),
    [session.capture?.elements.desktop],
  );

  const summary = useMemo(() => {
    const a = session.agent;
    const hypCount = a?.hypotheses.length ?? 0;
    const varCount = a?.variants.length ?? 0;
    const rejCount = a ? a.variants.filter((v) => v.status === 'rejected').length : 0;
    const tokTotal = a ? a.tokens.in + a.tokens.out : 0;

    const agent = [
      session.source === 'upload'
        ? 'Loaded your local desktop screenshot and detected layout blocks'
        : 'Captured the page on desktop and mobile and mapped its elements',
      'Predicted first-glance attention with a model trained on real UI eye-tracking (0 tokens, in your browser)',
      a
        ? `Proposed ${hypCount} ${hypCount === 1 ? 'hypothesis' : 'hypotheses'} and tested ${varCount} ${varCount === 1 ? 'variant' : 'variants'}; ${rejCount} rejected by guardrails`
        : '',
      a
        ? a.outcome === 'healthy' && a.rounds === 0 && a.llmModels.length === 0
          ? 'Stopped without calling an LLM (0 tokens)'
          : `Used ${a.llmModels.length ? a.llmModels.join(', ') : 'offline rules only'} (${tokTotal.toLocaleString('en-US')} ${tokTotal === 1 ? 'token' : 'tokens'})`
        : '',
      a?.stopReason ? a.stopReason : '',
      'Calculated the A/B sample size',
    ].filter(Boolean);

    const keptN = session.review ? session.review.decisions.filter((d) => d.keep).length : 0;
    const killedN = session.review ? session.review.decisions.filter((d) => !d.keep).length : 0;
    const hadScores = (session.agent?.scores.length ?? 0) > 0;

    const human = [
      session.goal ? `Set the goal: "${session.goal.action}" and confirmed the CTA` : '',
      session.bet
        ? `Locked a blind bet at ${formatTimeWithSeconds(session.bet.lockedAt)} before seeing any prediction`
        : '',
      session.review
        ? session.review.decisions.length === 0
          ? 'Confirmed keeping the original page (no changes recommended)'
          : `Ranked variants by brand fit${hadScores ? ' before seeing scores' : ''}; kept ${keptN} ${keptN === 1 ? 'change' : 'changes'} and killed ${killedN} ${killedN === 1 ? 'change' : 'changes'} with reasons`
        : '',
      session.review?.disagreement ? `Overrode the top score: "${session.review.disagreement.reason}"` : '',
      'Decides whether and when to run the A/B test and launch',
    ].filter(Boolean);

    return { agent, human };
  }, [session]);
  const keptDecisions = useMemo(
    () => (session.review?.decisions ?? []).filter((d) => d.keep),
    [session.review?.decisions],
  );
  const keptCount = keptDecisions.length;
  const killedCount = (session.review?.decisions ?? []).filter((d) => !d.keep).length;
  const keptVariantIds = useMemo(
    () => [...new Set(keptDecisions.map((d) => d.variantId))],
    [keptDecisions],
  );
  const combinedFromMultipleVariants = keptVariantIds.length > 1;
  const keptCtaStats = useMemo(
    () =>
      (session.agent?.ctaStats ?? []).filter((st) => keptVariantIds.includes(st.variantId)),
    [session.agent?.ctaStats, keptVariantIds],
  );
  const verificationSummary = useMemo(
    () => (session.agent ? getVerificationSummary(session.agent) : null),
    [session.agent],
  );

  const ctaEl = session.goal?.ctaElId ? elById.get(session.goal.ctaElId) : undefined;
  const playwrightExport = useMemo(() => {
    if (!artifact || session.source === 'upload' || !session.goal?.url) return null;
    return generatePlaywrightSpec({
      url: session.goal.url,
      goal: session.goal.action ?? 'Primary conversion action',
      ctaSelector: ctaEl?.selector ?? '[data-eyeline-cta]',
      ctaLabel: ctaEl?.text ?? 'Primary CTA',
      cssPatch: artifact.css,
      decisionHash: artifact.fullHash || artifact.shortHash,
    });
  }, [artifact, session.source, session.goal?.url, session.goal?.action, ctaEl?.selector, ctaEl?.text]);

  const previewSnippet = useMemo(() => {
    if (!artifact) return null;
    return generatePreviewSnippet(artifact.css, ctaEl?.text);
  }, [artifact, ctaEl?.text]);

  const betHits = session.bet?.result?.hits.filter(Boolean).length ?? 0;
  const betGapPx = session.bet?.result?.gapPx ?? 0;

  async function handleVerifyIntegrity() {
    if (!artifact) return;
    setVerifyState('verifying');
    try {
      const hashOk = await verifyRecord(artifact.record);
      const tsOk = checkIntegrity(artifact.record);
      setVerifyState(hashOk && tsOk ? 'ok' : 'fail');
    } catch {
      setVerifyState('fail');
    }
  }

  async function handleCopyCss() {
    if (!artifact) return;
    try {
      await navigator.clipboard.writeText(artifact.css);
      setCopiedCss(true);
      setTimeout(() => setCopiedCss(false), 1800);
    } catch {
      // Clipboard API fallback ignored cleanly
    }
  }

  async function handleCopyText(text: string, setter: (v: boolean) => void) {
    try {
      await navigator.clipboard.writeText(text);
      setter(true);
      setTimeout(() => setter(false), 1800);
    } catch {
      // Clipboard API fallback ignored cleanly
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 overflow-x-hidden px-4 py-7 lg:px-6">
      {/* Honest framing banner (neutral card, single neutral pill) */}
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4 rounded-xl border border-zinc-800 bg-[#131316] px-5 py-4">
        <div className="flex min-w-0 items-start gap-3">
          <IconAlert size={18} className="mt-0.5 shrink-0 text-zinc-400" />
          <div className="min-w-0">
            <span className="inline-block rounded-full bg-zinc-900 px-2.5 py-0.5 text-xs text-zinc-400">
              Human Gate 3 · Validate &amp; export
            </span>
            <h1 className="mt-1 text-lg font-semibold text-zinc-100">
              This is a prediction, not a result.
            </h1>
            {!hideSubtitle && (
              <p className="mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">
                EYELINE models bottom-up visual attention in the first seconds — never conversion lift. Use the A/B test calculator below to validate kept changes on real visitors before deciding whether to ship permanently.
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onStartNewRun}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800"
        >
          <IconRefresh size={13} />
          <span>New analysis</span>
        </button>
      </div>

      {/* Top 4-Row Human vs. AI Accountability Receipt */}
      <section
        data-testid="accountability-receipt"
        aria-label="Human vs AI Accountability Receipt"
        className="mb-6 overflow-hidden rounded-xl border border-zinc-800 bg-[#131316]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-[#16161b] px-5 py-3">
          <div className="flex items-center gap-2">
            <IconShield size={14} className="text-zinc-300" />
            <h2 className="text-xs font-semibold tracking-wide text-zinc-100">
              Human vs. AI Accountability Receipt
            </h2>
          </div>
          <span className="font-mono text-[11px] text-zinc-400">
            4 human gates · Cost: €0.00
          </span>
        </div>

        <div className="divide-y divide-zinc-800/70 text-xs">
          {/* Row 1: Gate 1 Blind Bet */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
            <span className="font-medium text-zinc-400">1. Gate 1 (Blind Bet)</span>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-zinc-200">
              <span>
                Sealed{' '}
                <span className="font-mono text-zinc-100">
                  {formatTimeWithSeconds(session.bet?.lockedAt)}
                </span>
              </span>
              <span className="text-zinc-700">·</span>
              <span className="font-mono text-zinc-100">{betHits}/3 hits</span>
              <span className="text-zinc-700">·</span>
              <span>
                Mean gap <span className="font-mono text-zinc-100">{betGapPx} px</span>
              </span>
            </div>
          </div>

          {/* Row 2: Deterministic Audit */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
            <span className="font-medium text-zinc-400">2. Deterministic Audit</span>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-zinc-200">
              <span>
                Claims audited:{' '}
                <span className="font-mono text-zinc-100">
                  {verificationSummary?.claimsChecked ?? 0}
                </span>
              </span>
              <span className="text-zinc-700">·</span>
              <span>
                Auto-corrected:{' '}
                <span className="font-mono text-zinc-100">
                  {verificationSummary?.claimsCorrected ?? 0}
                </span>
              </span>
              <span className="text-zinc-700">·</span>
              <span>
                Dropped:{' '}
                <span className="font-mono text-zinc-100">
                  {verificationSummary?.claimsDropped ?? 0}
                </span>
              </span>
              <span className="text-zinc-700">·</span>
              <span>
                Guardrails:{' '}
                <span className="font-mono text-zinc-100">
                  {verificationSummary?.guardrailsChecked ?? 0}
                </span>{' '}
                checked (
                <span className="font-mono text-zinc-100">
                  {verificationSummary?.guardrailsBlocked ?? 0}
                </span>{' '}
                blocked)
              </span>
            </div>
          </div>

          {/* Row 3: Human Overrides */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
            <span className="font-medium text-zinc-400">3. Human Overrides</span>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-zinc-200">
              <span>
                <span className="font-mono text-emerald-300">{keptCount}</span> kept ·{' '}
                <span className="font-mono text-zinc-300">{killedCount}</span> killed
              </span>
              <span className="text-zinc-700">·</span>
              <span className={session.review?.disagreement ? 'text-amber-300' : 'text-zinc-300'}>
                {session.review?.disagreement
                  ? `Disagreement logged (kept ${session.review.disagreement.pick.toUpperCase()} over ${session.review.disagreement.topScore.toUpperCase()})`
                  : 'No model disagreement override'}
              </span>
            </div>
          </div>

          {/* Row 4: Tamper-Evident Proof */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
            <span className="font-medium text-zinc-400">4. Tamper-Evident Proof</span>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-mono text-zinc-200" title={artifact?.fullHash}>
                SHA-256 {artifact?.shortHash ?? '…'}
              </span>
              <span className="text-zinc-700">·</span>
              <span className="font-mono text-emerald-400">€0.00</span>
              <button
                type="button"
                data-testid="verify-integrity-btn"
                disabled={!artifact || verifyState === 'verifying'}
                onClick={handleVerifyIntegrity}
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-40 ${
                  verifyState === 'ok'
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : verifyState === 'fail'
                      ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                      : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
                }`}
              >
                {verifyState === 'verifying' ? (
                  <IconSpinner size={12} />
                ) : verifyState === 'ok' ? (
                  <IconCheck size={12} />
                ) : null}
                <span>
                  {verifyState === 'ok'
                    ? 'Verified: SHA-256 & timestamps match ✓'
                    : verifyState === 'fail'
                      ? 'Integrity check failed'
                      : 'Verify integrity ✓'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Main 2-column export workbench */}
      <div className="grid min-w-0 gap-6 lg:grid-cols-12">
        {/* Left: A/B Validation Plan + Decision Record Downloads (5 cols) */}
        <div className="min-w-0 max-w-full space-y-6 lg:col-span-5">
          {/* A/B Validation Plan Card */}
          <section className="rounded-xl border border-zinc-800 bg-[#131316] p-5" aria-labelledby="ab-plan-heading">
            <h2 id="ab-plan-heading" className="text-sm font-semibold text-zinc-100">
              A/B validation plan
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Computed locally in your browser (two-proportion z-test, two-sided α = 0.05, 80% power).
            </p>

            <div className="mt-4 space-y-3.5">
              <div>
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="ab-baseline" className="text-zinc-300">
                    Baseline conversion rate (%)
                  </label>
                  <span className="font-mono text-zinc-400">{baselinePct}%</span>
                </div>
                <input
                  id="ab-baseline"
                  type="number"
                  step="0.1"
                  min="0.1"
                  max="95"
                  value={baselinePct}
                  onChange={(e) => setBaselinePct(parseFloat(e.target.value) || 0.1)}
                  className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="ab-mde" className="text-zinc-300">
                    Minimum detectable relative lift (%)
                  </label>
                  <div className="flex gap-1">
                    {[10, 15, 20, 30].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setMdePct(v)}
                        className={`rounded-md px-2 py-0.5 font-mono text-xs ${
                          mdePct === v
                            ? 'bg-amber-500 font-semibold text-zinc-950'
                            : 'bg-[#1a1a1f] text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        +{v}%
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id="ab-mde"
                  type="number"
                  step="1"
                  min="2"
                  max="200"
                  value={mdePct}
                  onChange={(e) => setMdePct(parseFloat(e.target.value) || 5)}
                  className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="ab-daily" className="block text-xs text-zinc-300">
                  Daily visitors entering test
                </label>
                <input
                  id="ab-daily"
                  type="number"
                  step="50"
                  min="10"
                  value={dailyVisitors}
                  onChange={(e) => setDailyVisitors(parseInt(e.target.value, 10) || 10)}
                  className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
                />
              </div>
            </div>

            {/* Live computed sample size outputs (inner cards: bg shift, no second border) */}
            <div className="mt-5 grid grid-cols-2 gap-3 border-t border-zinc-800/80 pt-4">
              <div className="rounded-lg bg-[#1a1a1f] p-3">
                <div className="text-xs text-zinc-400">Visitors per arm</div>
                <div
                  data-testid="ab-n-per-arm"
                  className="mt-1 font-mono text-xl font-semibold text-zinc-100"
                >
                  {abPlan.nPerArm.toLocaleString('en-US')}
                </div>
                <div className="mt-0.5 text-xs text-zinc-500">
                  <span className="font-mono">{(abPlan.nPerArm * 2).toLocaleString('en-US')}</span> total (50/50)
                </div>
              </div>
              <div className="rounded-lg bg-[#1a1a1f] p-3">
                <div className="text-xs text-zinc-400">Days needed</div>
                <div
                  data-testid="ab-days-needed"
                  className="mt-1 font-mono text-xl font-semibold text-zinc-100"
                >
                  {Number.isFinite(abPlan.days) ? `${abPlan.days} d` : '—'}
                </div>
                <div className="mt-0.5 text-xs text-zinc-500">
                  <span className="font-mono">
                    {baselinePct}% → {(baselinePct * (1 + mdePct / 100)).toFixed(2)}%
                  </span>
                </div>
              </div>
            </div>
            {Number.isFinite(abPlan.days) && (
              <p className="mt-3 text-xs leading-relaxed text-zinc-300">
                At your traffic, a blind A/B test takes{' '}
                <span className="font-mono text-zinc-100">{abPlan.days}</span> days (
                <span className="font-mono text-zinc-100">
                  {abPlan.nPerArm.toLocaleString('en-US')}
                </span>{' '}
                visitors/arm) — EYELINE pre-screens attention in under 60 seconds.
              </p>
            )}
          </section>

          {/* Decision Record Export + SHA-256 Hash */}
          <section className="rounded-xl border border-zinc-800 bg-[#131316] p-5" aria-labelledby="record-heading">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 id="record-heading" className="text-sm font-semibold text-zinc-100">
                  Hashed Decision Record
                </h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  Audit trail of goal, blind bet timestamps, model version, kept/killed reasons, and A/B plan.
                </p>
              </div>
              <IconShield size={18} className="shrink-0 text-zinc-400" />
            </div>

            {artifact ? (
              <>
                <div className="mt-4 space-y-2 rounded-lg bg-[#1a1a1f] p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-zinc-400">SHA-256</span>
                    <span
                      data-testid="record-sha256"
                      title={artifact.fullHash}
                      className="rounded bg-zinc-900 px-2 py-0.5 font-mono font-medium text-zinc-200"
                    >
                      {artifact.shortHash}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-zinc-400">Integrity lock</span>
                    <span className={artifact.integrityOk ? 'text-emerald-400' : 'text-rose-400'}>
                      {artifact.integrityOk ? (
                        <>
                          Bet locked{' '}
                          <span className="font-mono">{formatTimeWithSeconds(session.bet?.lockedAt)}</span> · model ran{' '}
                          <span className="font-mono">{formatTimeWithSeconds(session.perceptionAt)}</span> ✓
                        </>
                      ) : (
                        'Unverified'
                      )}
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex flex-col gap-2">
                  <button
                    type="button"
                    data-testid="download-record-json"
                    onClick={() =>
                      triggerDownload(
                        `eyeline-decision-record-${artifact.shortHash}.json`,
                        artifact.recordJson,
                        'application/json',
                      )
                    }
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-400"
                  >
                    <IconDownload size={14} />
                    <span>Download Decision Record (JSON)</span>
                  </button>

                  <button
                    type="button"
                    data-testid="download-report-md"
                    onClick={() =>
                      triggerDownload(
                        `eyeline-report-${artifact.shortHash}.md`,
                        artifact.markdown,
                        'text/markdown',
                      )
                    }
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-xs font-medium text-zinc-100 transition-colors hover:bg-zinc-800"
                  >
                    <IconDownload size={14} />
                    <span>Download Report &amp; Record (MD)</span>
                  </button>

                  {playwrightExport && (
                    <button
                      type="button"
                      data-testid="download-playwright-spec"
                      onClick={() =>
                        triggerDownload(
                          playwrightExport.filename,
                          playwrightExport.content,
                          'text/typescript',
                        )
                      }
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-xs font-medium text-zinc-100 transition-colors hover:bg-zinc-800"
                    >
                      <IconDownload size={14} />
                      <span>Download Playwright Test ({playwrightExport.filename})</span>
                    </button>
                  )}
                </div>

                {/* Inline preview switcher */}
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setPreviewTab((p) => (p === 'md' ? 'none' : 'md'))}
                    className="text-zinc-400 underline decoration-zinc-700 underline-offset-4 hover:text-zinc-200"
                  >
                    {previewTab === 'md' ? 'Hide Markdown' : 'Preview Markdown'}
                  </button>
                  <span className="text-zinc-700">·</span>
                  <button
                    type="button"
                    onClick={() => setPreviewTab((p) => (p === 'json' ? 'none' : 'json'))}
                    className="text-zinc-400 underline decoration-zinc-700 underline-offset-4 hover:text-zinc-200"
                  >
                    {previewTab === 'json' ? 'Hide JSON' : 'Preview JSON'}
                  </button>
                  {playwrightExport && (
                    <>
                      <span className="text-zinc-700">·</span>
                      <button
                        type="button"
                        data-testid="preview-playwright-btn"
                        onClick={() => setPreviewTab((p) => (p === 'playwright' ? 'none' : 'playwright'))}
                        className="text-zinc-400 underline decoration-zinc-700 underline-offset-4 hover:text-zinc-200"
                      >
                        {previewTab === 'playwright' ? 'Hide Playwright' : 'Preview Playwright'}
                      </button>
                    </>
                  )}
                </div>
              </>
            ) : (
              <div className="mt-4 flex items-center gap-2 text-xs text-zinc-400">
                <IconSpinner size={14} className="text-zinc-300" />
                <span>Hashing canonical Decision Record…</span>
              </div>
            )}
          </section>
        </div>

        {/* Right: eyeline.patch.css + Text changes list (7 cols) */}
        <div className="min-w-0 max-w-full space-y-6 lg:col-span-7">
          {/* CSS Patch Code Block */}
          <section className="rounded-xl border border-zinc-800 bg-[#131316] p-5" aria-labelledby="css-patch-heading">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="css-patch-heading" className="font-mono text-sm font-semibold text-zinc-100">
                  eyeline.patch.css
                </h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  {keptCount > 0
                    ? `Pure CSS patch assembled strictly from the ${keptCount} change${keptCount === 1 ? '' : 's'} you kept.`
                    : 'No CSS changes were kept — sticking with your original page is logged as your decision.'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="copy-css-btn"
                  disabled={!artifact}
                  onClick={handleCopyCss}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 disabled:opacity-40"
                >
                  {copiedCss ? <IconCheck size={13} className="text-emerald-400" /> : <IconCopy size={13} />}
                  <span>{copiedCss ? 'Copied' : 'Copy CSS'}</span>
                </button>
                <button
                  type="button"
                  disabled={!artifact}
                  onClick={() =>
                    artifact &&
                    triggerDownload('eyeline.patch.css', artifact.css, 'text/css')
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 disabled:opacity-40"
                >
                  <IconDownload size={13} />
                  <span>.css</span>
                </button>
              </div>
            </div>

            {session.source === 'upload' && keptCount > 0 ? (
              <div className="mb-3 flex items-center gap-2 rounded-lg bg-[#1a1a1f] px-3 py-2 text-xs text-zinc-300">
                <IconAlert size={14} className="shrink-0 text-zinc-400" />
                <span>
                  Uploaded screenshots are not live-rendered — replace <span className="font-mono">[data-eyeline-id]</span> selectors with your page&apos;s selectors before testing.
                </span>
              </div>
            ) : combinedFromMultipleVariants && (session.agent?.scores.length ?? 0) > 0 ? (
              <div
                data-testid="combined-patch-warning"
                className="mb-3 flex items-center gap-2 rounded-lg bg-[#1a1a1f] px-3 py-2 text-xs text-zinc-300"
              >
                <IconAlert size={14} className="shrink-0 text-zinc-400" />
                <span>Combined patch was not scored as a whole.</span>
              </div>
            ) : null}

            {keptCtaStats.length > 0 && (
              <div className="mb-3 space-y-1.5 rounded-lg bg-[#1a1a1f] px-3.5 py-2.5 text-xs">
                {keptCtaStats.map((st) => (
                  <div key={st.variantId} className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium text-zinc-200">
                      Variant {st.variantId.toUpperCase()} predicted CTA shift
                    </span>
                    <span className="font-mono text-zinc-300">
                      {st.noChange ? 'no change' : formatCtaComparison(st)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <pre
              data-testid="css-patch-code"
              className="eyeline-scroll max-h-[420px] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[#1a1a1f] p-4 font-mono text-xs leading-relaxed text-zinc-200"
            >
              {artifact?.css ?? '/* Generating CSS patch… */'}
            </pre>
          </section>

          {/* Text Changes List */}
          <section className="rounded-xl border border-zinc-800 bg-[#131316] p-5" aria-labelledby="text-changes-heading">
            <h2 id="text-changes-heading" className="text-sm font-semibold text-zinc-100">
              Text &amp; copy changes
            </h2>
            {artifact && artifact.textChanges.length > 0 ? (
              <div className="mt-3 space-y-2.5">
                {artifact.textChanges.map((tc, i) => {
                  const el = elById.get(tc.elId);
                  const roleLabel = el ? formatRole(el.role) : 'Page copy';
                  const extraLabel =
                    el?.text && el.text.trim() !== tc.from.trim()
                      ? ` · "${el.text.slice(0, 32)}"`
                      : '';
                  return (
                    <div
                      key={`${tc.elId}-${i}`}
                      className="rounded-lg bg-[#1a1a1f] p-3 text-xs"
                    >
                      <div className="text-xs font-medium text-zinc-400">
                        {roleLabel}
                        {extraLabel}
                      </div>
                      <div className="mt-1 text-zinc-400 line-through">{tc.from}</div>
                      <div className="mt-1 font-medium text-emerald-300">{tc.to}</div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="mt-2 text-xs text-zinc-400">
                No headline or copy rewrites were kept in this session.
              </p>
            )}
          </section>

          {/* Live Site Preview Snippet / Bookmarklet */}
          {previewSnippet && (
            <section
              data-testid="live-preview-snippet"
              className="rounded-xl border border-zinc-800 bg-[#131316] p-5"
              aria-labelledby="preview-snippet-heading"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <IconTerminal size={14} className="text-zinc-400" />
                    <h2 id="preview-snippet-heading" className="text-sm font-semibold text-zinc-100">
                      Live Site Preview Snippet &amp; Bookmarklet
                    </h2>
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    Paste into DevTools Console or drag the bookmarklet to mount a floating ON/OFF patch toggle on your live site.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="copy-console-snippet-btn"
                    onClick={() => handleCopyText(previewSnippet.consoleSnippet, setCopiedSnippet)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800"
                  >
                    {copiedSnippet ? <IconCheck size={13} className="text-emerald-400" /> : <IconCopy size={13} />}
                    <span>{copiedSnippet ? 'Copied snippet' : 'Copy console snippet'}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="copy-bookmarklet-btn"
                    onClick={() => handleCopyText(previewSnippet.bookmarkletHref, setCopiedBookmarklet)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800"
                  >
                    {copiedBookmarklet ? <IconCheck size={13} className="text-emerald-400" /> : <IconCopy size={13} />}
                    <span>{copiedBookmarklet ? 'Copied URI' : 'Copy bookmarklet'}</span>
                  </button>
                  <a
                    ref={(el) => {
                      if (el) el.setAttribute('href', previewSnippet.bookmarkletHref);
                    }}
                    onClick={(e) => e.preventDefault()}
                    draggable
                    data-testid="drag-bookmarklet-link"
                    title="Drag this pill to your bookmarks bar to preview the CSS patch on your live site"
                    className="inline-flex cursor-grab items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/20"
                  >
                    EYELINE Preview (drag)
                  </a>
                </div>
              </div>
              <pre className="eyeline-scroll mt-3 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[#1a1a1f] p-3 font-mono text-[11px] leading-relaxed text-zinc-300">
                {previewSnippet.consoleSnippet}
              </pre>
            </section>
          )}

          {/* Expandable Markdown / JSON / Playwright Preview */}
          {artifact && previewTab !== 'none' && (previewTab !== 'playwright' || playwrightExport) && (
            <section className="rounded-xl border border-zinc-800 bg-[#131316] p-5">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-medium text-zinc-300">
                  {previewTab === 'md'
                    ? 'Markdown report preview'
                    : previewTab === 'playwright'
                      ? 'Playwright regression test (eyeline-regression.spec.ts)'
                      : 'Canonical Decision Record JSON'}
                </h3>
                <button
                  type="button"
                  onClick={() => setPreviewTab('none')}
                  className="text-xs text-zinc-400 hover:text-zinc-200"
                >
                  Close
                </button>
              </div>
              <pre
                data-testid="export-preview-code"
                className="eyeline-scroll max-h-80 overflow-auto rounded-lg bg-[#1a1a1f] p-3.5 font-mono text-[11px] leading-relaxed text-zinc-300"
              >
                {previewTab === 'md'
                  ? artifact.markdown
                  : previewTab === 'playwright'
                    ? (playwrightExport?.content ?? '')
                    : artifact.recordJson}
              </pre>
            </section>
          )}
        </div>
      </div>

      {/* Footer: Two-column "What the agent did / what you decided" summary */}
      <footer className="mt-8 rounded-xl border border-zinc-800 bg-[#131316] p-6">
        <div className="mb-4 flex items-center justify-between border-b border-zinc-800/80 pb-3">
          <h2 className="text-sm font-semibold text-zinc-100">
            Human judgment summary
          </h2>
          <span className="text-xs text-zinc-500">
            4 human gates · founder decides what ships
          </span>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <div>
            <h3 className="text-xs font-medium text-zinc-400">What the agent did</h3>
            <ul className="mt-3 space-y-2 text-xs leading-relaxed text-zinc-300">
              {summary.agent.map((line, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-500" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-medium text-zinc-200">What you decided</h3>
            <ul className="mt-3 space-y-2 text-xs leading-relaxed text-zinc-200">
              {summary.human.map((line, i) => (
                <li key={i} className="flex items-start gap-2">
                  <IconCheck size={14} className="mt-0.5 shrink-0 text-emerald-400" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </footer>
    </div>
  );
}
