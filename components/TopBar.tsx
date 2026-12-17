'use client';
import { STEP_LABELS } from '@/lib/run/session';
import { formatRecordedAt } from './format';
import type { HudSummary, StepIndex } from './types';
import { IconCheck, IconEye, IconLock, IconShield } from './Icons';

export type TopBarProps = {
  currentStep: StepIndex;
  maxReachedStep: StepIndex;
  betLockedAt?: string;
  reviewLockedAt?: string;
  hud: HudSummary;
  onNavigateStep: (step: StepIndex) => void;
  onOpenDisclosure: () => void;
  onResetHome: () => void;
};

export function formatTimeWithSeconds(iso?: string): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    return '';
  }
}

export function formatTimeShort(iso?: string): string {
  return formatTimeWithSeconds(iso);
}

export function TopBar({
  currentStep,
  maxReachedStep,
  betLockedAt,
  reviewLockedAt,
  hud,
  onNavigateStep,
  onOpenDisclosure,
  onResetHome,
}: TopBarProps) {
  // Honest HUD mode label (relying directly on hudFromSteps().offline + offlineRounds):
  // - Replay exists: "Recorded run · <recordedAt> · <mode>"
  // - Live/unstarted: "no LLM call yet" (preserved from Claude Code)
  // - Live Offline rules: "Offline rules · 0 tok" (or rate-limited)
  // - Live Groq LLM: "Groq <model> · <calls> calls · <tokens> tok" (+ "· + offline rules" if mixed)
  // - Live healthy early stop (0 LLM calls, 0 offline rounds): "No LLM needed · 0 tok"
  const activeModeLabel = (() => {
    if (!hud.hasAgentActivity) {
      if (hud.replay) {
        return hud.replay.mode === 'llm' && hud.replay.models.length > 0
          ? `Groq ${hud.replay.models[0]}`
          : 'Offline rules';
      }
      return 'no LLM call yet';
    }
    if (hud.offline) {
      return hud.offlineReason?.toLowerCase().includes('rate')
        ? 'Offline rules (rate-limited)'
        : 'Offline rules';
    }
    if (hud.llmCalls > 0) {
      return `Groq ${hud.model}`;
    }
    return 'No LLM needed';
  })();

  const isMixedLive = hud.hasAgentActivity && !hud.offline && hud.offlineRounds > 0 && hud.llmCalls > 0;
  const callsShown = hud.hasAgentActivity ? hud.llmCalls : hud.replay ? hud.replay.llmCalls : 0;
  const tokensShown = hud.hasAgentActivity
    ? hud.tokens
    : hud.replay
      ? hud.replay.promptTokens + hud.replay.completionTokens
      : 0;
  const showLlmCounts =
    (hud.hasAgentActivity && !hud.offline && hud.llmCalls > 0) ||
    (!hud.hasAgentActivity && Boolean(hud.replay && hud.replay.mode === 'llm' && hud.replay.llmCalls > 0));

  const hudTooltip = hud.replay
    ? `Recorded run · ${formatRecordedAt(hud.replay.recordedAt)} · ${activeModeLabel}${showLlmCounts ? ` · ${callsShown} call${callsShown === 1 ? '' : 's'} · ${tokensShown.toLocaleString()} tok` : ''} · Click for full AI Disclosure`
    : `${activeModeLabel}${showLlmCounts ? ` · ${callsShown} call${callsShown === 1 ? '' : 's'} · ${tokensShown.toLocaleString()} tok` : ''}${isMixedLive ? ' + offline rules' : ''} · Click for full AI Disclosure`;

  return (
    <header className="sticky top-0 z-30 border-b border-zinc-800/90 bg-[#0c0c0e]/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2 xl:flex-nowrap lg:px-6">
        {/* Left: Brand logo (neutral mark, calm wordmark) */}
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onResetHome}
            className="group flex items-center gap-2 rounded-md py-1 text-left transition-colors hover:text-zinc-100"
            title="Return to start"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-zinc-200 transition-colors group-hover:bg-zinc-800">
              <IconEye size={16} />
            </span>
            <span className="text-sm font-semibold tracking-[0.14em] text-zinc-100">
              EYELINE
            </span>
          </button>
        </div>

        {/* Center: Linear 7-step progress bar */}
        <nav aria-label="Workflow steps" className="order-3 w-full overflow-x-auto pb-0.5 xl:order-2 xl:w-auto xl:pb-0">
          <ol className="flex items-center gap-0.5 text-xs">
            {STEP_LABELS.map((label, idx) => {
              const stepIdx = idx as StepIndex;
              const isCurrent = stepIdx === currentStep;
              const isDone = stepIdx < maxReachedStep || (stepIdx === 6 && maxReachedStep === 6);
              const isReachable = stepIdx <= maxReachedStep;
              const isBetLocked = stepIdx === 2 && Boolean(betLockedAt);
              const isReviewLocked = stepIdx === 5 && Boolean(reviewLockedAt);
              const sealedTime = isBetLocked
                ? formatTimeShort(betLockedAt)
                : isReviewLocked
                  ? formatTimeShort(reviewLockedAt)
                  : '';

              return (
                <li key={label} className="flex shrink-0 items-center">
                  <button
                    type="button"
                    disabled={!isReachable}
                    onClick={() => isReachable && onNavigateStep(stepIdx)}
                    aria-current={isCurrent ? 'step' : undefined}
                    title={
                      sealedTime
                        ? `${label} sealed at ${sealedTime} — completed and locked for audit integrity`
                        : isReachable
                          ? `Go to ${label}`
                          : `Complete previous steps to unlock ${label}`
                    }
                    className={`flex items-center gap-1.5 rounded-lg px-2 py-1 font-medium transition-colors ${
                      isCurrent
                        ? 'bg-zinc-800/90 text-zinc-100 ring-1 ring-amber-500/60'
                        : isReachable
                          ? 'text-zinc-300 hover:bg-zinc-900 hover:text-zinc-100'
                          : 'cursor-not-allowed text-zinc-600'
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] ${
                        isCurrent
                          ? 'bg-amber-500 font-mono font-bold text-zinc-950'
                          : isDone
                            ? 'bg-zinc-800 text-zinc-200'
                            : 'bg-zinc-900 font-mono text-zinc-500'
                      }`}
                    >
                      {isDone && !isCurrent ? <IconCheck size={10} /> : idx + 1}
                    </span>
                    <span>{label}</span>
                    {sealedTime && (
                      <span
                        className="inline-flex items-center text-zinc-400"
                        title={`Sealed at ${sealedTime}`}
                        aria-label={`Sealed at ${sealedTime}`}
                      >
                        <IconLock size={10} />
                      </span>
                    )}
                  </button>
                  {idx < STEP_LABELS.length - 1 && (
                    <span className="mx-0.5 text-zinc-700" aria-hidden="true">
                      /
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>

        {/* Right: Honest Frugality HUD (click → AI Disclosure modal) */}
        <div className="order-2 flex shrink-0 items-center xl:order-3">
          <button
            type="button"
            onClick={onOpenDisclosure}
            data-testid="frugality-hud"
            title={hudTooltip}
            className="flex items-center gap-x-1.5 rounded-lg bg-zinc-900 px-2.5 py-1.5 text-left text-xs text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
          >
            <IconShield size={13} className="shrink-0 text-zinc-400" />
            {hud.replay ? (
              <>
                <span className="text-zinc-200">Recorded run</span>
                <span className="hidden text-zinc-700 sm:inline">·</span>
                <span className="hidden font-mono text-zinc-400 sm:inline">
                  {formatRecordedAt(hud.replay.recordedAt)}
                </span>
                <span className="text-zinc-700">·</span>
                <span className="max-w-[165px] truncate text-zinc-200" title={activeModeLabel}>
                  {activeModeLabel}
                </span>
                {showLlmCounts && (
                  <>
                    <span className="hidden text-zinc-700 2xl:inline">·</span>
                    <span className="hidden font-mono text-zinc-300 2xl:inline">
                      {callsShown} {callsShown === 1 ? 'call' : 'calls'}
                    </span>
                    <span className="hidden text-zinc-700 2xl:inline">·</span>
                    <span className="hidden font-mono text-zinc-300 2xl:inline">
                      {tokensShown.toLocaleString()} tok
                    </span>
                  </>
                )}
              </>
            ) : !hud.hasAgentActivity ? (
              <>
                <span className="text-zinc-300">no LLM call yet</span>
                <span className="hidden text-zinc-700 sm:inline">·</span>
                <span className="hidden sm:inline">MSI-Net/UEyes</span>
                <span className="text-zinc-700">·</span>
                <span className="font-mono font-medium text-zinc-200">
                  €{hud.costEur.toFixed(2)}
                </span>
              </>
            ) : showLlmCounts ? (
              <>
                <span className="max-w-[180px] truncate text-zinc-200" title={activeModeLabel}>
                  {activeModeLabel}
                </span>
                <span className="text-zinc-700">·</span>
                <span className="font-mono text-zinc-200">
                  {callsShown} {callsShown === 1 ? 'call' : 'calls'}
                </span>
                <span className="text-zinc-700">·</span>
                <span className="font-mono text-zinc-200">
                  {tokensShown.toLocaleString()} tok
                </span>
                {isMixedLive && (
                  <span className="hidden text-zinc-400 2xl:inline">+ offline rules</span>
                )}
              </>
            ) : (
              <>
                <span className="text-zinc-200">{activeModeLabel}</span>
                <span className="hidden text-zinc-700 sm:inline">·</span>
                <span className="hidden font-mono text-zinc-400 sm:inline">0 tok</span>
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
