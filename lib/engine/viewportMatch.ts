// Desktop and mobile captures are separate DOM passes: ids are a hash of a selector path, and
// responsive pages often change that path (e.g. linear.app's "Get started" gets a different id on
// mobile). Match the remaining elements by role + text so the same element has the same id in both
// viewports (M6 tap target, mobile M1). Pure.
import type { El, Role } from '../contracts';
import { normText } from './goalCta';

const CTA_ROLES:ReadonlySet<Role> = new Set<Role>(['cta_primary', 'cta_secondary']);
/** capture guesses roles per viewport; a button can be "primary" on desktop and "secondary" on mobile */
const sameKind = (a:Role, b:Role) => a === b || (CTA_ROLES.has(a) && CTA_ROLES.has(b));

/**
 * Mobile elements, with the id of their desktop counterpart where one exists: same id already, else
 * same text and role kind, else (no text) the only element of that role on both sides. Never
 * creates a duplicate id. Returns the new list and how many were re-matched.
 */
export function alignMobileIds(desktop:El[], mobile:El[]): { mobile:El[]; matched:number } {
  const mobileIds = new Set(mobile.map((e) => e.id));
  const taken = new Set(desktop.filter((d) => mobileIds.has(d.id)).map((d) => d.id)); // already aligned
  const out = mobile.map((e) => ({ ...e }));
  const free = (m:El) => !taken.has(m.id) && !desktop.some((d) => d.id === m.id);
  let matched = 0;
  for (const d of desktop) {
    if (taken.has(d.id)) continue;
    const t = normText(d.text);
    let m:El|undefined;
    if (t) m = out.find((x) => free(x) && sameKind(d.role, x.role) && normText(x.text) === t);
    else {
      const ds = desktop.filter((x) => x.role === d.role), ms = out.filter((x) => x.role === d.role);
      if (ds.length === 1 && ms.length === 1 && free(ms[0])) m = ms[0];
    }
    if (!m) continue;
    m.id = d.id;
    taken.add(d.id);
    matched++;
  }
  return { mobile: out, matched };
}
