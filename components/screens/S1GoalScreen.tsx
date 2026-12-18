'use client';
import { useEffect, useRef, useState } from 'react';
import type { Audience, DemoSlug, GoalContract, ModelLoadState, RunSource } from '@/lib/contracts';
import { DEMOS } from '@/lib/client/demo';
import type { CaptureErrorBanner } from '../types';
import {
  IconAlert,
  IconArrowRight,
  IconCheck,
  IconCpu,
  IconGlobe,
  IconSpinner,
  IconUpload,
} from '../Icons';

export type S1SubmitPayload = {
  source: RunSource;
  url?: string;
  demoSlug?: DemoSlug;
  file?: File;
  action: string;
  audience: Audience;
  baseline?: number;
  dailyVisitors?: number;
};

export type S1GoalScreenProps = {
  modelState: ModelLoadState;
  onRetryModel: () => void;
  initialGoal?: GoalContract;
  initialDemoSlug?: DemoSlug | null;
  hideSubtitle?: boolean;
  errorBanner?: CaptureErrorBanner | null;
  onDismissError: () => void;
  onSelectDemo: (slug: DemoSlug) => Promise<{
    action: string;
    audience: Audience;
    baseline: number;
    dailyVisitors: number;
    title: string;
  } | null>;
  onUploadFile: (file: File) => Promise<{ width: number; height: number; blocks: number; cropped?: boolean } | null>;
  onProceed: (payload: S1SubmitPayload) => void;
  busy?: boolean;
};

const LIVE_URL_CHIPS = [
  {
    id: 'brewly-live',
    label: 'Try live: Brewly page (~12s)',
    url: 'https://eyeline-five.vercel.app/demo-sites/brewly/index.html',
    defaultAction: 'Start a coffee subscription',
  },
  {
    id: 'example-live',
    label: 'Try live: example.com',
    url: 'https://example.com',
    defaultAction: 'Click Learn more',
  },
] as const;

const DEMO_META: Record<
  DemoSlug,
  { thumb: string; tag: string; detail: string }
> = {
  brewly: {
    thumb: '/demo/brewly/desktop.jpg',
    tag: '2-minute guided demo',
    detail: 'Coffee subscription page with a muted CTA beside a large hero illustration.',
  },
  ledgerly: {
    thumb: '/demo/ledgerly/desktop.jpg',
    tag: 'B2B SaaS',
    detail: 'Invoicing page with busy navigation, badges, and a dense logo cloud.',
  },
  pulse: {
    thumb: '/demo/pulse/desktop.jpg',
    tag: 'Control page',
    detail: 'Clean layout with clear visual hierarchy for baseline comparison.',
  },
};

function validateAndNormalizeUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a public landing page URL, or choose a demo below.' };
  }
  if (/\s/.test(trimmed)) {
    return { ok: false, error: 'URLs cannot contain spaces.' };
  }
  const schemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//);
  if (schemeMatch && schemeMatch[1].toLowerCase() !== 'http' && schemeMatch[1].toLowerCase() !== 'https') {
    return { ok: false, error: 'Use an http:// or https:// URL.' };
  }
  const hasScheme = Boolean(schemeMatch);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: 'That does not look like a valid public URL.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Use an http:// or https:// URL.' };
  }

  const rawHost = parsed.hostname.toLowerCase();
  const host = rawHost.replace(/^\[|\]$/g, '');

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '127.0.0.1' ||
    /^127\./.test(host) ||
    /^169\.254\./.test(host) ||
    host === '::1' ||
    host === '0.0.0.0' ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    return {
      ok: false,
      error: 'Local, loopback, and cloud-metadata addresses (localhost, 127.0.0.1, 169.254.*, [::1]) are blocked for security.',
    };
  }

  if (!host.includes('.') || host.startsWith('.') || host.endsWith('.')) {
    return {
      ok: false,
      error: 'Enter a full public domain with a dot (for example, stripe.com or https://yourproduct.com).',
    };
  }

  return { ok: true, url: parsed.href };
}

export function S1GoalScreen({
  modelState,
  onRetryModel,
  initialGoal,
  initialDemoSlug = null,
  hideSubtitle = false,
  errorBanner,
  onDismissError,
  onSelectDemo,
  onUploadFile,
  onProceed,
  busy = false,
}: S1GoalScreenProps) {
  const [urlInput, setUrlInput] = useState(initialGoal?.url ?? '');
  const [selectedSource, setSelectedSource] = useState<RunSource | null>(initialGoal?.source ?? null);
  const [selectedDemo, setSelectedDemo] = useState<DemoSlug | null>(initialDemoSlug);
  const [uploadedInfo, setUploadedInfo] = useState<{
    name: string;
    width: number;
    height: number;
    blocks: number;
    cropped?: boolean;
  } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [demoLoading, setDemoLoading] = useState<DemoSlug | null>(null);
  const [dragOver, setDragOver] = useState(false);

  // Goal Contract fields (Gate 0)
  const [action, setAction] = useState(initialGoal?.action ?? '');
  const [audience, setAudience] = useState<Audience>(initialGoal?.audience ?? 'cold_ad');
  const [baselinePct, setBaselinePct] = useState(
    initialGoal?.baseline !== undefined ? String(Math.round(initialGoal.baseline * 1000) / 10) : '3',
  );
  const [dailyVisitors, setDailyVisitors] = useState(
    initialGoal?.dailyVisitors !== undefined ? String(initialGoal.dailyVisitors) : '500',
  );
  const [urlError, setUrlError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const goalFormRef = useRef<HTMLFormElement | null>(null);

  // Support Cmd+V (macOS) & Ctrl+V (Windows/Linux) screenshot paste anywhere on S1
  const pasteHandlerRef = useRef<(file: File) => void>(() => {});
  pasteHandlerRef.current = (file: File) => {
    void handleFilePicked(file);
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (items) {
        for (const item of Array.from(items)) {
          if (item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) {
              e.preventDefault();
              pasteHandlerRef.current(file);
              return;
            }
          }
        }
      }
      const files = e.clipboardData?.files;
      if (files && files.length > 0 && files[0].type.startsWith('image/')) {
        e.preventDefault();
        pasteHandlerRef.current(files[0]);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  async function handleFilePicked(file: File) {
    setUploadError(null);
    onDismissError();
    if (!file.type.startsWith('image/')) {
      setUploadError('Please upload a PNG, JPEG, or WebP screenshot.');
      return;
    }
    const info = await onUploadFile(file);
    if (!info) {
      setUploadError('Could not read that image. Try a standard PNG or JPEG.');
      return;
    }
    setUploadedInfo({ name: file.name || 'Pasted screenshot', ...info });
    setSelectedSource('upload');
    setSelectedDemo(null);
    if (!action.trim()) setAction('Click the primary call to action');
    setTimeout(() => goalFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 60);
  }

  function selectValidatedUrl(rawUrl: string, defaultAction?: string) {
    setUrlError(null);
    onDismissError();
    const checked = validateAndNormalizeUrl(rawUrl);
    if (!checked.ok) {
      setUrlError(checked.error);
      return;
    }
    setUrlInput(checked.url);
    setSelectedSource('url');
    setSelectedDemo(null);
    setUploadedInfo(null);
    if (defaultAction && !action.trim()) setAction(defaultAction);
    setTimeout(() => goalFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 60);
  }

  function handleUrlAnalyze(e: React.FormEvent) {
    e.preventDefault();
    selectValidatedUrl(urlInput);
  }

  async function handleDemoClick(slug: DemoSlug) {
    onDismissError();
    setUrlError(null);
    setUploadError(null);
    setDemoLoading(slug);
    try {
      const goal = await onSelectDemo(slug);
      if (goal) {
        setSelectedSource('demo');
        setSelectedDemo(slug);
        setUploadedInfo(null);
        setAction(goal.action);
        setAudience(goal.audience);
        setBaselinePct(String(Math.round(goal.baseline * 1000) / 10));
        setDailyVisitors(String(goal.dailyVisitors));
        setTimeout(() => goalFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 60);
      }
    } finally {
      setDemoLoading(null);
    }
  }

  function handleGoalSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSource || !action.trim()) return;
    let normalizedUrl: string | undefined;
    if (selectedSource === 'url') {
      const checked = validateAndNormalizeUrl(urlInput);
      if (!checked.ok) {
        setUrlError(checked.error);
        return;
      }
      normalizedUrl = checked.url;
    }
    const baseNum = parseFloat(baselinePct);
    const dailyNum = parseInt(dailyVisitors, 10);
    onProceed({
      source: selectedSource,
      url: normalizedUrl,
      demoSlug: selectedSource === 'demo' ? selectedDemo ?? undefined : undefined,
      action: action.trim(),
      audience,
      baseline: Number.isFinite(baseNum) && baseNum > 0 && baseNum < 100 ? baseNum / 100 : undefined,
      dailyVisitors: Number.isFinite(dailyNum) && dailyNum > 0 ? dailyNum : undefined,
    });
  }

  return (
    <div className="mx-auto w-full max-w-5xl min-w-0 overflow-x-hidden px-4 py-8 lg:px-6 lg:py-10">
      {/* Background model download status strip */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800/80 bg-[#131316] px-4 py-2.5 text-xs">
        <div className="flex items-center gap-2.5">
          <IconCpu size={15} className="shrink-0 text-zinc-400" />
          {modelState.status === 'loading' && (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-zinc-200">
                Loading the attention model, once, cached afterwards
              </span>
              <span className="font-mono text-zinc-400">
                {Math.round(modelState.fraction * 100)}%
                {modelState.totalBytes
                  ? ` (${(modelState.loadedBytes / 1e6).toFixed(1)} / ${(modelState.totalBytes / 1e6).toFixed(1)} MB)`
                  : ''}
                {modelState.fromCache ? ' · cache' : ''}
              </span>
            </div>
          )}
          {modelState.status === 'ready' && (
            <span className="flex items-center gap-2 text-zinc-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              Attention model ready in your browser (Foveacast V3 · <span className="font-mono">0</span> tokens · cached locally)
            </span>
          )}
          {modelState.status === 'idle' && (
            <span className="text-zinc-400">
              Attention model runs locally in your browser (starts downloading automatically).
            </span>
          )}
          {modelState.status === 'error' && (
            <span className="text-rose-300">
              Model download paused: {modelState.message} (demos still work offline)
            </span>
          )}
        </div>

        {modelState.status === 'loading' && (
          <div className="h-1.5 w-44 overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full rounded-full bg-amber-500 transition-all duration-200"
              style={{ width: `${Math.max(4, Math.round(modelState.fraction * 100))}%` }}
            />
          </div>
        )}
        {modelState.status === 'error' && (
          <button
            type="button"
            onClick={onRetryModel}
            className="rounded-lg bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
          >
            Retry download
          </button>
        )}
      </div>

      {/* API / Capture error recovery banner */}
      {errorBanner && (
        <div
          role="alert"
          className="mb-6 flex flex-wrap items-start justify-between gap-4 rounded-xl border border-rose-500/30 bg-rose-950/20 px-4 py-3.5 text-sm"
        >
          <div className="flex items-start gap-3">
            <IconAlert size={18} className="mt-0.5 shrink-0 text-rose-400" />
            <div>
              <p className="font-medium text-rose-200">{errorBanner.message}</p>
              <p className="mt-1 text-xs text-zinc-400">
                {errorBanner.suggestUpload
                  ? 'EYELINE never bypasses bot checks. Upload a screenshot to run the full perception and CSS patch workflow locally.'
                  : 'You can try another URL, upload a screenshot, or launch the offline guided demo below.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {errorBanner.suggestUpload && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
              >
                Upload a screenshot instead
              </button>
            )}
            {errorBanner.suggestDemo && (
              <button
                type="button"
                onClick={() => handleDemoClick('brewly')}
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
              >
                Run guided demo
              </button>
            )}
          </div>
        </div>
      )}

      {/* Hero Header: single dominant amber CTA until Goal Contract opens */}
      <div className="mb-8 flex flex-wrap items-end justify-between gap-6">
        <div className="min-w-0 max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
            See your landing page through a stranger&apos;s eyes.
          </h1>
          {!hideSubtitle && (
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">
              Trained on real human eye-tracking (MSI-Net/UEyes), EYELINE predicts pixel-level first-glance fixations in your browser — unlike general vision LLMs that guess hotspots from prose.
            </p>
          )}
        </div>
        <button
          type="button"
          data-testid="hero-brewly-demo-btn"
          disabled={demoLoading !== null}
          onClick={() => handleDemoClick('brewly')}
          className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold transition-colors disabled:opacity-50 ${
            selectedSource
              ? 'border border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-zinc-500 hover:bg-zinc-800'
              : 'bg-amber-500 text-zinc-950 hover:bg-amber-400'
          }`}
        >
          {demoLoading === 'brewly' ? (
            <IconSpinner size={15} />
          ) : null}
          <span>Run the 2-minute Brewly demo</span>
          <IconArrowRight size={15} />
        </button>
      </div>

      {/* Primary Inputs: URL + Screenshot Upload */}
      <div className="grid gap-4 md:grid-cols-2">
        {/* Card A: Analyze URL */}
        <form
          onSubmit={handleUrlAnalyze}
          className={`flex min-w-0 flex-col justify-between rounded-xl border p-5 transition-colors ${
            selectedSource === 'url'
              ? 'border-amber-500/60 bg-[#151519]'
              : 'border-zinc-800 bg-[#131316] hover:border-zinc-700'
          }`}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-medium text-zinc-100">
              <IconGlobe size={16} className="shrink-0 text-zinc-400" />
              <span>Analyze a live URL</span>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Captures desktop &amp; mobile above-the-fold, extracts DOM elements, and renders live guarded variants.
            </p>
            <div className="mt-4 flex gap-2">
              <label htmlFor="eyeline-url-input" className="sr-only">
                Landing page URL
              </label>
              <input
                id="eyeline-url-input"
                type="text"
                inputMode="url"
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  if (urlError) setUrlError(null);
                }}
                placeholder="stripe.com or https://yourproduct.com"
                className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
              />
              <button
                type="submit"
                className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-medium text-zinc-100 transition-colors hover:border-zinc-500 hover:bg-zinc-800"
              >
                Analyze
              </button>
            </div>
            {/* 1-click Live URL chips */}
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5" data-testid="live-url-chips">
              {LIVE_URL_CHIPS.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  data-testid={`live-chip-${chip.id}`}
                  onClick={() => selectValidatedUrl(chip.url, chip.defaultAction)}
                  className="rounded-md border border-zinc-800 bg-[#1a1a1f] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-zinc-600 hover:bg-zinc-800 hover:text-zinc-100"
                >
                  {chip.label}
                </button>
              ))}
            </div>
            {urlError && (
              <p role="alert" data-testid="url-inline-error" className="mt-2 text-xs text-rose-400">
                {urlError}
              </p>
            )}
          </div>
          <p className="mt-4 text-xs text-zinc-500">
            No login, no API key. Protected by SSRF &amp; egress guards.
          </p>
        </form>

        {/* Card B: Upload screenshot or design */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) handleFilePicked(f);
          }}
          className={`flex min-w-0 flex-col justify-between rounded-xl border border-dashed p-5 transition-colors ${
            dragOver
              ? 'border-amber-400 bg-amber-500/10'
              : selectedSource === 'upload'
                ? 'border-amber-500/60 bg-[#151519]'
                : 'border-zinc-700 bg-[#131316] hover:border-zinc-500'
          }`}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-medium text-zinc-100">
              <IconUpload size={16} className="shrink-0 text-zinc-400" />
              <span>Upload a screenshot or design</span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-zinc-400">
              Drop a Figma export or landing-page capture, browse files, or press{' '}
              <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px] text-zinc-300">
                Cmd+V
              </kbd>{' '}
              /{' '}
              <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px] text-zinc-300">
                Ctrl+V
              </kbd>{' '}
              to paste.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFilePicked(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-medium text-zinc-100 transition-colors hover:border-zinc-500 hover:bg-zinc-800"
              >
                {uploadedInfo ? 'Replace screenshot' : 'Choose image file'}
              </button>
              {uploadedInfo && (
                <span className="min-w-0 truncate text-xs text-emerald-400">
                  {uploadedInfo.name}{' '}
                  <span className="font-mono">
                    ({uploadedInfo.width}×{uploadedInfo.height}
                    {uploadedInfo.cropped ? ' · 16:10 hero crop' : ''})
                  </span>
                </span>
              )}
            </div>
            {uploadError && <p className="mt-2 text-xs text-rose-400">{uploadError}</p>}
          </div>
          <p className="mt-4 text-xs leading-relaxed text-zinc-500">
            Image stays in your browser (local ONNX). Only anonymized layout metrics go to Groq, or switch to 0-call Offline rules.
          </p>
        </div>
      </div>

      {/* Goal Contract Form (appears cleanly once a source is selected) */}
      {selectedSource && (
        <form
          ref={goalFormRef}
          onSubmit={handleGoalSubmit}
          data-testid="goal-contract-form"
          className="mt-6 rounded-xl border border-zinc-700 bg-[#141418] p-6"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-3">
            <div>
              <div className="mb-1 inline-flex items-center rounded-full bg-zinc-900 px-2.5 py-0.5 text-xs text-zinc-400">
                Human Gate 0 · Goal contract
              </div>
              <h2 className="text-base font-semibold text-zinc-100">Goal Contract</h2>
              <p className="text-xs text-zinc-400">
                Commit to one visitor outcome before inspecting attention maps or agent proposals.
              </p>
            </div>
            <span className="max-w-full truncate rounded-lg bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300">
              {selectedSource === 'demo' && selectedDemo
                ? `Demo: ${selectedDemo}`
                : selectedSource === 'upload'
                  ? `Upload: ${uploadedInfo?.name ?? 'screenshot'}`
                  : urlInput}
            </span>
          </div>

          <div className="grid gap-5 md:grid-cols-12">
            {/* Required Goal Action */}
            <div className="md:col-span-7">
              <label htmlFor="goal-action" className="block text-xs font-medium text-zinc-200">
                What ONE action should a first-time visitor take? <span className="text-zinc-400">*</span>
              </label>
              <input
                id="goal-action"
                type="text"
                required
                value={action}
                onChange={(e) => setAction(e.target.value)}
                placeholder="e.g., Start a free trial, Book a 15-minute demo, Subscribe to first box"
                className="mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
              />
            </div>

            {/* Audience Radio */}
            <div className="md:col-span-5">
              <span className="block text-xs font-medium text-zinc-200">Who lands here?</span>
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'cold_ad', label: 'Cold visitor from an ad' },
                    { id: 'returning', label: 'Returning user' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAudience(opt.id)}
                    aria-pressed={audience === opt.id}
                    className={`rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors ${
                      audience === opt.id
                        ? 'border-amber-500 bg-amber-500/15 text-amber-200'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Optional Baseline + Daily visitors */}
            <div className="md:col-span-3">
              <label htmlFor="goal-baseline" className="block text-xs font-medium text-zinc-300">
                Baseline conversion % <span className="text-zinc-500">(optional)</span>
              </label>
              <input
                id="goal-baseline"
                type="number"
                step="0.1"
                min="0.1"
                max="95"
                value={baselinePct}
                onChange={(e) => setBaselinePct(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-200 focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div className="md:col-span-3">
              <label htmlFor="goal-daily" className="block text-xs font-medium text-zinc-300">
                Daily visitors <span className="text-zinc-500">(optional)</span>
              </label>
              <input
                id="goal-daily"
                type="number"
                step="10"
                min="10"
                value={dailyVisitors}
                onChange={(e) => setDailyVisitors(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-200 focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div className="flex items-end justify-end md:col-span-6">
              <button
                type="submit"
                disabled={busy || !action.trim()}
                data-testid="goal-continue-btn"
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50 md:w-auto"
              >
                {busy ? (
                  <>
                    <IconSpinner size={15} />
                    <span>Starting…</span>
                  </>
                ) : (
                  <>
                    <span>
                      {selectedSource === 'url'
                        ? 'Capture live page'
                        : 'Continue to CTA confirmation'}
                    </span>
                    <IconArrowRight size={15} />
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* 3 Bundled Demo Runs (zero server calls) */}
      <section className="mt-10" aria-labelledby="demo-heading">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 id="demo-heading" className="text-sm font-semibold text-zinc-200">
              Instant bundled demos
            </h2>
            <p className="text-xs text-zinc-400">
              Complete 7-step flow with precomputed attention predictions and variant renders — zero server calls, works offline.
            </p>
          </div>
          <span className="text-xs text-zinc-500">3 fictional test pages</span>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {DEMOS.map((d) => {
            const meta = DEMO_META[d.slug];
            const isSelected = selectedSource === 'demo' && selectedDemo === d.slug;
            const isLoading = demoLoading === d.slug;
            return (
              <button
                key={d.slug}
                type="button"
                data-testid={`demo-card-${d.slug}`}
                onClick={() => handleDemoClick(d.slug)}
                disabled={demoLoading !== null}
                className={`group flex flex-col overflow-hidden rounded-xl border text-left transition-all ${
                  isSelected
                    ? 'border-amber-500 bg-[#17171c] ring-1 ring-amber-500/40'
                    : 'border-zinc-800 bg-[#131316] hover:border-zinc-600'
                }`}
              >
                <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-zinc-800/80 bg-zinc-950">
                  <img
                    src={meta.thumb}
                    alt={`${d.title} preview`}
                    className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.02]"
                  />
                  <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                    <span className="rounded-md bg-zinc-950/90 px-2.5 py-0.5 text-xs font-medium text-zinc-200">
                      {meta.tag}
                    </span>
                  </div>
                  {isSelected && (
                    <span className="absolute top-2.5 right-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-amber-500 text-zinc-950">
                      <IconCheck size={14} />
                    </span>
                  )}
                </div>

                <div className="flex flex-1 flex-col justify-between p-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-zinc-100">{d.title}</h3>
                      {isLoading && <IconSpinner size={14} className="text-zinc-300" />}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-400">{meta.detail}</p>
                  </div>
                  <div
                    className={`mt-3 flex items-center justify-between text-xs font-medium ${
                      isSelected ? 'text-amber-400' : 'text-zinc-300 group-hover:text-zinc-100'
                    }`}
                  >
                    <span>{isSelected ? 'Selected — confirm goal above' : 'Load demo'}</span>
                    <IconArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
