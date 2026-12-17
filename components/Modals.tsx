'use client';
import { useEffect } from 'react';
import type { AgentStep } from '@/lib/contracts';
import { ATTENTION_MODEL_LABEL } from '@/lib/engine/modelFiles';
import { MODEL_CARD } from '@/lib/modelCard';
import type { HudSummary, StepIndex } from './types';
import { IconCpu, IconInfo, IconShield, IconX } from './Icons';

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

  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      title="AI Disclosure & Frugality Ledger"
      subtitle="Transparent accounting of every model, fallback, and token in this session."
      icon={<IconShield size={16} />}
    >
      {/* Live session counters (inner cards: bg shift, no second border, radius 8) */}
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg bg-[#1a1a1f] p-3">
          <div className="text-xs text-zinc-400">LLM calls</div>
          <div className="mt-1 font-mono text-lg font-semibold text-zinc-100">
            {hud.llmCalls} / {hud.maxLlmCalls}
          </div>
        </div>
        <div className="rounded-lg bg-[#1a1a1f] p-3">
          <div className="text-xs text-zinc-400">Total tokens</div>
          <div className="mt-1 font-mono text-lg font-semibold text-zinc-100">
            {hud.tokens.toLocaleString()}
          </div>
        </div>
        <div className="rounded-lg bg-[#1a1a1f] p-3">
          <div className="text-xs text-zinc-400">Runtime mode</div>
          <div className="mt-1 truncate text-sm font-semibold text-zinc-100">
            {hud.offline ? 'Offline rules' : hud.model === '—' ? 'Ready (0 calls)' : hud.model}
          </div>
        </div>
        <div className="rounded-lg bg-[#1a1a1f] p-3">
          <div className="text-xs text-zinc-400">Estimated cost</div>
          <div className="mt-1 font-mono text-lg font-semibold text-emerald-400">
            €{hud.costEur.toFixed(2)}
          </div>
        </div>
      </div>

      {/* Full disclosure table */}
      <h3 className="mb-2 text-xs font-medium text-zinc-400">Runtime models &amp; tools</h3>
      <div className="overflow-x-auto rounded-lg bg-[#1a1a1f]">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-zinc-800/80 text-zinc-400">
              <th className="px-3.5 py-2.5 font-medium">Tool / Model</th>
              <th className="px-3.5 py-2.5 font-medium">Provider / License</th>
              <th className="px-3.5 py-2.5 font-medium">Role</th>
              <th className="px-3.5 py-2.5 font-medium">Budget per run</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60 text-zinc-300">
            <tr>
              <td className="px-3.5 py-2.5 font-medium text-zinc-100">
                Foveacast V3 (MSI-Net / UEyes, INT8)
              </td>
              <td className="px-3.5 py-2.5">Open weights (MIT; UEyes CC BY 4.0) · local WASM</td>
              <td className="px-3.5 py-2.5">Attention map &amp; scanpath in your browser</td>
              <td className="px-3.5 py-2.5 font-mono text-emerald-400">0 tokens · €0.00</td>
            </tr>
            <tr>
              <td className="px-3.5 py-2.5 font-mono text-zinc-100">openai/gpt-oss-120b</td>
              <td className="px-3.5 py-2.5">Groq (free tier, server-proxied)</td>
              <td className="px-3.5 py-2.5">Diagnose &amp; reflect (hypothesis selection)</td>
              <td className="px-3.5 py-2.5 font-mono">≤ 2 calls</td>
            </tr>
            <tr>
              <td className="px-3.5 py-2.5 font-mono text-zinc-100">
                gpt-oss-20b → qwen3.8-27b → Workers AI
              </td>
              <td className="px-3.5 py-2.5">Groq / Cloudflare free fallbacks</td>
              <td className="px-3.5 py-2.5">Automatic fallback on rate limit or error</td>
              <td className="px-3.5 py-2.5 text-zinc-400">On error only</td>
            </tr>
            <tr>
              <td className="px-3.5 py-2.5 font-medium text-zinc-100">Deterministic offline rules</td>
              <td className="px-3.5 py-2.5">EYELINE local engine (MIT)</td>
              <td className="px-3.5 py-2.5">Zero-token hypothesis fallback &amp; demos</td>
              <td className="px-3.5 py-2.5 font-mono text-emerald-400">0 tokens · €0.00</td>
            </tr>
            <tr>
              <td className="px-3.5 py-2.5 font-medium text-zinc-100">Playwright + Chromium</td>
              <td className="px-3.5 py-2.5">Open source · Vercel free plan</td>
              <td className="px-3.5 py-2.5">Live page capture &amp; variant rendering</td>
              <td className="px-3.5 py-2.5 font-mono">1 capture + ≤ 2 renders</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Live LLM call ledger if any */}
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
          Build-time AI declared: Claude Code (Anthropic) for engine, agent loop, API routes, and test suite; Antigravity (Google) for frontend interface. Active attention engine: {ATTENTION_MODEL_LABEL}.
        </p>
      </div>
    </ModalFrame>
  );
}

export function ModelCardModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      title="Attention Model Card — Foveacast V3 (MSI-Net / UEyes)"
      subtitle="Trained on real human eye-tracking of user interfaces. Runs locally in your browser."
      icon={<IconCpu size={16} />}
    >
      <div className="space-y-4 text-xs leading-relaxed text-zinc-300">
        <div className="rounded-lg bg-[#1a1a1f] p-3.5 text-zinc-300">
          <strong className="font-semibold text-zinc-100">Honest scope:</strong> This model predicts{' '}
          <em>bottom-up visual attention</em> in the first 1–3 seconds. Attention is not intent, comprehension, or conversion. Treat every variant improvement as a hypothesis to validate with the S7 A/B plan.
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg bg-[#1a1a1f] p-4">
            <div className="text-xs font-medium text-zinc-200">Architecture &amp; training data</div>
            <ul className="mt-2.5 space-y-1.5 text-zinc-300">
              <li>
                <span className="text-zinc-500">Backbone:</span> MSI-Net (contextual encoder–decoder, Kroner et al., 2020, MIT)
              </li>
              <li>
                <span className="text-zinc-500">Fine-tuning dataset:</span> UEyes UI eye-tracking dataset (Jiang et al., CHI 2023, CC BY 4.0)
              </li>
              <li>
                <span className="text-zinc-500">Quantization:</span> INT8 ONNX (<span className="font-mono">~31.7 MB</span> per duration), SHA-256 verified and cached locally
              </li>
              <li>
                <span className="text-zinc-500">Determinism:</span> {MODEL_CARD.determinism}
              </li>
            </ul>
          </div>

          <div className="rounded-lg bg-[#1a1a1f] p-4">
            <div className="text-xs font-medium text-zinc-200">
              Upstream accuracy (UEyes held-out test split, n = {MODEL_CARD.evaluation.images})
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
                        {d.fp32.kld.toFixed(4)} <span className="text-rose-400">(INT8 +{d.int8VsFp32Pct.kld.toFixed(2)}%)</span>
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
              {MODEL_CARD.evaluation.note} Measured by the {MODEL_CARD.evaluation.measuredBy}. Our preprocessing matches the
              training loader: map CC ≥ {Math.min(...MODEL_CARD.parity.vsTrainingPreprocessing.images.map((i) => i.cc)).toFixed(4)} vs a
              Python onnxruntime reference on 5 pages.
            </p>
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
      subtitle="What comes from open-source research and what we built for EYELINE."
      icon={<IconInfo size={16} />}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-lg bg-[#1a1a1f] p-4">
          <h3 className="text-xs font-semibold text-zinc-200">From open source</h3>
          <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-zinc-300">
            <li>
              <strong className="font-medium text-zinc-100">Foveacast</strong>
              <span className="block text-zinc-400">MIT license · Ken Hawkins</span>
            </li>
            <li>
              <strong className="font-medium text-zinc-100">MSI-Net</strong>
              <span className="block text-zinc-400">Kroner et al. 2020 · MIT license</span>
            </li>
            <li>
              <strong className="font-medium text-zinc-100">UEyes dataset</strong>
              <span className="block text-zinc-400">Jiang et al., CHI &apos;23 · CC BY 4.0</span>
            </li>
          </ul>
        </div>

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
              <span>Guardrails (WCAG, brand ΔE, dark-pattern, grounding)</span>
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

/** Concise ≤110-char single-line coach prompts for 1280px displays */
const COACH_COPY: Record<StepIndex, { title: string; detail: string }> = {
  0: {
    title: 'Step 1 of 7: Confirm goal.',
    detail: 'Review Brewly’s pre-filled visitor action and click Continue.',
  },
  1: {
    title: 'Step 2 of 7: Confirm CTA.',
    detail: 'The primary button is highlighted. Click Confirm CTA to continue.',
  },
  2: {
    title: 'Step 3 of 7: Lock your bet.',
    detail: 'Click 3 first-look spots in order, then click Lock my bet.',
  },
  3: {
    title: 'Step 4 of 7: Inspect reveal.',
    detail: 'Compare your bet to predicted attention, then run the agent.',
  },
  4: {
    title: 'Step 5 of 7: Guarded variants.',
    detail: 'V3 is blocked by palette guardrails; scores stay hidden until review.',
  },
  5: {
    title: 'Step 6 of 7: Blind review.',
    detail: 'Rank by brand fit, keep or kill with reasons, then reveal scores.',
  },
  6: {
    title: 'Step 7 of 7: Validate & export.',
    detail: 'Copy the CSS patch, check A/B days, and download the hashed record.',
  },
};

export function GuidedCoachBanner({
  step,
  demoTitle,
  onDismiss,
}: {
  step: StepIndex;
  demoTitle: string;
  onDismiss: () => void;
}) {
  const c = COACH_COPY[step];
  return (
    <div className="border-b border-zinc-800/80 bg-[#131316]">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-2 text-[13px] lg:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <IconInfo size={14} className="shrink-0 text-zinc-400" />
          <p className="truncate text-zinc-300">
            <span className="mr-2 rounded bg-zinc-800 px-2 py-0.5 text-xs font-medium text-zinc-200">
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
