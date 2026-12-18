// Pure-math neuroscience insights, verification proof & deterministic trade-offs.
// Zero API calls, zero tokens; works identically on live runs, uploads, and recorded demos.
import {
  METRIC,
  type AgentResult,
  type CognitiveFunnel,
  type CognitiveFunnelVerdict,
  type DivergingFlowOpts,
  type DivergingFlowResult,
  type El,
  type OpId,
  type Perception,
  type PercentileTable,
  type SaliencyCertainty,
  type SaliencyCertaintyLevel,
  type StartupPercentile,
  type VerificationSummary,
} from '../contracts';

/** Concise deterministic "Known trade-off" per mutation op (0 tokens; live, upload & demo). */
export const OP_TRADEOFFS:Record<OpId, string> = {
  cta_emphasis: 'Boosts button contrast and salience, but a stronger accent fill can feel louder than a minimalist brand.',
  cta_scale: 'Enlarges the primary click and tap target, but uses extra vertical space and may crowd nearby copy on mobile.',
  whitespace_isolation: 'Clears visual clutter around the CTA, but pushes secondary details further down the first screen.',
  hero_media_dampen: 'Lifts CTA salience, but reduces emotional/product imagery punch for cold visitors.',
  declutter_above_fold: 'Removes competing visual noise above the fold, but hides secondary trust cues or links from the first view.',
  contrast_boost: 'Meets WCAG AA legibility and sharpens the label, but shifts text hue away from muted brand styling.',
  headline_rewrite: 'Clarifies the value proposition in plain words, but copy meaning is not scored by the pixel attention model and must be A/B tested.',
};

// Cool Cyan ramp (drained distraction: after < before)
const CYAN_STOPS:[number, number, number][] = [
  [8, 145, 178],
  [6, 182, 212],
  [103, 232, 249],
];

// Hot Amber ramp (gained attention: after > before)
const AMBER_STOPS:[number, number, number][] = [
  [217, 119, 6],
  [245, 158, 11],
  [253, 224, 71],
];

function sampleRamp(stops:[number, number, number][], t:number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const a = stops[i], b = stops[i + 1];
  return [
    Math.round(a[0] + (b[0] - a[0]) * f),
    Math.round(a[1] + (b[1] - a[1]) * f),
    Math.round(a[2] + (b[2] - a[2]) * f),
  ];
}

/**
 * Compute pixel-wise attention shift `after[i] - before[i]` into a diverging RGBA overlay:
 * - Cool Cyan where attention drained away (distraction reduced)
 * - Hot Amber where attention increased (gained salience)
 * Also reports `{ maxGain, maxDrain, netShiftMass }`.
 */
export function divergingFlowRGBA(
  before:Float32Array,
  after:Float32Array,
  opts:DivergingFlowOpts = {},
): DivergingFlowResult {
  const gamma = opts.gamma ?? 0.65;
  const floor = opts.floor ?? 0.06;
  const maxAlpha = Math.max(0, Math.min(255, opts.maxAlpha ?? 235));
  const len = Math.min(before.length, after.length);
  const rgba = new Uint8ClampedArray(len * 4);

  let maxGain = 0;
  let maxDrain = 0;
  let absSum = 0;

  for (let i = 0; i < len; i++) {
    const d = after[i] - before[i];
    if (!Number.isFinite(d)) continue;
    if (d > maxGain) maxGain = d;
    else if (-d > maxDrain) maxDrain = -d;
    absSum += Math.abs(d);
  }

  const netShiftMass = 0.5 * absSum;
  const scale = Math.max(maxGain, maxDrain);
  if (scale <= 0) return { rgba, maxGain: 0, maxDrain: 0, netShiftMass: 0 };

  for (let i = 0; i < len; i++) {
    const d = after[i] - before[i];
    if (!Number.isFinite(d) || d === 0) continue;
    const t = Math.pow(Math.abs(d) / scale, gamma);
    if (t < floor) continue;
    const [r, g, b] = d > 0 ? sampleRamp(AMBER_STOPS, t) : sampleRamp(CYAN_STOPS, t);
    const a = Math.round(Math.min(1, t * 1.15) * maxAlpha);
    const o = i * 4;
    rgba[o] = r;
    rgba[o + 1] = g;
    rgba[o + 2] = b;
    rgba[o + 3] = a;
  }

  return { rgba, maxGain, maxDrain, netShiftMass };
}

const round1 = (n:number) => Math.round(n * 10) / 10;
const round3 = (n:number) => Math.round(n * 1000) / 1000;
const fmtPct = (v:number) => (v < 1 ? `${v.toFixed(3)}%` : `${v.toFixed(1)}%`);

function roleSharePct(p:Perception, elements:El[], role:El['role']): number {
  const ids = new Set(elements.filter((e) => e.role === role).map((e) => e.id));
  if (!ids.size) return 0;
  let total = 0;
  for (const s of p.elShares) if (ids.has(s.id)) total += s.share;
  return total * 100;
}

function elSharePct(p:Perception, elId:string): number|undefined {
  const row = p.elShares.find((s) => s.id === elId);
  return row ? row.share * 100 : undefined;
}

function metricVal(p:Perception, id:string): number|undefined {
  return p.metrics.find((m) => m.id === id)?.value;
}

/**
 * Compare 1s first-glance headline capture vs 3s CTA handover.
 * Classifies the visual flow into `'healthy' | 'hero_hijack' | 'cta_starved'` with a plain-English summary.
 */
export function computeCognitiveFunnel(
  p1s:Perception,
  p3s:Perception|undefined,
  ctaElId:string,
  elements:El[],
  opts?:{ ctaFairShare1s?:number; ctaFairShare3s?:number },
): CognitiveFunnel {
  const headline1sPct = round1(
    elements.some((e) => e.role === 'headline')
      ? roleSharePct(p1s, elements, 'headline')
      : (metricVal(p1s, METRIC.headline_share) ?? 0),
  );
  const cta1sPct = round3(elSharePct(p1s, ctaElId) ?? metricVal(p1s, METRIC.cta_share) ?? 0);
  const hero1sPct = round1(roleSharePct(p1s, elements, 'hero_media'));
  const fair1s = opts?.ctaFairShare1s;
  const fair3s = opts?.ctaFairShare3s;

  if (!p3s) {
    let verdict:CognitiveFunnelVerdict;
    let summary:string;
    const isFairHealthy1s = typeof fair1s === 'number' && Number.isFinite(fair1s) && fair1s >= 1.0;
    if (hero1sPct > headline1sPct && hero1sPct >= 20) {
      verdict = 'hero_hijack';
      summary = `Hero imagery captures ${fmtPct(hero1sPct)} of first-second attention (vs ${fmtPct(headline1sPct)} on the headline), pulling focus away from the CTA (${fmtPct(cta1sPct)} at 1s; 3s handover pending).`;
    } else if (!isFairHealthy1s && cta1sPct < 0.8) {
      verdict = 'cta_starved';
      summary = `At 1s, the headline takes ${fmtPct(headline1sPct)} while the CTA gets only ${fmtPct(cta1sPct)} — competing elements are starving the call to action (3s handover pending).`;
    } else {
      verdict = 'healthy';
      summary = isFairHealthy1s
        ? `Clean first glance: the headline captures ${fmtPct(headline1sPct)} and the CTA already earns ${fair1s!.toFixed(2)}× its fair share (${fmtPct(cta1sPct)} at 1s; 3s handover pending).`
        : `Clean first glance: the headline captures ${fmtPct(headline1sPct)} and the CTA already draws ${fmtPct(cta1sPct)} at 1s (3s handover pending).`;
    }
    return {
      verdict,
      summary,
      headline1sPct,
      cta1sPct,
      hero1sPct,
      has3s: false,
    };
  }

  const headline3sPct = round1(
    elements.some((e) => e.role === 'headline')
      ? roleSharePct(p3s, elements, 'headline')
      : (metricVal(p3s, METRIC.headline_share) ?? 0),
  );
  const cta3sPct = round3(elSharePct(p3s, ctaElId) ?? metricVal(p3s, METRIC.cta_share) ?? 0);
  const hero3sPct = round1(roleSharePct(p3s, elements, 'hero_media'));
  const ctaHandoverDeltaPct = round3(cta3sPct - cta1sPct);
  const isFairHealthy =
    (typeof fair3s === 'number' && Number.isFinite(fair3s) && fair3s >= 1.0) ||
    (fair3s === undefined && typeof fair1s === 'number' && Number.isFinite(fair1s) && fair1s >= 1.0);

  let verdict:CognitiveFunnelVerdict;
  let summary:string;

  const heroHijacked =
    (hero1sPct > headline1sPct && hero1sPct >= 20) ||
    (hero3sPct > headline3sPct && hero3sPct >= 20) ||
    (!isFairHealthy && hero1sPct >= 25 && cta1sPct < 0.5 && cta3sPct < 1.0);

  if (heroHijacked) {
    verdict = 'hero_hijack';
    summary = `Hero imagery hijacks the first glance (${fmtPct(hero1sPct)} at 1s vs ${fmtPct(headline1sPct)} on the headline), leaving the CTA under-served (${fmtPct(cta1sPct)} at 1s → ${fmtPct(cta3sPct)} at 3s).`;
  } else if (!isFairHealthy && (cta3sPct < 0.8 || (cta3sPct < 1.0 && ctaHandoverDeltaPct <= 0.05))) {
    verdict = 'cta_starved';
    summary = `The headline holds attention (${fmtPct(headline1sPct)} at 1s → ${fmtPct(headline3sPct)} at 3s), but the CTA stays starved (${fmtPct(cta1sPct)} → ${fmtPct(cta3sPct)} at 3s) instead of receiving a strong handover.`;
  } else {
    verdict = 'healthy';
    const fairNote = isFairHealthy ? ` (${(fair3s ?? fair1s)!.toFixed(2)}× fair share)` : '';
    summary = `Strong 1s-to-3s handover: the headline anchors the first glance (${fmtPct(headline1sPct)} at 1s → ${fmtPct(headline3sPct)} at 3s) and attention flows cleanly to the CTA (${fmtPct(cta1sPct)} → ${fmtPct(cta3sPct)}${fairNote}).`;
  }

  return {
    verdict,
    summary,
    headline1sPct,
    cta1sPct,
    headline3sPct,
    cta3sPct,
    hero1sPct,
    hero3sPct,
    ctaHandoverDeltaPct,
    has3s: true,
  };
}

/**
 * Normalized Shannon entropy H(map) / ln(N) in [0, 1].
 * Lower entropy = tighter focal anchors (high certainty); higher entropy = dispersed gaze (low certainty).
 * Thresholds calibrated on Foveacast V3 saliency maps (Pulse ~0.86, Brewly ~0.91, Ledgerly ~0.92).
 */
export function computeSaliencyCertainty(map:Float32Array): SaliencyCertainty {
  const n = map.length;
  if (n <= 1) {
    return {
      entropy: 1,
      level: 'low',
      note: 'Attention map is too small or empty to measure visual focus.',
    };
  }
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = map[i];
    if (v > 0 && Number.isFinite(v)) sum += v;
  }
  if (sum <= 0) {
    return {
      entropy: 1,
      level: 'low',
      note: 'Attention map is flat — no clear visual anchor detected.',
    };
  }
  let h = 0;
  for (let i = 0; i < n; i++) {
    const v = map[i];
    if (v > 0 && Number.isFinite(v)) {
      const p = v / sum;
      h -= p * Math.log(p);
    }
  }
  const maxH = Math.log(n);
  const entropy = Math.min(1, Math.max(0, round3(maxH > 0 ? h / maxH : 1)));

  let level:SaliencyCertaintyLevel;
  let note:string;
  if (entropy <= 0.87) {
    level = 'high';
    note = 'Focused saliency: predicted gaze locks onto a small set of clear visual anchors.';
  } else if (entropy <= 0.915) {
    level = 'moderate';
    note = 'Moderately dispersed saliency: attention splits across multiple competing elements.';
  } else {
    level = 'low';
    note = 'Broadly scattered saliency: first-time visitors lack one dominant anchor and scan widely.';
  }

  return { entropy, level, note };
}

/**
 * Derive deterministic verification proof counts from `agent.steps` and `agent.variants[*].guardChecks`.
 * Works identically on live runs, uploads, and recorded demos.
 */
export function getVerificationSummary(agent:AgentResult): VerificationSummary {
  let claimsChecked = 0;
  let claimsCorrected = 0;
  let claimsDropped = 0;

  let lastClaimsIdx = -1;
  const steps = agent.steps ?? [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.tool !== 'claims.check') continue;

    const corrected = (s.summary.match(/(?:^|;\s*)corrected\b/gi) ?? []).length;
    const dropped = (s.summary.match(/(?:^|;\s*)dropped hypothesis\b/gi) ?? []).length;
    claimsCorrected += corrected;
    claimsDropped += dropped;

    const explicitMatch = s.summary.match(/^(\d+)\s+claim\(s\)/i);
    if (explicitMatch) {
      claimsChecked += Number(explicitMatch[1]);
    } else {
      // Look backward since the previous claims.check for the LLM step that produced this round's hypotheses.
      let fromLlm = 0;
      for (let j = i - 1; j > lastClaimsIdx; j--) {
        if (steps[j].tool.startsWith('llm.')) {
          const m = steps[j].summary.match(/^(\d+)\s+hypothes(?:is|es)\s+from\b/i);
          if (m) { fromLlm = Number(m[1]); break; }
        }
      }
      if (fromLlm > 0) {
        claimsChecked += fromLlm;
      } else {
        // Fallback for synthetic/minimal step logs without an llm.* summary
        const hasSingleCheckStep = steps.filter((x) => x.tool === 'claims.check').length === 1;
        claimsChecked += hasSingleCheckStep
          ? Math.max(dropped + (corrected > 0 ? 1 : 0), (agent.hypotheses?.length ?? 0) + dropped)
          : Math.max(dropped, corrected > 0 ? 1 : 0);
      }
    }
    lastClaimsIdx = i;
  }

  let guardrailsChecked = 0;
  let guardrailsBlocked = 0;
  for (const v of agent.variants ?? []) {
    if (v.guardChecks && v.guardChecks.length > 0) {
      for (const g of v.guardChecks) {
        if (g.result === 'pass' || g.result === 'fail') guardrailsChecked++;
        if (g.result === 'fail') guardrailsBlocked++;
      }
    } else if (v.status === 'rejected') {
      guardrailsChecked++;
      guardrailsBlocked++;
    }
  }

  return {
    claimsChecked,
    claimsCorrected,
    claimsDropped,
    guardrailsChecked,
    guardrailsBlocked,
  };
}

function ordinal(n:number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

/**
 * Look up where `fairShare` sits inside a real measured `PercentileTable`.
 * Returns `null` whenever `table` is null or has no valid samples (NEVER fabricates placeholder percentiles).
 */
export function lookupStartupPercentile(
  fairShare:number,
  table:PercentileTable|null,
): StartupPercentile|null {
  if (!table || !Array.isArray(table.fairShares) || !Number.isFinite(fairShare)) return null;
  const sorted = table.fairShares
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);
  if (sorted.length === 0) return null;

  const sampleSize = sorted.length;
  const mid = Math.floor(sampleSize / 2);
  const rawMedian = sampleSize % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const medianFairShare = round3(rawMedian);

  let below = 0;
  let equal = 0;
  for (const v of sorted) {
    if (v < fairShare - 1e-12) below++;
    else if (Math.abs(v - fairShare) <= 1e-12) equal++;
  }
  const percentile = Math.max(0, Math.min(100, Math.round(((below + 0.5 * equal) / sampleSize) * 100)));
  const cohortText = table.cohort ? ` of ${table.cohort}` : '';
  const label = `${ordinal(percentile)} percentile${cohortText} (n = ${sampleSize}, median ${medianFairShare.toFixed(2)}×)`;

  return { percentile, sampleSize, medianFairShare, label };
}
