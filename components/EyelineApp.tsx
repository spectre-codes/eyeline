'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  isApiError,
  type AgentStep,
  type BBox,
  type CaptureOut,
  type Click,
  type DemoRun,
  type DemoSlug,
  type DurationS,
  type GoalContract,
  type Perception,
  type ReviewState,
  type RunSession,
  type Viewport,
} from '@/lib/contracts';
import { api } from '@/lib/client/api';
import { demoPerception, hydratePerception, loadDemoRun, replayDemoAgent } from '@/lib/client/demo';
import { backfillDemoRun } from '@/lib/agent/replay';
import { AGENT_BUDGET, hudFromSteps, runAgent } from '@/lib/agent/run';
import { browserAgentDeps } from '@/lib/agent/clientDeps';
import { applyGoalCta } from '@/lib/engine/goalCta';
import { elementFromBox, paletteFromImage, uploadElements } from '@/lib/engine/imageElements';
import { ATTENTION_MODEL_LABEL } from '@/lib/engine/modelFiles';
import { rescorePerception } from '@/lib/engine/perceive';
import { useAttentionModel } from '@/lib/hooks/useAttentionModel';
import { lockBet, newSession, perceiveAfterLock, revealBet } from '@/lib/run/session';
import type {
  ActiveDemoState,
  CaptureErrorBanner,
  HudSummary,
  PerceptionCache,
  StepIndex,
  UploadImageMeta,
  VariantPerceptionsMap,
} from './types';
import { TopBar } from './TopBar';
import {
  AiDisclosureModal,
  CreditsModal,
  GuidedCoachBanner,
  ModelCardModal,
  RedTeamModal,
} from './Modals';
import { S1GoalScreen, type S1SubmitPayload } from './screens/S1GoalScreen';
import { S2CaptureScreen } from './screens/S2CaptureScreen';
import { S3BetScreen } from './screens/S3BetScreen';
import { S4RevealScreen } from './screens/S4RevealScreen';
import { S5AgentLabScreen } from './screens/S5AgentLabScreen';
import { S6ReviewScreen } from './screens/S6ReviewScreen';
import { S7ExportScreen } from './screens/S7ExportScreen';

/** Decode an uploaded image file locally in the browser (never leaves the device). */
async function decodeUploadedImage(file: File): Promise<{
  capture: CaptureOut;
  meta: UploadImageMeta;
  cropped: boolean;
}> {
  const bitmap = await createImageBitmap(file);
  const maxW = 1440;
  const maxH = 1200;
  const cropped = bitmap.height / bitmap.width > 1.25;
  const srcW = bitmap.width;
  const srcH = cropped ? Math.round(bitmap.width * 0.625) : bitmap.height;

  const scale = Math.min(1, maxW / srcW, maxH / srcH);
  const width = Math.max(100, Math.round(srcW * scale));
  const height = cropped
    ? Math.max(100, Math.round(width * 0.625))
    : Math.max(100, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    bitmap.close();
    throw new Error('Could not initialize 2D canvas');
  }
  ctx.drawImage(bitmap, 0, 0, srcW, srcH, 0, 0, width, height);
  bitmap.close();

  const imgData = ctx.getImageData(0, 0, width, height);
  const imgLike = { data: imgData.data, width, height };
  const palette = paletteFromImage(imgLike, 6);
  const { elements: blocks, ctaElId, note } = uploadElements(imgLike, { maxBlocks: 36 });
  const dataUrl = canvas.toDataURL('image/jpeg', 0.92);

  const capture: CaptureOut = {
    runId: crypto.randomUUID(),
    shots: [{ viewport: 'desktop', width, height, dataUrl }],
    elements: { desktop: blocks, mobile: [] },
    ctaCandidates: ctaElId ? [ctaElId] : [],
    pageText: '',
    palette,
    notes: [
      'Loaded screenshot locally in your browser (never uploaded to a server)',
      ...(cropped
        ? ['Cropped to above-the-fold hero to match Foveacast\'s training distribution']
        : []),
      `Image normalized to ${width}×${height} px`,
      `Detected ${blocks.length} visual layout blocks`,
      note,
      `Extracted ${palette.length} brand palette colors`,
    ],
  };

  return {
    capture,
    meta: { fileName: file.name || 'uploaded-screenshot.png', width, height, rgba: imgData.data },
    cropped,
  };
}

function mapCaptureError(code: string, message: string): CaptureErrorBanner {
  if (code === 'rate_limited') {
    return {
      code,
      message: 'Live analysis limit reached for this hour. The guided demo still works.',
      suggestDemo: true,
      suggestUpload: true,
    };
  }
  if (code === 'blocked_by_site') {
    return {
      code,
      message: message || 'This site blocks automated capture or shows a bot challenge.',
      suggestUpload: true,
      suggestDemo: true,
    };
  }
  return {
    code,
    message: message || 'Could not capture that URL.',
    suggestUpload: true,
    suggestDemo: true,
  };
}

function demoPageUrl(slug: DemoSlug, sitePath?: string): string {
  const origin =
    typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.origin)
      ? window.location.origin
      : 'https://eyeline-five.vercel.app';
  const raw = sitePath || `/demo-sites/${slug}/`;
  return raw.endsWith('.html') ? `${origin}${raw}` : `${origin}${raw.replace(/\/$/, '')}/index.html`;
}

export function EyelineApp() {
  // Start downloading the in-browser attention model in the background immediately on S1
  const model = useAttentionModel({ autoLoad: true });

  const [session, setSession] = useState<RunSession>(() => newSession('demo'));
  const [currentStep, setCurrentStep] = useState<StepIndex>(0);
  const [maxReachedStep, setMaxReachedStep] = useState<StepIndex>(0);

  // Source-specific caches
  const [activeDemo, setActiveDemo] = useState<ActiveDemoState | null>(null);
  const [coachDismissed, setCoachDismissed] = useState(false);
  const [uploadMeta, setUploadMeta] = useState<UploadImageMeta | null>(null);
  const [pendingUploadCapture, setPendingUploadCapture] = useState<CaptureOut | null>(null);

  // S2 capture state
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState<CaptureErrorBanner | null>(null);
  const [selectedCtaId, setSelectedCtaId] = useState<string>('');

  // S3 / S4 perception state
  const [computingBet, setComputingBet] = useState(false);
  const [perceptionError, setPerceptionError] = useState<string | null>(null);
  const [perceptions, setPerceptions] = useState<PerceptionCache>({});
  const [loadingPerceptionKey, setLoadingPerceptionKey] = useState<string | null>(null);

  // S5 Agent Lab state
  const [agentRunning, setAgentRunning] = useState(false);
  const [agentSteps, setAgentSteps] = useState<AgentStep[]>([]);
  const [variantPerceptions, setVariantPerceptions] = useState<VariantPerceptionsMap>({});
  const agentAbortRef = useRef<AbortController | null>(null);

  // Modals
  const [disclosureOpen, setDisclosureOpen] = useState(false);
  const [modelCardOpen, setModelCardOpen] = useState(false);
  const [creditsOpen, setCreditsOpen] = useState(false);
  const [redTeamOpen, setRedTeamOpen] = useState(false);

  // Cleanup active agent abort controller on unmount
  useEffect(() => {
    return () => {
      agentAbortRef.current?.abort();
    };
  }, []);

  // Confirm before accidental reload or swipe-back during active steps (S2–S6)
  useEffect(() => {
    if (currentStep < 1 || currentStep > 5) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [currentStep]);

  // Derive live Frugality HUD strictly from AgentSteps + active replay provenance (neutral on S1)
  const hud: HudSummary = useMemo(() => {
    const h = hudFromSteps(agentSteps);
    const notesText = (session.agent?.notes ?? []).join(' ');
    const stepText = agentSteps.map((s) => s.summary).join(' ');
    const combined = `${notesText} ${stepText}`;
    const rateLimited = /rate.?limit|429/i.test(combined);
    const activeReplay =
      currentStep > 0 ? (session.agent?.replay ?? activeDemo?.run.agent.replay ?? null) : null;
    const hasAgentActivity = agentSteps.length > 0 || Boolean(session.agent);
    return {
      llmCalls: h.llmCalls,
      maxLlmCalls: AGENT_BUDGET.llmCalls,
      tokens: h.tokens,
      model: h.model,
      offline: h.offline,
      offlineRounds: h.offlineRounds,
      offlineReason: rateLimited ? 'rate-limited' : undefined,
      costEur: h.costEur,
      attentionModel: activeDemo?.run.models.attention ?? ATTENTION_MODEL_LABEL,
      replay: activeReplay,
      hasAgentActivity,
    };
  }, [agentSteps, session.agent, activeDemo, currentStep]);

  const resetToStart = useCallback(() => {
    agentAbortRef.current?.abort();
    agentAbortRef.current = null;
    setSession(newSession('demo'));
    setCurrentStep(0);
    setMaxReachedStep(0);
    setActiveDemo(null);
    setCoachDismissed(false);
    setUploadMeta(null);
    setPendingUploadCapture(null);
    setCapturing(false);
    setCaptureError(null);
    setSelectedCtaId('');
    setComputingBet(false);
    setPerceptionError(null);
    setPerceptions({});
    setLoadingPerceptionKey(null);
    setAgentRunning(false);
    setAgentSteps([]);
    setVariantPerceptions({});
  }, []);

  /** S1: Load bundled demo JSON (zero server calls) */
  const handleSelectDemo = useCallback(async (slug: DemoSlug) => {
    try {
      const run: DemoRun = await loadDemoRun(slug);
      setActiveDemo({
        slug,
        run,
        guided: slug === 'brewly',
        recordedSetMode: run.agent.mode === 'llm' ? 'llm' : 'offline',
      });
      setCoachDismissed(false);
      setUploadMeta(null);
      setPendingUploadCapture(null);
      setCaptureError(null);
      return {
        ...run.suggestedGoal,
        title: run.title,
      };
    } catch {
      setCaptureError({
        code: 'internal',
        message: `Could not load bundled demo "${slug}".`,
        suggestUpload: true,
      });
      return null;
    }
  }, []);

  /** S1: Decode uploaded screenshot locally */
  const handleUploadFile = useCallback(async (file: File) => {
    try {
      const { capture, meta, cropped } = await decodeUploadedImage(file);
      setPendingUploadCapture(capture);
      setUploadMeta(meta);
      setActiveDemo(null);
      setCaptureError(null);
      return {
        width: meta.width,
        height: meta.height,
        blocks: capture.elements.desktop.length,
        cropped,
      };
    } catch {
      return null;
    }
  }, []);

  /** S1 -> S2: Lock Goal Contract and enter Capture / CTA Confirmation */
  const handleGoalProceed = useCallback(
    async (payload: S1SubmitPayload) => {
      agentAbortRef.current?.abort();
      setCaptureError(null);
      setPerceptionError(null);
      setPerceptions({});
      setAgentSteps([]);
      setVariantPerceptions({});

      // Demo path: zero server calls
      if (payload.source === 'demo' && activeDemo) {
        const cap = activeDemo.run.capture;
        const defaultCta =
          activeDemo.run.suggestedGoal.ctaElId ||
          cap.ctaCandidates[0] ||
          cap.elements.desktop[0]?.id ||
          '';
        const goal: GoalContract = {
          action: payload.action,
          audience: payload.audience,
          ctaElId: defaultCta,
          source: 'demo',
          url: demoPageUrl(activeDemo.slug, activeDemo.run.sitePath),
          baseline: payload.baseline ?? activeDemo.run.suggestedGoal.baseline,
          dailyVisitors: payload.dailyVisitors ?? activeDemo.run.suggestedGoal.dailyVisitors,
        };
        const nextSess: RunSession = {
          ...newSession('demo', cap.runId),
          state: 'captured',
          goal,
          capture: cap,
        };
        setSession(nextSess);
        setSelectedCtaId(defaultCta);
        setCurrentStep(1);
        setMaxReachedStep(1);
        return;
      }

      // Upload path: zero server calls for capture
      if (payload.source === 'upload' && pendingUploadCapture) {
        const defaultCta = pendingUploadCapture.ctaCandidates[0] ?? '';
        const goal: GoalContract = {
          action: payload.action,
          audience: payload.audience,
          ctaElId: defaultCta,
          source: 'upload',
          baseline: payload.baseline,
          dailyVisitors: payload.dailyVisitors,
        };
        const nextSess: RunSession = {
          ...newSession('upload', pendingUploadCapture.runId),
          state: 'captured',
          goal,
          capture: pendingUploadCapture,
        };
        setSession(nextSess);
        setSelectedCtaId(defaultCta);
        setCurrentStep(1);
        setMaxReachedStep(1);
        return;
      }

      // Live URL path: call /api/capture
      if (payload.source === 'url' && payload.url) {
        const goal: GoalContract = {
          action: payload.action,
          audience: payload.audience,
          ctaElId: '',
          source: 'url',
          url: payload.url,
          baseline: payload.baseline,
          dailyVisitors: payload.dailyVisitors,
        };
        setActiveDemo(null);
        setSession({ ...newSession('url'), state: 'goal', goal });
        setCurrentStep(1);
        setMaxReachedStep(1);
        setCapturing(true);

        const res = await api.capture(payload.url);
        setCapturing(false);

        if (isApiError(res)) {
          setCaptureError(mapCaptureError(res.error_code, res.message));
          return;
        }

        const defaultCta = res.ctaCandidates[0] || res.elements.desktop[0]?.id || '';
        setSelectedCtaId(defaultCta);
        setSession((prev) => ({
          ...prev,
          runId: res.runId,
          state: 'captured',
          capture: res,
          goal: prev.goal ? { ...prev.goal, ctaElId: defaultCta } : undefined,
        }));
      }
    },
    [activeDemo, pendingUploadCapture],
  );

  /** Escape hatch from S2 loading/error directly into an offline bundled demo */
  const handleSwitchToDemoDirect = useCallback(async (slug: DemoSlug) => {
    setCapturing(false);
    setCaptureError(null);
    const run = await loadDemoRun(slug);
    setActiveDemo({
      slug,
      run,
      guided: slug === 'brewly',
      recordedSetMode: run.agent.mode === 'llm' ? 'llm' : 'offline',
    });
    setCoachDismissed(false);
    setUploadMeta(null);
    const defaultCta = run.suggestedGoal.ctaElId || run.capture.ctaCandidates[0] || '';
    const goal: GoalContract = {
      action: run.suggestedGoal.action,
      audience: run.suggestedGoal.audience,
      ctaElId: defaultCta,
      source: 'demo',
      url: demoPageUrl(slug, run.sitePath),
      baseline: run.suggestedGoal.baseline,
      dailyVisitors: run.suggestedGoal.dailyVisitors,
    };
    setSession({
      ...newSession('demo', run.capture.runId),
      state: 'captured',
      goal,
      capture: run.capture,
    });
    setSelectedCtaId(defaultCta);
    setPerceptions({});
    setAgentSteps([]);
    setVariantPerceptions({});
    setCurrentStep(1);
    setMaxReachedStep(1);
  }, []);

  /** S2: Upload custom CTA bounding box drawn by user */
  const handleDrawCustomCta = useCallback(
    (bbox: BBox, label?: string) => {
      if (!uploadMeta || !session.capture) return;
      const customId = `cta_user_${Date.now().toString(36).slice(-4)}`;
      const newEl = elementFromBox(
        { data: uploadMeta.rgba, width: uploadMeta.width, height: uploadMeta.height },
        customId,
        'cta_primary',
        bbox,
        label || 'Primary CTA',
      );
      setSession((prev) => {
        if (!prev.capture) return prev;
        const desktop = [newEl, ...prev.capture.elements.desktop];
        return {
          ...prev,
          capture: {
            ...prev.capture,
            elements: { ...prev.capture.elements, desktop },
            ctaCandidates: [customId, ...prev.capture.ctaCandidates],
          },
          goal: prev.goal ? { ...prev.goal, ctaElId: customId } : undefined,
        };
      });
      setSelectedCtaId(customId);
    },
    [uploadMeta, session.capture],
  );

  /** S2 -> S3: Confirm selected CTA and apply confirmed role across capture */
  const handleConfirmCta = useCallback(() => {
    if (!selectedCtaId) return;
    setSession((prev) => ({
      ...prev,
      capture: prev.capture ? applyGoalCta(prev.capture, selectedCtaId) : prev.capture,
      goal: prev.goal ? { ...prev.goal, ctaElId: selectedCtaId } : undefined,
    }));
    setCurrentStep(2);
    setMaxReachedStep((m) => (Math.max(m, 2) as StepIndex));
  }, [selectedCtaId]);

  /** Helper: hydrate or compute perception for any viewport/duration */
  const computePerceptionFor = useCallback(
    async (
      vp: Viewport,
      d: DurationS,
      cap: CaptureOut,
      ctaId: string,
      demo: ActiveDemoState | null,
    ): Promise<Perception> => {
      const shot = cap.shots.find((s) => s.viewport === vp);
      if (!shot) throw new Error(`No ${vp} screenshot available`);

      if (demo) {
        const p = await demoPerception(demo.run, vp, d);
        if (ctaId !== demo.run.suggestedGoal.ctaElId) {
          return rescorePerception(p, {
            viewport: vp,
            shotW: shot.width,
            shotH: shot.height,
            elements: cap.elements[vp],
            ctaElId: ctaId,
            mobileElements: cap.elements.mobile,
          });
        }
        return p;
      }

      return model.perceive(shot, {
        durationS: d,
        viewport: vp,
        elements: cap.elements[vp],
        ctaElId: ctaId,
        mobileElements: cap.elements.mobile,
      });
    },
    [model],
  );

  /** S3 -> S4: Lock blind gaze bet, THEN run perception strictly after lock (INTEGRITY RULE) */
  const handleLockAndPerceive = useCallback(
    async (clicks: Click[]) => {
      if (!session.capture || !session.goal) return;
      setPerceptionError(null);
      const locked = lockBet(session, clicks, 'desktop');
      setSession(locked);
      setComputingBet(true);

      try {
        const cap = session.capture;
        const ctaId = selectedCtaId || session.goal.ctaElId;
        const desktopShot = cap.shots.find((s) => s.viewport === 'desktop') ?? cap.shots[0];

        const { value: perception, perceptionAt } = await perceiveAfterLock(locked, async () => {
          if (activeDemo) {
            // Brief deliberate optical-compute moment so the post-lock transition is unmistakable
            const [p] = await Promise.all([
              computePerceptionFor('desktop', 1, cap, ctaId, activeDemo),
              new Promise((r) => setTimeout(r, 950)),
            ]);
            return p;
          }
          return computePerceptionFor('desktop', 1, cap, ctaId, null);
        });

        const betResult = revealBet(locked, perception, desktopShot.width);
        setPerceptions({ desktop: { 1: perception } });
        setSession({
          ...locked,
          state: 'revealed',
          bet: locked.bet ? { ...locked.bet, result: betResult } : undefined,
          perceptionAt,
          perception: { desktop: { 1: perception } },
        });
        setCurrentStep(3);
        setMaxReachedStep((m) => (Math.max(m, 3) as StepIndex));

        // Hydrate desktop 3s immediately for bundled demos (zero server calls) so S4's 1s→3s funnel is ready right away
        if (activeDemo) {
          void computePerceptionFor('desktop', 3, cap, ctaId, activeDemo)
            .then((p3) => {
              setPerceptions((prev) => ({
                ...prev,
                desktop: { ...(prev.desktop ?? {}), 3: p3 },
              }));
            })
            .catch(() => {
              /* Non-fatal */
            });
        }
      } catch (e) {
        setPerceptionError((e as Error).message || 'Attention prediction failed in browser worker.');
      } finally {
        setComputingBet(false);
      }
    },
    [session, selectedCtaId, activeDemo, computePerceptionFor],
  );

  /** S4: Lazily hydrate/compute 3s or mobile attention map when user toggles */
  const handleRequestPerception = useCallback(
    async (vp: Viewport, d: DurationS) => {
      if (!session.capture || !session.goal) return;
      const key = `${vp}-${d}`;
      setLoadingPerceptionKey(key);
      try {
        const p = await computePerceptionFor(
          vp,
          d,
          session.capture,
          selectedCtaId || session.goal.ctaElId,
          activeDemo,
        );
        setPerceptions((prev) => ({
          ...prev,
          [vp]: { ...(prev[vp] ?? {}), [d]: p },
        }));
      } catch {
        // Non-fatal: keep existing map visible
      } finally {
        setLoadingPerceptionKey((cur) => (cur === key ? null : cur));
      }
    },
    [session.capture, session.goal, selectedCtaId, activeDemo, computePerceptionFor],
  );

  /** Hydrate all precomputed variant perceptions for a demo run (zero server calls) */
  const hydrateDemoVariantMaps = useCallback(async (run: DemoRun) => {
    const entries = Object.entries(run.variantPerception ?? {});
    const hydrated: VariantPerceptionsMap = {};
    await Promise.all(
      entries.map(async ([vid, wire]) => {
        try {
          hydrated[vid] = await hydratePerception(wire);
        } catch {
          // Ignore single failed decode
        }
      }),
    );
    setVariantPerceptions(hydrated);
  }, []);

  /** S4 -> S5: Run the agent (or replay bundled demo agent with zero server calls) */
  const handleRunAgent = useCallback(async () => {
    setCurrentStep(4);
    setMaxReachedStep((m) => (Math.max(m, 4) as StepIndex));

    // If agent already finished for this session, just show Agent Lab
    if (session.agent || agentRunning) return;
    if (!session.capture || !session.goal) return;
    const baseline = perceptions.desktop?.[1];
    if (!baseline) return;

    const ctrl = new AbortController();
    agentAbortRef.current = ctrl;
    setAgentRunning(true);
    setAgentSteps([]);

    try {
      if (activeDemo) {
        // Hydrate variant heatmaps in parallel while replaying agent steps
        const hydratePromise = hydrateDemoVariantMaps(activeDemo.run);
        const res = await replayDemoAgent(
          activeDemo.run,
          (_step, all) => setAgentSteps([...all]),
          { speed: 5, signal: ctrl.signal },
        );
        await hydratePromise;
        setAgentSteps([...res.steps]);
        setSession((prev) => ({ ...prev, state: 'agent_done', agent: res }));
      } else {
        const out = await runAgent(
          {
            goal: session.goal,
            capture: session.capture,
            baseline,
            viewport: 'desktop',
            onStep: (_step, all) => setAgentSteps([...all]),
            signal: ctrl.signal,
          },
          browserAgentDeps(session.source),
        );
        setVariantPerceptions(out.variantPerceptions);
        setSession((prev) => ({ ...prev, state: 'agent_done', agent: out.result }));
      }
    } catch {
      // Aborted by skip-replay or navigation
    } finally {
      setAgentRunning(false);
    }
  }, [session, agentRunning, perceptions, activeDemo, hydrateDemoVariantMaps]);

  /** Instant finish for demo replay animation */
  const handleSkipDemoReplay = useCallback(async () => {
    if (!activeDemo) return;
    agentAbortRef.current?.abort();
    await hydrateDemoVariantMaps(activeDemo.run);
    setAgentSteps([...activeDemo.run.agent.steps]);
    setSession((prev) => ({ ...prev, state: 'agent_done', agent: activeDemo.run.agent }));
    setAgentRunning(false);
  }, [activeDemo, hydrateDemoVariantMaps]);

  /** S5: Switch between recorded LLM and Offline demo runs (zero API calls) */
  const handleSwitchRecordedSet = useCallback(
    async (mode: 'llm' | 'offline') => {
      if (!activeDemo || activeDemo.recordedSetMode === mode) return;
      if (session.review?.scoresRevealedAt) return; // keep sealed reviews immutable
      const path = activeDemo.run.recordedSets?.[mode];
      if (!path) return;
      agentAbortRef.current?.abort();
      setAgentRunning(true);
      try {
        const res = await fetch(path);
        if (!res.ok) return;
        const switchedRun: DemoRun = backfillDemoRun(await res.json());
        setActiveDemo({ ...activeDemo, run: switchedRun, recordedSetMode: mode });
        await hydrateDemoVariantMaps(switchedRun);
        setAgentSteps([...switchedRun.agent.steps]);
        setSession((prev) => ({
          ...prev,
          state: 'agent_done',
          agent: switchedRun.agent,
          review: undefined,
        }));
      } finally {
        setAgentRunning(false);
      }
    },
    [activeDemo, session.review?.scoresRevealedAt, hydrateDemoVariantMaps],
  );

  /** S5 -> S6 */
  const handleContinueToReview = useCallback(() => {
    setCurrentStep(5);
    setMaxReachedStep((m) => (Math.max(m, 5) as StepIndex));
  }, []);

  /** S6: Lock blind review and reveal scores (Human Gate 2) */
  const handleRevealScores = useCallback((review: ReviewState) => {
    setSession((prev) => ({
      ...prev,
      state: 'reviewed',
      review,
    }));
    setMaxReachedStep((m) => (Math.max(m, 6) as StepIndex));
  }, []);

  /** S6: Log disagreement override if founder keeps their pick over model top score */
  const handleUpdateDisagreement = useCallback((disagreement?: ReviewState['disagreement']) => {
    setSession((prev) => {
      if (!prev.review) return prev;
      return {
        ...prev,
        review: { ...prev.review, disagreement },
      };
    });
  }, []);

  /** S6 -> S7 */
  const handleContinueToExport = useCallback(() => {
    setSession((prev) => ({ ...prev, state: 'exported' }));
    setCurrentStep(6);
    setMaxReachedStep(6);
  }, []);

  const desktopShot =
    session.capture?.shots.find((s) => s.viewport === 'desktop') ?? session.capture?.shots[0];
  const baseline1s = perceptions.desktop?.[1];
  const coachVisible = Boolean(activeDemo?.guided && !coachDismissed);

  return (
    <div className="flex min-h-screen flex-col overflow-x-clip bg-[#0c0c0e] text-zinc-100">
      <TopBar
        currentStep={currentStep}
        maxReachedStep={maxReachedStep}
        betLockedAt={session.bet?.lockedAt}
        reviewLockedAt={session.review?.scoresRevealedAt}
        hud={hud}
        onNavigateStep={(s) => setCurrentStep(s)}
        onOpenDisclosure={() => setDisclosureOpen(true)}
        onOpenRedTeam={() => setRedTeamOpen(true)}
        onResetHome={resetToStart}
      />

      {coachVisible && activeDemo && (
        <GuidedCoachBanner
          step={currentStep}
          demoTitle={activeDemo.run.title}
          agentSummary={{
            outcome: session.agent?.outcome,
            variantCount: session.agent?.variants.length ?? 0,
            rejectedCount: session.agent?.variants.filter((v) => v.status === 'rejected').length ?? 0,
            running: agentRunning,
          }}
          onDismiss={() => setCoachDismissed(true)}
        />
      )}

      {/* Main screen stage */}
      <main className="min-w-0 flex-1">
        {currentStep === 0 && (
          <S1GoalScreen
            modelState={model.state}
            onRetryModel={() => model.load().catch(() => {})}
            initialGoal={session.goal}
            initialDemoSlug={activeDemo?.slug ?? null}
            hideSubtitle={coachVisible}
            errorBanner={captureError}
            onDismissError={() => setCaptureError(null)}
            onSelectDemo={handleSelectDemo}
            onUploadFile={handleUploadFile}
            onProceed={handleGoalProceed}
            busy={capturing}
          />
        )}

        {currentStep === 1 && (
          <S2CaptureScreen
            source={session.source}
            url={session.goal?.url}
            capture={session.capture ?? null}
            capturing={capturing}
            captureError={captureError}
            selectedCtaId={selectedCtaId}
            hideSubtitle={coachVisible}
            replay={activeDemo?.run.agent.replay ?? null}
            onSelectCta={setSelectedCtaId}
            onDrawCustomCta={session.source === 'upload' ? handleDrawCustomCta : undefined}
            onSwitchToDemo={handleSwitchToDemoDirect}
            onBackToGoal={() => setCurrentStep(0)}
            onContinue={handleConfirmCta}
            betLocked={Boolean(session.bet?.lockedAt)}
          />
        )}

        {currentStep === 2 && desktopShot && session.capture && (
          <>
            {perceptionError && (
              <div className="mx-auto mt-4 max-w-[1280px] px-4 lg:px-6">
                <div
                  role="alert"
                  className="flex items-center justify-between gap-3 rounded-lg border border-rose-500/35 bg-rose-950/25 px-4 py-3 text-xs text-rose-200"
                >
                  <span>Attention model error: {perceptionError}</span>
                  <button
                    type="button"
                    onClick={() => handleSwitchToDemoDirect('brewly')}
                    className="rounded bg-amber-500 px-3 py-1 font-semibold text-zinc-950 hover:bg-amber-400"
                  >
                    Try offline demo
                  </button>
                </div>
              </div>
            )}
            <S3BetScreen
              shot={desktopShot}
              elements={session.capture.elements.desktop}
              lockedBet={
                session.bet
                  ? { clicks: session.bet.clicks, lockedAt: session.bet.lockedAt }
                  : null
              }
              computing={computingBet}
              modelState={model.state}
              isDemo={Boolean(activeDemo)}
              hideSubtitle={coachVisible}
              onLockAndPerceive={handleLockAndPerceive}
              onBackToCapture={() => setCurrentStep(1)}
              onGoToReveal={() => setCurrentStep(3)}
            />
          </>
        )}

        {currentStep === 3 && session.capture && session.bet?.result && (
          <S4RevealScreen
            capture={session.capture}
            ctaElId={selectedCtaId || session.goal?.ctaElId || ''}
            perceptions={perceptions}
            betClicks={session.bet.clicks}
            betResult={session.bet.result}
            loadingKey={loadingPerceptionKey}
            onRequestPerception={handleRequestPerception}
            onOpenModelCard={() => setModelCardOpen(true)}
            onRunAgent={handleRunAgent}
            agentAlreadyRan={Boolean(session.agent)}
          />
        )}

        {currentStep === 4 && session.capture && baseline1s && (
          <S5AgentLabScreen
            source={session.source}
            isDemo={Boolean(activeDemo)}
            running={agentRunning}
            steps={agentSteps}
            agentResult={session.agent ?? null}
            previewAgent={activeDemo?.run.agent ?? null}
            baselinePerception={baseline1s}
            baselineMetrics={baseline1s.metrics}
            ctaElId={selectedCtaId || session.goal?.ctaElId || ''}
            elements={session.capture.elements.desktop}
            hideSubtitle={coachVisible}
            recordedSets={activeDemo?.run.recordedSets}
            recordedSetMode={activeDemo?.recordedSetMode}
            reviewLocked={Boolean(session.review?.scoresRevealedAt)}
            onSwitchRecordedSet={activeDemo ? handleSwitchRecordedSet : undefined}
            onSkipDemoReplay={activeDemo ? handleSkipDemoReplay : undefined}
            onOpenRedTeam={() => setRedTeamOpen(true)}
            onContinueToReview={handleContinueToReview}
          />
        )}

        {currentStep === 5 &&
          desktopShot &&
          baseline1s &&
          session.capture &&
          session.agent && (
            <S6ReviewScreen
              originalShot={desktopShot}
              baselinePerception={baseline1s}
              elements={session.capture.elements.desktop}
              ctaElId={selectedCtaId || session.goal?.ctaElId || ''}
              agent={session.agent}
              variantPerceptions={variantPerceptions}
              savedReview={session.review}
              sessionSeed={session.runId}
              hideSubtitle={coachVisible}
              onRevealScores={handleRevealScores}
              onUpdateDisagreement={handleUpdateDisagreement}
              onContinueToExport={handleContinueToExport}
            />
          )}

        {currentStep === 6 && desktopShot && baseline1s && (
          <S7ExportScreen
            session={session}
            baseline={baseline1s}
            shotW={desktopShot.width}
            attentionModel={hud.attentionModel}
            pageTitle={activeDemo?.run.title ?? session.goal?.url ?? uploadMeta?.fileName}
            hideSubtitle={coachVisible}
            onStartNewRun={resetToStart}
          />
        )}
      </main>

      {/* Calm global footer with Credits modal trigger */}
      <footer className="mt-auto border-t border-zinc-800/70 bg-[#0c0c0e]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs text-zinc-500 lg:px-6">
          <span>EYELINE · Local browser attention prediction + guarded live experiments</span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              data-testid="open-credits-btn"
              onClick={() => setCreditsOpen(true)}
              className="text-zinc-400 underline decoration-zinc-700 underline-offset-4 transition-colors hover:text-zinc-200"
            >
              Credits
            </button>
            <button
              type="button"
              onClick={() => setModelCardOpen(true)}
              className="text-zinc-400 underline decoration-zinc-700 underline-offset-4 transition-colors hover:text-zinc-200"
            >
              Model card
            </button>
            <button
              type="button"
              onClick={() => setRedTeamOpen(true)}
              className="text-zinc-400 underline decoration-zinc-700 underline-offset-4 transition-colors hover:text-zinc-200"
            >
              Break EYELINE
            </button>
            <button
              type="button"
              onClick={() => setDisclosureOpen(true)}
              className="text-zinc-400 underline decoration-zinc-700 underline-offset-4 transition-colors hover:text-zinc-200"
            >
              AI disclosure
            </button>
          </div>
        </div>
      </footer>

      {/* Modals */}
      <AiDisclosureModal
        open={disclosureOpen}
        onClose={() => setDisclosureOpen(false)}
        hud={hud}
        steps={agentSteps}
      />
      <ModelCardModal open={modelCardOpen} onClose={() => setModelCardOpen(false)} />
      <CreditsModal open={creditsOpen} onClose={() => setCreditsOpen(false)} />
      <RedTeamModal open={redTeamOpen} onClose={() => setRedTeamOpen(false)} />
    </div>
  );
}
