// Deterministic diagnosis: worst metrics → ops. Always available, 0 tokens.
//   M1 low / M2 poor → cta_emphasis + whitespace_isolation (round 2: cta_scale + emphasis alt colour)
//   M4 high          → declutter_above_fold on the biggest secondary distraction + hero_media_dampen
//   M5 fail          → contrast_boost on the CTA
import { METRIC, type El, type Hypothesis, type Op, type OpId, type Perception } from '../contracts';
import { metricValue } from './metrics';

// Calibrated on the bundled demo pages (desktop, 1 s): the model is coarse (240×320 input) and
// top-left biased, so absolute CTA shares are small even for good buttons. "Lift" compares the CTA's
// share with the fraction of the first screen it covers (lift 1 = attention-neutral).
// Measured: Brewly lift 0.30 (rank 5), Ledgerly 0.50 (rank 10), Pulse 0.91 (rank 4).
export const THRESHOLDS = {
  /** CTA attention lift below this is "weak" */
  ctaLiftLow: 0.75,
  /** CTA density rank worse than this is "weak" */
  ctaRankMax: 5,
  /** leak above this (%) is "high" */
  leakHigh: 25,
} as const;

/** share ÷ (visible area / screen area). */
export function attentionLift(share:number, bbox:El['bbox'], screenW:number, screenH:number): number {
  const w = Math.max(0, Math.min(screenW, bbox[0] + bbox[2]) - Math.max(0, bbox[0]));
  const h = Math.max(0, Math.min(screenH, bbox[1] + bbox[3]) - Math.max(0, bbox[1]));
  const frac = (w * h) / (screenW * screenH);
  return frac > 0 ? share / frac : 0;
}

/** Roles that may be hidden by declutter: secondary nav, logo clouds, badges (never the main nav, logo or CTA). */
const DECLUTTER_ROLES = new Set(['social_proof', 'other', 'cta_secondary', 'nav']);

export type DiagnoseInput = {
  perception:Pick<Perception, 'elShares'|'metrics'>;
  elements:El[];
  ctaElId:string;
  /** ops already tried in round 1 (reflection round picks different ones) */
  tried?:Op[];
  round?:1|2;
  /** first-screen size in px (default desktop 1440×900) */
  screen?:{ w:number; h:number };
};

const fmt = (v:number|undefined, unit = '%') => (v === undefined ? 'n/a' : `${v}${unit}`);

function declutterTargets(input:DiagnoseInput, exclude:Set<string>): El[] {
  const byId = new Map(input.elements.map((e) => [e.id, e]));
  const navs = input.elements.filter((e) => e.role === 'nav').sort((a, b) => b.bbox[2] * b.bbox[3] - a.bbox[2] * a.bbox[3]);
  const mainNav = navs[0]?.id;
  return input.perception.elShares
    .filter((s) => s.id !== input.ctaElId && !exclude.has(s.id))
    .map((s) => ({ s, e: byId.get(s.id) }))
    .filter((x):x is { s:typeof x.s; e:El } => !!x.e && DECLUTTER_ROLES.has(x.e.role) && x.e.id !== mainNav)
    // never hide something containing the CTA
    .filter(({ e }) => {
      const cta = byId.get(input.ctaElId);
      if (!cta) return true;
      const [x, y, w, h] = e.bbox, [cx, cy, cw, ch] = cta.bbox;
      return !(cx >= x && cy >= y && cx + cw <= x + w && cy + ch <= y + h);
    })
    .sort((a, b) => b.s.share - a.s.share)
    .map((x) => x.e);
}

export function offlineDiagnose(input:DiagnoseInput): Hypothesis[] {
  const { perception, elements, ctaElId } = input;
  const round = input.round ?? 1;
  const triedKey = new Set((input.tried ?? []).map((o) => `${o.opId}:${o.targetElId}:${o.params?.rank ?? ''}${o.params?.mode ?? ''}`));
  const fresh = (o:Op) => !triedKey.has(`${o.opId}:${o.targetElId}:${o.params?.rank ?? ''}${o.params?.mode ?? ''}`);
  const m = (id:string) => metricValue(perception.metrics, id);
  const ctaShare = m(METRIC.cta_share), ctaRank = m(METRIC.cta_rank), leak = m(METRIC.leak_share);
  const contrast = perception.metrics.find((x) => x.id === METRIC.cta_contrast);
  const hyps:Hypothesis[] = [];
  const prefix = round === 1 ? 'h' : 'r';
  const push = (claim:string, evidence:string[], ops:Op[]) => {
    const usable = ops.filter(fresh).slice(0, 3);
    if (usable.length) hyps.push({ id: `${prefix}${hyps.length + 1}`, claim, evidenceMetricIds: evidence, ops: usable, kind: 'attention' });
  };

  // 1. weak CTA
  const screen = input.screen ?? { w: 1440, h: 900 };
  const ctaEl = elements.find((e) => e.id === ctaElId);
  const ctaShareFrac = perception.elShares.find((x) => x.id === ctaElId)?.share ?? 0;
  const lift = ctaEl ? attentionLift(ctaShareFrac, ctaEl.bbox, screen.w, screen.h) : 0;
  const ctaWeak = lift < THRESHOLDS.ctaLiftLow || (ctaRank !== undefined && ctaRank > THRESHOLDS.ctaRankMax);
  if (ctaWeak) {
    const ops:Op[] = round === 1
      ? [{ opId: 'cta_emphasis', targetElId: ctaElId }, { opId: 'whitespace_isolation', targetElId: ctaElId, params: { marginPx: 32 } }]
      : [{ opId: 'cta_scale', targetElId: ctaElId }, { opId: 'cta_emphasis', targetElId: ctaElId, params: { rank: 2 } }, { opId: 'whitespace_isolation', targetElId: ctaElId, params: { marginPx: 48 } }];
    push(
      `The main call to action gets ${fmt(ctaShare)} of first-glance attention, ${lift < 1 ? `only ${lift.toFixed(2)}× what its size alone would earn` : `${lift.toFixed(2)}× its size`}, and ranks #${ctaRank ?? '?'} by attention density, so many first-time visitors may not notice it.`,
      [METRIC.cta_share, METRIC.cta_rank],
      ops,
    );
  }

  // 2. attention leak
  if (leak !== undefined && leak > THRESHOLDS.leakHigh) {
    const ops:Op[] = [];
    const hero = elements
      .filter((e) => e.role === 'hero_media')
      .map((e) => ({ e, share: perception.elShares.find((s) => s.id === e.id)?.share ?? 0 }))
      .sort((a, b) => b.share - a.share)[0];
    const exclude = new Set<string>();
    if (hero && hero.share > 0.05) {
      ops.push({ opId: 'hero_media_dampen', targetElId: hero.e.id, params: { mode: round === 1 ? 'opacity' : 'height' } });
      exclude.add(hero.e.id);
    }
    const targets = declutterTargets(input, exclude).filter((e) => fresh({ opId: 'declutter_above_fold', targetElId: e.id }));
    for (const t of targets.slice(0, 3 - ops.length)) ops.push({ opId: 'declutter_above_fold', targetElId: t.id });
    const top = hero && hero.share > 0.05 && hero.share >= (perception.elShares.find((x) => x.id === targets[0]?.id)?.share ?? 0) ? hero.e : targets[0] ?? hero?.e;
    push(
      `${fmt(leak)} of first-glance attention goes to navigation, logos, hero media and other non-goal elements${top ? ` (largest: ${top.role.replace('_', ' ')}${top.text ? ` '${top.text.slice(0, 40)}'` : ''})` : ''}, pulling eyes away from the headline and CTA.`,
      [METRIC.leak_share],
      ops,
    );
  }

  // 3. contrast failure
  if (contrast && contrast.pass === false) {
    push(
      `The CTA text contrast is ${contrast.value}:1, below WCAG AA, so it is harder to read and easier to skip.`,
      [METRIC.cta_contrast],
      [{ opId: 'contrast_boost', targetElId: ctaElId }],
    );
  }

  // Nothing out of range: one low-risk confirmation experiment so the founder can still compare.
  if (hyps.length === 0) {
    push(
      `No metric is out of range (CTA ${fmt(ctaShare)} at ${lift.toFixed(2)}× its size, rank #${ctaRank ?? '?'}, leak ${fmt(leak)}). This is a low-risk check: does more room around the CTA raise its share further?`,
      [METRIC.cta_share, METRIC.leak_share],
      round === 1
        ? [{ opId: 'whitespace_isolation', targetElId: ctaElId, params: { marginPx: 40 } }, { opId: 'cta_scale', targetElId: ctaElId }]
        : [{ opId: 'cta_emphasis', targetElId: ctaElId }],
    );
  }
  return hyps.slice(0, 3);
}

/** Ops in plain words for a hypothesis card. */
export function opsInPlainWords(ops:Op[], elements:El[], labels:Record<OpId, string>): string[] {
  return ops.map((o) => {
    const el = elements.find((e) => e.id === o.targetElId);
    const target = el?.text ? ` ('${el.text.slice(0, 40)}')` : el ? ` (${el.role.replace('_', ' ')})` : '';
    return `${labels[o.opId]}${target}`;
  });
}
