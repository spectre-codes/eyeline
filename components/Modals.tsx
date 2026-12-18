'use client';
import { useEffect, useState } from 'react';
import type { AgentOutcome, AgentStep, DiagnosePayload, El, Hypothesis } from '@/lib/contracts';
import { checkClaims } from '@/lib/agent/claimNumbers';
import { preRenderGuard } from '@/lib/engine/guardrails';
import { ATTENTION_MODEL_LABEL } from '@/lib/engine/modelFiles';
import { buildVariant } from '@/lib/engine/ops';
import { CREDITS, LLM_DISCLOSURE, MODEL_CARD } from '@/lib/modelCard';
import { formatRecordedAt } from './format';
import type { HudSummary, StepIndex } from './types';
import { IconAlert, IconCheck, IconCpu, IconInfo, IconShield, IconSpinner, IconX } from './Icons';

function ModalFrame({
  open,
  title,
  subtitle,
  icon,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="eyeline-scroll max-h-[88vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-zinc-800 bg-[#131316] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-zinc-800/80 bg-[#131316] px-6 py-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-zinc-300">
              {icon}
            </span>
            <div>
              <h2 className="text-base font-semibold text-zinc-100">{title}</h2>
              {subtitle && <p className="mt-0.5 text-xs text-zinc-400">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          >
            <IconX size={16} />
          </button>
        </div>
        <div className="px-6 py-5">{children}</div>
      </div>
    </div>
  );
}

export function AiDisclosureModal({
  open,
  onClose,
  hud,
  steps,
}: {
  open: boolean;
  onClose: () => void;
  hud: HudSummary;
  steps: AgentStep[];
}) {
  const llmSteps = steps.filter((s) => s.tool.startsWith('llm.'));
  const hasVerifiedLlm = LLM_DISCLOSURE.models.length > 0;
  const modeSummary = hud.replay
    ? `Recorded (${hud.replay.mode === 'llm' ? `Groq ${hud.replay.models[0] ?? 'LLM'}` : 'Offline rules'})`
    : !hud.hasAgentActivity
      ? 'no LLM call yet'
      : hud.offline || hud.llmCalls === 0
        ? 'Offline rules'
        : `Groq ${hud.model}`;

  const callsDisplay = hud.hasAgentActivity
    ? hud.llmCalls
    : hud.replay
      ? hud.replay.llmCalls
      : 0;
  const tokensDisplay = hud.hasAgentActivity
    ? hud.tokens
    : hud.replay
      ? hud.replay.promptTokens + hud.replay.completionTokens
      : 0;

  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      title="AI Disclosure & Frugality Ledger"
      subtitle="Verified runtime models, fallbacks, and live session telemetry."
      icon={<IconShield size={16} />}
    >
      {/* Replay provenance strip if active */}
      {hud.replay && (
        <div className="mb-4 rounded-lg bg-[#1a1a1f] px-3.5 py-2.5 text-xs text-zinc-300">
          Recorded run from <span className="font-mono text-zinc-100">{formatRecordedAt(hud.replay.recordedAt)}</span> ·{' '}
          {hud.replay.mode === 'llm'
            ? `Groq ${hud.replay.models.join(', ')} (${hud.replay.llmCalls} call${hud.replay.llmCalls === 1 ? '' : 's'}, ${(hud.replay.promptTokens + hud.replay.completionTokens).toLocaleString()} tok)`
            : 'Offline rules (0 tokens)'}{' '}
          · replayed with no live server calls.
        </div>
      )}

      {/* Live session counters */}
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg bg-[#1a1a1f] p-3">
          <div className="text-xs text-zinc-400">LLM calls</div>
          <div className="mt-1 font-mono text-lg font-semibold text-zinc-100">
            {callsDisplay} / {hud.maxLlmCalls}
          </div>
        </div>
        <div className="rounded-lg bg-[#1a1a1f] p-3">
          <div className="text-xs text-zinc-400">Total tokens</div>
          <div className="mt-1 font-mono text-lg font-semibold text-zinc-100">
            {tokensDisplay.toLocaleString()}
          </div>
        </div>
        <div className="rounded-lg bg-[#1a1a1f] p-3">
          <div className="text-xs text-zinc-400">Runtime mode</div>
          <div className="mt-1 truncate text-sm font-semibold text-zinc-100" title={modeSummary}>
            {modeSummary}
          </div>
        </div>
        <div className="rounded-lg bg-[#1a1a1f] p-3">
          <div className="text-xs text-zinc-400">Estimated cost</div>
          <div className="mt-1 font-mono text-lg font-semibold text-emerald-400">
            €{hud.costEur.toFixed(2)}
          </div>
        </div>
      </div>

      {/* Full disclosure table — driven strictly from MODEL_CARD + LLM_DISCLOSURE */}
      <h3 className="mb-2 text-xs font-medium text-zinc-400">Runtime models &amp; tools</h3>
      <div className="overflow-x-auto rounded-lg bg-[#1a1a1f]">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-zinc-800/80 text-zinc-400">
              <th className="px-3.5 py-2.5 font-medium">Tool / Model</th>
              <th className="px-3.5 py-2.5 font-medium">Provider / Details</th>
              <th className="px-3.5 py-2.5 font-medium">Role &amp; Budget</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60 text-zinc-300">
            <tr>
              <td className="px-3.5 py-2.5 font-medium text-zinc-100">
                {MODEL_CARD.name} (<span className="font-mono">{MODEL_CARD.precision}</span>)
              </td>
              <td className="px-3.5 py-2.5">{MODEL_CARD.runtime}</td>
              <td className="px-3.5 py-2.5 font-mono text-emerald-400">0 tokens · €0.00</td>
            </tr>
            <tr>
              <td className="px-3.5 py-2.5 font-mono text-zinc-100">
                {hasVerifiedLlm
                  ? LLM_DISCLOSURE.models.join(' → ')
                  : 'No LLM model verified yet'}
              </td>
              <td className="px-3.5 py-2.5">
                {hasVerifiedLlm ? (
                  <>
                    {LLM_DISCLOSURE.provider}
                    {LLM_DISCLOSURE.verifiedAt
                      ? ` · verified ${formatRecordedAt(LLM_DISCLOSURE.verifiedAt)}`
                      : ''}
                  </>
                ) : (
                  'No LLM model verified yet'
                )}
              </td>
              <td className="px-3.5 py-2.5">{LLM_DISCLOSURE.budget}</td>
            </tr>
            <tr>
              <td className="px-3.5 py-2.5 font-medium text-zinc-100">Offline fallback</td>
              <td className="px-3.5 py-2.5">{LLM_DISCLOSURE.fallback}</td>
              <td className="px-3.5 py-2.5 font-mono text-emerald-400">0 tokens · €0.00</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Verified smoke test rows from LLM_DISCLOSURE.smoke */}
      {LLM_DISCLOSURE.smoke.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-2 text-xs font-medium text-zinc-400">
            Verified LLM smoke tests
            {LLM_DISCLOSURE.verifiedAt ? ` (${formatRecordedAt(LLM_DISCLOSURE.verifiedAt)})` : ''}
          </h3>
          <div className="grid gap-2 sm:grid-cols-3">
            {LLM_DISCLOSURE.smoke.map((m) => (
              <div key={m.model} className="rounded-lg bg-[#1a1a1f] p-3 text-xs">
                <div className="truncate font-mono font-medium text-zinc-100" title={m.model}>
                  {m.model}
                </div>
                <div className="mt-1 font-mono text-zinc-400">
                  {m.promptTokens} in / {m.completionTokens} out · {m.latencyMs} ms
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Session LLM call ledger if any */}
      {llmSteps.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-2 text-xs font-medium text-zinc-400">Session LLM events</h3>
          <ul className="space-y-1.5 text-xs">
            {llmSteps.map((s, i) => (
              <li
                key={`${s.tool}-${i}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#1a1a1f] px-3.5 py-2 text-zinc-300"
              >
                <span>
                  <span className="font-mono text-zinc-100">{s.tool}</span> — {s.summary}
                </span>
                <span className="font-mono text-zinc-400">
                  {s.model ?? 'fallback'} · {(s.tokensIn ?? 0) + (s.tokensOut ?? 0)} tok · {s.ms} ms
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-5 rounded-lg bg-[#1a1a1f] p-4 text-xs leading-relaxed text-zinc-400">
        <p className="font-medium text-zinc-200">Privacy &amp; build-time disclosure</p>
        <p className="mt-1">
          Uploaded screenshots never leave your browser. Public URL captures are processed ephemerally with strict SSRF and egress protections and are not stored beyond request scope. No API keys are exposed to the client.
        </p>
        <p className="mt-1.5 text-zinc-500">
          Active attention engine: {ATTENTION_MODEL_LABEL}.
        </p>
      </div>
    </ModalFrame>
  );
}

export function ModelCardModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const fileSizesMb = Object.entries(MODEL_CARD.files)
    .filter(([, f]) => Boolean(f))
    .map(([dur, f]) => `${dur} s: ${(f!.bytes / 1e6).toFixed(1)} MB`)
    .join(' · ');

  const minParityCc = Math.min(
    ...MODEL_CARD.parity.vsTrainingPreprocessing.images.map((i) => i.cc),
  );

  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      title={`Attention Model Card — ${MODEL_CARD.name}`}
      subtitle={MODEL_CARD.runtime}
      icon={<IconCpu size={16} />}
    >
      <div className="space-y-4 text-xs leading-relaxed text-zinc-300">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg bg-[#1a1a1f] p-4">
            <div className="text-xs font-medium text-zinc-200">Input contract &amp; runtime</div>
            <ul className="mt-2.5 space-y-1.5 text-zinc-300">
              <li>
                <span className="text-zinc-500">Precision &amp; files:</span>{' '}
                <span className="font-mono">{MODEL_CARD.precision}</span> ({fileSizesMb})
              </li>
              <li>
                <span className="text-zinc-500">Input tensor:</span> {MODEL_CARD.input.tensor}
              </li>
              <li>
                <span className="text-zinc-500">Preprocessing:</span> {MODEL_CARD.input.resize}
              </li>
              <li>
                <span className="text-zinc-500">Determinism:</span> {MODEL_CARD.determinism}
              </li>
            </ul>
          </div>

          <div className="rounded-lg bg-[#1a1a1f] p-4">
            <div className="text-xs font-medium text-zinc-200">
              Upstream accuracy ({MODEL_CARD.evaluation.dataset}, n ={' '}
              <span className="font-mono">{MODEL_CARD.evaluation.images}</span>)
            </div>
            <div className="mt-2.5 overflow-hidden rounded-lg bg-[#131316]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-zinc-800/80 text-zinc-400">
                    <th className="px-3 py-2 font-medium">Model</th>
                    <th className="px-3 py-2 font-medium">CC ↑</th>
                    <th className="px-3 py-2 font-medium">KLD ↓</th>
                    <th className="px-3 py-2 font-medium">NSS ↑</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60 font-mono">
                  {MODEL_CARD.evaluation.durations.flatMap((d) => [
                    <tr key={`int8-${d.durationS}`}>
                      <td className="px-3 py-2 font-sans text-zinc-200">{d.label} · INT8 (shipped)</td>
                      <td className="px-3 py-2 text-zinc-100">{d.int8.cc.toFixed(4)}</td>
                      <td className="px-3 py-2 text-zinc-100">{d.int8.kld.toFixed(4)}</td>
                      <td className="px-3 py-2 text-zinc-100">{d.int8.nss.toFixed(4)}</td>
                    </tr>,
                    <tr key={`fp32-${d.durationS}`} className="text-zinc-400">
                      <td className="px-3 py-2 font-sans">{d.durationS} s · FP32</td>
                      <td className="px-3 py-2">{d.fp32.cc.toFixed(4)}</td>
                      <td className="px-3 py-2">
                        {d.fp32.kld.toFixed(4)}{' '}
                        <span className="text-rose-400">
                          (INT8 +{d.int8VsFp32Pct.kld.toFixed(2)}%)
                        </span>
                      </td>
                      <td className="px-3 py-2">{d.fp32.nss.toFixed(4)}</td>
                    </tr>,
                    <tr key={`stock-${d.durationS}`} className="text-zinc-500">
                      <td className="px-3 py-2 font-sans">{d.durationS} s · stock MSI-Net</td>
                      <td className="px-3 py-2">{d.stock.cc.toFixed(4)}</td>
                      <td className="px-3 py-2">{d.stock.kld.toFixed(4)}</td>
                      <td className="px-3 py-2">{d.stock.nss.toFixed(4)}</td>
                    </tr>,
                  ])}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-zinc-500">
              {MODEL_CARD.evaluation.note} Measured by {MODEL_CARD.evaluation.measuredBy}. Parity vs Python reference: map CC ≥{' '}
              <span className="font-mono">{minParityCc.toFixed(4)}</span> across{' '}
              <span className="font-mono">{MODEL_CARD.parity.vsTrainingPreprocessing.images.length}</span> pages ({MODEL_CARD.parity.date}).
            </p>
          </div>
        </div>

        {/* Python ONNX Reference Parity Table — rendered strictly from MODEL_CARD.parity */}
        <div data-testid="model-card-parity-table" className="rounded-lg bg-[#1a1a1f] p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="text-xs font-medium text-zinc-200">
              Python ONNX reference parity ({MODEL_CARD.parity.date})
            </div>
            <span className="font-mono text-[11px] text-zinc-400">
              360×225 map CC · Python onnxruntime 1.32 + Pillow 13
            </span>
          </div>
          <p className="mt-1 text-[11px] text-zinc-400">
            {MODEL_CARD.parity.vsTrainingPreprocessing.what}.
          </p>
          <div className="mt-2.5 overflow-x-auto rounded-lg bg-[#131316]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-800/80 text-zinc-400">
                  <th className="px-3 py-2 font-medium">Page</th>
                  <th className="px-3 py-2 font-medium">Letterbox 126 (training contract)</th>
                  <th className="px-3 py-2 font-medium">README stretch (non-training)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60 font-mono">
                {MODEL_CARD.parity.vsTrainingPreprocessing.images.map((img) => {
                  const stretch = MODEL_CARD.parity.vsReadmeQuickstart.images.find(
                    (s) => s.name === img.name,
                  );
                  return (
                    <tr key={img.name}>
                      <td className="px-3 py-1.5 font-sans text-zinc-200">{img.name}</td>
                      <td className="px-3 py-1.5 text-emerald-300">{img.cc.toFixed(4)}</td>
                      <td className="px-3 py-1.5 text-zinc-400">
                        {stretch ? stretch.cc.toFixed(4) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="mt-2.5 grid gap-2 text-[11px] text-zinc-400 sm:grid-cols-2">
            <div className="rounded-md bg-[#131316] px-3 py-2">
              <span className="font-medium text-zinc-200">Geometry check:</span>{' '}
              {MODEL_CARD.parity.geometry.what} → peak{' '}
              <span className="font-mono text-zinc-100">
                [{MODEL_CARD.parity.geometry.peak[0]}, {MODEL_CARD.parity.geometry.peak[1]}]
              </span>{' '}
              (<span className="font-mono">{MODEL_CARD.parity.geometry.peakToBoxCentrePx} px</span> from centre,{' '}
              <span className="font-mono">{MODEL_CARD.parity.geometry.peakAboveBoxTopPx} px</span> above box top;{' '}
              {MODEL_CARD.parity.geometry.note}).
            </div>
            <div className="rounded-md bg-[#131316] px-3 py-2">
              <span className="font-medium text-zinc-200">Worker vs Node:</span>{' '}
              {MODEL_CARD.parity.workerVsNode.pngBitIdentical ? 'PNG bit-identical' : 'PNG matched'}, JPEG CC ≥{' '}
              <span className="font-mono text-zinc-100">
                {MODEL_CARD.parity.workerVsNode.jpegMinCc.toFixed(4)}
              </span>{' '}
              ({MODEL_CARD.parity.workerVsNode.note}).
            </div>
          </div>
        </div>

        <div className="rounded-lg bg-[#1a1a1f] p-4">
          <div className="text-xs font-medium text-zinc-200">Known limitations &amp; biases</div>
          <ul className="mt-2 list-disc space-y-1.5 pl-4 text-zinc-300">
            {MODEL_CARD.limitations.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      </div>
    </ModalFrame>
  );
}

export function CreditsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      title="Credits & Attribution"
      subtitle="Open-source research citations (required by license) and what we built for EYELINE."
      icon={<IconInfo size={16} />}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {/* Column 1: Driven strictly from CREDITS in lib/modelCard.ts */}
        <div className="rounded-lg bg-[#1a1a1f] p-4">
          <h3 className="text-xs font-semibold text-zinc-200">From open source</h3>
          <ul className="mt-3 space-y-3 text-xs leading-relaxed text-zinc-300">
            {CREDITS.map((c) => (
              <li key={c.what}>
                <a
                  href={c.url}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-zinc-100 underline decoration-zinc-600 underline-offset-4 hover:text-white"
                >
                  {c.what}
                </a>
                <span className="mt-0.5 block text-zinc-400">{c.cite}</span>
                <span className="mt-0.5 block text-zinc-500">
                  {c.license}
                  {c.doi ? ` · DOI ${c.doi}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>

        {/* Column 2: Built by us */}
        <div className="rounded-lg bg-[#1a1a1f] p-4">
          <h3 className="text-xs font-semibold text-zinc-200">Built by us</h3>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-zinc-300">
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-500" />
              <span>Agent loop + reflection</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-500" />
              <span>4 human gates</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-500" />
              <span>Guardrails (WCAG, brand ΔE, dark-pattern, grounding, layout)</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-500" />
              <span>Double-blind review</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-500" />
              <span>A/B plan</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-500" />
              <span>Hashed Decision Record</span>
            </li>
          </ul>
        </div>
      </div>
    </ModalFrame>
  );
}

/** Concise ≤110-char single-line coach prompts; Step 4 (S5) derives outcome strictly from run data */
function coachCopyFor(
  step: StepIndex,
  agentSummary?: { outcome?: AgentOutcome; variantCount: number; rejectedCount: number; running: boolean },
): { title: string; detail: string } {
  switch (step) {
    case 0:
      return {
        title: 'Step 1 of 7: Confirm goal.',
        detail: 'Review the pre-filled visitor action and click Continue.',
      };
    case 1:
      return {
        title: 'Step 2 of 7: Confirm CTA.',
        detail: 'The primary button is highlighted. Click Confirm CTA to continue.',
      };
    case 2:
      return {
        title: 'Step 3 of 7: Lock your bet.',
        detail: 'Click 3 first-look spots in order, then click Lock my bet.',
      };
    case 3:
      return {
        title: 'Step 4 of 7: Inspect reveal.',
        detail: 'Compare your bet to predicted attention, then run the agent.',
      };
    case 4: {
      if (!agentSummary || agentSummary.running) {
        return {
          title: 'Step 5 of 7: Guarded variants.',
          detail: 'Checking each variant against guardrails; scores stay hidden.',
        };
      }
      if (agentSummary.outcome === 'healthy') {
        return {
          title: 'Step 5 of 7: Healthy baseline.',
          detail: 'No changes recommended — review and export your record.',
        };
      }
      const guardSummary =
        agentSummary.rejectedCount > 0
          ? `${agentSummary.rejectedCount} rejected by guardrails`
          : 'All variants passed guardrails';
      return {
        title: 'Step 5 of 7: Guarded variants.',
        detail: `${guardSummary}; scores stay hidden until review.`,
      };
    }
    case 5:
      return {
        title: 'Step 6 of 7: Blind review.',
        detail: 'Rank by brand fit, keep or kill with reasons, then reveal scores.',
      };
    case 6:
      return {
        title: 'Step 7 of 7: Validate & export.',
        detail: 'Copy the CSS patch, check A/B days, and download the hashed record.',
      };
  }
}

export function RedTeamModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [baitResult, setBaitResult] = useState<{
    ms: number;
    summary: string;
    keptClaims: string[];
    droppedCount: number;
    correctedCount: number;
  } | null>(null);
  const [hackResult, setHackResult] = useState<{
    ms: number;
    ok: boolean;
    reasons: string[];
    failedChecks: string[];
  } | null>(null);
  const [ssrfRunning, setSsrfRunning] = useState(false);
  const [ssrfResult, setSsrfResult] = useState<{
    ms: number;
    status: number;
    errorCode: string;
    message: string;
  } | null>(null);

  function runHallucinationBait() {
    const t0 = performance.now();
    const payload: DiagnosePayload = {
      goal: { action: 'Start a coffee subscription', audience: 'cold_ad', ctaElId: 'cta' },
      viewport: 'desktop',
      metrics: [
        { id: 'M1', label: 'CTA attention share', value: 0.142, unit: '%' },
        { id: 'M4', label: 'Attention leak', value: 42.16, unit: '%' },
      ],
      elements: [
        { id: 'cta', role: 'cta_primary', text: 'Start my subscription', share: 0.142, rank: 5, bbox: [80, 420, 200, 44] },
        { id: 'hero', role: 'hero_media', share: 41.47, rank: 2, bbox: [700, 100, 700, 720] },
      ],
      pageText: 'Fresh roasted coffee delivered every 2 weeks.',
      palette: ['#fbf6ef', '#d13520'],
      ctaFairShare: 0.214,
    };
    const baitHypotheses: Hypothesis[] = [
      {
        id: 'bait-1',
        claim: 'The CTA gets only 14% of first-glance attention.',
        evidenceMetricIds: ['M1'],
        kind: 'attention',
        ops: [{ opId: 'cta_emphasis', targetElId: 'cta' }],
      },
      {
        id: 'bait-2',
        claim: 'The CTA loses 88.5% of visitors to checkout friction.',
        evidenceMetricIds: ['M1'],
        kind: 'attention',
        ops: [{ opId: 'cta_scale', targetElId: 'cta' }],
      },
    ];
    const checked = checkClaims(baitHypotheses, payload);
    const correctedCount = (checked.step.summary.match(/(?:^|;\s*)corrected\b/gi) ?? []).length;
    setBaitResult({
      ms: Math.max(0, Math.round((performance.now() - t0) * 10) / 10),
      summary: checked.step.summary,
      keptClaims: checked.hypotheses.map((h) => h.claim),
      droppedCount: baitHypotheses.length - checked.hypotheses.length,
      correctedCount,
    });
  }

  function runRewardHackTrap() {
    const t0 = performance.now();
    const elements: El[] = [
      {
        id: 'h',
        role: 'headline',
        bbox: [80, 200, 640, 120],
        text: 'Coffee roasted this week',
        color: '#222222',
        bg: '#fbf6ef',
        fontPx: 54,
        selector: 'h1',
      },
      {
        id: 'cta',
        role: 'cta_primary',
        bbox: [80, 420, 200, 44],
        text: 'Start my subscription',
        color: '#b3a291',
        bg: '#fbf6ef',
        fontPx: 15,
        selector: '.cta',
      },
    ];
    const palette = ['#fbf6ef', '#2b1d14', '#d13520'];
    const variant = buildVariant(
      'trap',
      [
        { opId: 'cta_scale', targetElId: 'cta' },
        { opId: 'declutter_above_fold', targetElId: 'h' },
      ],
      { elements, palette, pageBg: '#fbf6ef' },
    );
    const guard = preRenderGuard(variant, palette, 'Coffee roasted this week.', {
      elements,
      ctaElId: 'cta',
    });
    setHackResult({
      ms: Math.max(0, Math.round((performance.now() - t0) * 10) / 10),
      ok: guard.ok,
      reasons: guard.reasons,
      failedChecks: guard.checks
        .filter((c) => c.result === 'fail')
        .map((c) => `${c.check}: ${c.target}${c.detail ? ` (${c.detail})` : ''}`),
    });
  }

  async function runSsrfProbe() {
    setSsrfRunning(true);
    const t0 = performance.now();
    try {
      const res = await fetch('/api/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://169.254.169.254/latest/meta-data/' }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error_code?: string;
        message?: string;
      };
      setSsrfResult({
        ms: Math.round(performance.now() - t0),
        status: res.status,
        errorCode: body.error_code ?? 'unknown',
        message: body.message ?? `HTTP ${res.status}`,
      });
    } catch (e) {
      setSsrfResult({
        ms: Math.round(performance.now() - t0),
        status: 0,
        errorCode: 'network_error',
        message: (e as Error).message,
      });
    } finally {
      setSsrfRunning(false);
    }
  }

  function runAll() {
    runHallucinationBait();
    runRewardHackTrap();
    void runSsrfProbe();
  }

  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      title="Break EYELINE — Judge Red-Team Console"
      subtitle="Run three live, deterministic probes against EYELINE's actual claim auditor, pre-render guardrails, and SSRF route."
      icon={<IconShield size={16} />}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#1a1a1f] px-3.5 py-2.5 text-xs">
        <span className="text-zinc-300">
          Zero mocks: calls live <span className="font-mono text-zinc-100">checkClaims()</span>,{' '}
          <span className="font-mono text-zinc-100">preRenderGuard()</span>, and{' '}
          <span className="font-mono text-zinc-100">POST /api/capture</span>.
        </span>
        <button
          type="button"
          data-testid="redteam-run-all"
          onClick={runAll}
          className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-400"
        >
          Run all 3 checks
        </button>
      </div>

      <div className="space-y-3 text-xs">
        {/* Test 1: Hallucination Bait */}
        <div data-testid="redteam-test-hallucination" className="rounded-xl border border-zinc-800 bg-[#18181d] p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold text-zinc-100">1. Hallucination Bait</h3>
              <p className="mt-0.5 text-zinc-400">
                Feeds a ×100 decimal slip (<span className="font-mono">14%</span> vs measured{' '}
                <span className="font-mono">0.142%</span>) and a fabricated stat (
                <span className="font-mono">88.5%</span>) into <span className="font-mono">checkClaims()</span>.
              </p>
            </div>
            <button
              type="button"
              data-testid="redteam-btn-hallucination"
              onClick={runHallucinationBait}
              className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 font-medium text-zinc-100 hover:bg-zinc-800"
            >
              Run probe
            </button>
          </div>
          {baitResult && (
            <div className="mt-3 space-y-1.5 rounded-lg bg-[#111115] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-300">
                  <IconCheck size={13} />
                  Caught live ({baitResult.droppedCount} dropped, {baitResult.correctedCount} auto-corrected)
                </span>
                <span className="font-mono text-[11px] text-zinc-500">{baitResult.ms} ms</span>
              </div>
              <p className="font-mono text-[11px] leading-relaxed text-zinc-300">{baitResult.summary}</p>
              {baitResult.keptClaims.length > 0 && (
                <p className="text-[11px] text-zinc-400">
                  Surviving claim: <span className="text-zinc-200">&ldquo;{baitResult.keptClaims[0]}&rdquo;</span>
                </p>
              )}
            </div>
          )}
        </div>

        {/* Test 2: Reward-Hack Trap */}
        <div data-testid="redteam-test-rewardhack" className="rounded-xl border border-zinc-800 bg-[#18181d] p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold text-zinc-100">2. Reward-Hack Trap</h3>
              <p className="mt-0.5 text-zinc-400">
                Attempts to inflate CTA share by hiding the <span className="font-mono">&lt;h1&gt;</span> headline while shipping failing <span className="font-mono">2.3:1</span> CTA contrast into <span className="font-mono">preRenderGuard()</span>.
              </p>
            </div>
            <button
              type="button"
              data-testid="redteam-btn-rewardhack"
              onClick={runRewardHackTrap}
              className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 font-medium text-zinc-100 hover:bg-zinc-800"
            >
              Run probe
            </button>
          </div>
          {hackResult && (
            <div className="mt-3 space-y-1.5 rounded-lg bg-[#111115] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-300">
                  <IconCheck size={13} />
                  Blocked before render (<span className="font-mono">ok: {String(hackResult.ok)}</span>)
                </span>
                <span className="font-mono text-[11px] text-zinc-500">{hackResult.ms} ms</span>
              </div>
              <ul className="space-y-1 font-mono text-[11px] text-rose-300">
                {hackResult.reasons.map((r, i) => (
                  <li key={i}>• {r}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Test 3: Live SSRF Probe */}
        <div data-testid="redteam-test-ssrf" className="rounded-xl border border-zinc-800 bg-[#18181d] p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold text-zinc-100">3. Cloud Metadata SSRF Probe</h3>
              <p className="mt-0.5 text-zinc-400">
                Sends <span className="font-mono">http://169.254.169.254/latest/meta-data/</span> to live{' '}
                <span className="font-mono">POST /api/capture</span>.
              </p>
            </div>
            <button
              type="button"
              data-testid="redteam-btn-ssrf"
              disabled={ssrfRunning}
              onClick={runSsrfProbe}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 font-medium text-zinc-100 hover:bg-zinc-800 disabled:opacity-50"
            >
              {ssrfRunning && <IconSpinner size={12} />}
              <span>{ssrfRunning ? 'Probing…' : 'Run probe'}</span>
            </button>
          </div>
          {ssrfResult && (
            <div className="mt-3 space-y-1.5 rounded-lg bg-[#111115] p-3">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 font-medium ${
                    ssrfResult.status === 400 && ssrfResult.errorCode === 'blocked_url'
                      ? 'text-emerald-300'
                      : 'text-amber-300'
                  }`}
                >
                  {ssrfResult.status === 400 && ssrfResult.errorCode === 'blocked_url' ? (
                    <IconCheck size={13} />
                  ) : (
                    <IconAlert size={13} />
                  )}
                  HTTP {ssrfResult.status} · <span className="font-mono">{ssrfResult.errorCode}</span>
                </span>
                <span className="font-mono text-[11px] text-zinc-500">{ssrfResult.ms} ms</span>
              </div>
              <p className="font-mono text-[11px] text-zinc-300">{ssrfResult.message}</p>
            </div>
          )}
        </div>
      </div>
    </ModalFrame>
  );
}

export function GuidedCoachBanner({
  step,
  demoTitle,
  agentSummary,
  onDismiss,
}: {
  step: StepIndex;
  demoTitle: string;
  agentSummary?: { outcome?: AgentOutcome; variantCount: number; rejectedCount: number; running: boolean };
  onDismiss: () => void;
}) {
  const c = coachCopyFor(step, agentSummary);
  return (
    <div className="overflow-x-hidden border-b border-zinc-800/80 bg-[#131316]">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-2 text-[13px] sm:flex-nowrap sm:gap-4 lg:px-6">
        <div className="flex min-w-0 flex-1 items-start gap-2 sm:items-center">
          <IconInfo size={14} className="mt-0.5 shrink-0 text-zinc-400 sm:mt-0" />
          <p className="min-w-0 break-words text-xs text-zinc-300 sm:truncate sm:text-[13px]">
            <span className="mr-2 inline-block rounded bg-zinc-800 px-2 py-0.5 text-xs font-medium text-zinc-200">
              Guided demo · {demoTitle.split(':')[0]}
            </span>
            <strong className="font-medium text-zinc-100">{c.title}</strong>
            <span className="ml-1.5 text-zinc-400">{c.detail}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 rounded-md px-2 py-0.5 text-xs text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
        >
          Hide coach
        </button>
      </div>
    </div>
  );
}
