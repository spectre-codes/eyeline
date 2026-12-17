// The CTA the user confirms (S2) is THE goal CTA for the whole run: metrics (M1/M2/M4/M5/M6),
// the LLM payload, offline rules, ops and guardrails. Capture only guesses roles; the confirmation
// overrides the guess. Pure.
import type { CaptureOut, El } from '../contracts';

export const normText = (s?:string) => (s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * The confirmed element becomes cta_primary; any other cta_primary is demoted to cta_secondary
 * (so it counts as leak in M4 and the LLM no longer sees two "main" buttons). Elements are copied
 * only when their role changes.
 */
export function withGoalCta(elements:El[], ctaElId:string): El[] {
  if (!ctaElId || !elements.some((e) => e.id === ctaElId)) return elements;
  return elements.map((e) => {
    if (e.id === ctaElId) return e.role === 'cta_primary' ? e : { ...e, role: 'cta_primary' };
    if (e.role === 'cta_primary') return { ...e, role: 'cta_secondary' };
    return e;
  });
}

/** The whole capture with the confirmed CTA applied to both viewports (mobile by the same id). */
export function applyGoalCta<C extends Pick<CaptureOut, 'elements'>>(capture:C, ctaElId:string): C {
  return {
    ...capture,
    elements: {
      desktop: withGoalCta(capture.elements.desktop, ctaElId),
      mobile: withGoalCta(capture.elements.mobile, ctaElId),
    },
  };
}
