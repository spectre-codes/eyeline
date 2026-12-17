// Safety net for LLM prose shown to founders (hypothesis claims, headline ideas, rewritten copy):
// field names, metric ids, op ids and element ids that leak from the JSON input are replaced with
// plain words. The prompt already forbids them; this catches what slips through.
import { OP_IDS, type OpId, type Role } from '../contracts';

const METRIC_WORDS:Record<string, string> = {
  M1: 'CTA attention share',
  M2: 'CTA attention rank',
  M3: 'headline attention share',
  M4: 'attention leak',
  M5: 'CTA contrast',
  M6: 'mobile tap target',
  M7: 'elements above the fold',
};

export const OP_WORDS:Record<OpId, string> = {
  cta_emphasis: 'a stronger button colour',
  cta_scale: 'a larger button',
  whitespace_isolation: 'more space around the button',
  hero_media_dampen: 'a toned-down hero image',
  declutter_above_fold: 'less clutter above the fold',
  contrast_boost: 'higher text contrast',
  headline_rewrite: 'a headline rewrite',
};

const ROLE_WORDS:Record<Role, string> = {
  headline: 'headline', subheadline: 'subheadline', cta_primary: 'main button', cta_secondary: 'secondary button',
  nav: 'navigation', logo: 'logo', hero_media: 'hero image', social_proof: 'social proof', price: 'price',
  form: 'form', body_text: 'body text', other: 'element',
};

/** Known field names → plain words. Longest first, so ctaFairShare is not half-replaced. */
const FIELD_WORDS:[RegExp, string][] = [
  [/\b(?:cta)?fair_?share(?:after|before)?\b/gi, 'fair share'],
  [/\bctaShare(?:Before|After)?\b/gi, 'CTA attention share'],
  [/\bctaDeltaPp\b/gi, 'change in CTA attention share'],
  [/\b(?:relChangePct|M1_rel)\b/gi, 'relative change'],
  [/\belShares?\b/gi, 'element shares'],
  [/\b(?:targetElId|ctaElId|elId)\b/gi, 'element'],
  [/\bevidenceMetricIds\b/gi, 'evidence'],
  [/\bheadlineCandidates\b/gi, 'headline ideas'],
  [/\bpageText\b/gi, 'page text'],
  [/\bopId\b/gi, 'change'],
  [/\bbbox\b/gi, 'position'],
];

export type ProseContext = {
  /** element id → role and visible text, from the payload */
  elements?:{ id:string; role:Role; text?:string }[];
  /** identifiers that are real words on the page (brand names such as "iPhone") are left alone */
  pageText?:string;
};

export type ProseFix = { text:string; replaced:string[] };

/** Replace leaked identifiers with plain words. `replaced` lists what was changed (for the agent log). */
export function plainProse(input:string, ctx:ProseContext = {}): ProseFix {
  let text = input;
  const replaced:string[] = [];
  const page = ctx.pageText ?? '';
  const onPage = (w:string) => page.includes(w);
  const sub = (re:RegExp, to:string|((m:string) => string)) => {
    text = text.replace(re, (m) => {
      if (onPage(m)) return m;
      const r = typeof to === 'string' ? to : to(m);
      if (r !== m) replaced.push(`${m} → ${r}`);
      return r;
    });
  };

  // "(M1)", "(M1, M4)" after a number the claim already states: drop the reference
  sub(/\s*\((?:M[1-7](?:_rel)?)(?:\s*[,/&]\s*M[1-7](?:_rel)?)*\)/g, '');
  for (const [re, to] of FIELD_WORDS) sub(re, to);
  sub(/\bM[1-7]\b/g, (m) => METRIC_WORDS[m]);
  for (const op of OP_IDS) sub(new RegExp(`\\b${op}\\b`, 'g'), OP_WORDS[op]);
  for (const role of Object.keys(ROLE_WORDS) as Role[]) if (role.includes('_')) sub(new RegExp(`\\b${role}\\b`, 'g'), ROLE_WORDS[role]);
  // only generated ids (e.g. "e1qqtnhv"): a short or plain-word id would also match ordinary words
  for (const el of (ctx.elements ?? []).filter((e) => e.id.length >= 5 && /\d/.test(e.id))) {
    const name = el.text?.trim() ? `the "${el.text.trim().slice(0, 40)}" ${ROLE_WORDS[el.role]}` : `the ${ROLE_WORDS[el.role]}`;
    sub(new RegExp(`\\b${el.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), name);
  }
  // anything else that still looks like code: camelCase → words, snake_case → words
  sub(/\b[a-z]+(?:[A-Z][a-z0-9]*)+\b/g, (m) => m.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase());
  sub(/\b[a-z]+(?:_[a-z0-9]+)+\b/g, (m) => m.replace(/_/g, ' '));

  text = text.replace(/\s{2,}/g, ' ').replace(/\s+([,.;:)])/g, '$1').trim();
  return { text, replaced };
}
