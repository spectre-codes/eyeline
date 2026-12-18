// Mutation library: each op → pure CSS (attention ops) or a text change (copy op).
// Pure CSS only: no DOM cloning, no repositioning. Every rule targets one element's selector.
import { COPY_OPS, OP_LABELS, type El, type Op, type OpId, type Variant } from '../contracts';
import {
  aaThreshold, adjustForContrast, bestTextOn, contrastRatio, deltaE2000Rgb, parseColor, rgbToLab, toHex, type RGB,
} from './color';

/** A color/size change the guardrails must check (contrast + palette distance). */
export type StyleChange = { elId:string; label:string; color?:string; bg?:string; fontPx?:number; newColors:string[]; /** this op sets font-size */ resized?:boolean };
export type BuiltVariant = Variant & { styleChanges:StyleChange[] };

export type OpContext = {
  elements:El[];
  palette:string[];
  /** colour behind the CTA (section/page background); defaults to the headline's bg or white */
  pageBg?:string;
};

export const isCopyOp = (op:OpId) => COPY_OPS.includes(op);

export function selectorFor(el:El): string {
  return el.selector ?? `[data-eyeline-id="${el.id}"] /* replace with your element's selector */`;
}

const short = (t?:string) => (t ? (t.length > 32 ? `${t.slice(0, 29)}...` : t) : '');
const elLabel = (el:El) => (el.text ? `'${short(el.text)}'` : `${el.role} ${el.id}`);
const px = (v:number) => `${Math.round(v)}px`;

function pageBgFor(ctx:OpContext): RGB {
  const fromCtx = parseColor(ctx.pageBg);
  if (fromCtx) return fromCtx;
  const h = ctx.elements.find((e) => e.role === 'headline');
  return parseColor(h?.bg) ?? [255, 255, 255];
}

/**
 * cta_emphasis: pick the palette colour that stands out most from the page background while
 * keeping AA text contrast (current text colour if it passes, else black/white). `rank` 2 = second best.
 */
export function pickEmphasisColor(cta:El, ctx:OpContext, rank = 1): { bg:RGB; text:RGB }|null {
  const pageBg = pageBgFor(ctx);
  const currentText = parseColor(cta.color);
  const need = aaThreshold(cta.fontPx);
  const all = ctx.palette
    .map(parseColor)
    .filter((c):c is RGB => !!c)
    .map((bg) => {
      const text = currentText && contrastRatio(currentText, bg) >= need ? currentText : bestTextOn(bg);
      const [, a, b] = rgbToLab(bg);
      return { bg, text, standOut: contrastRatio(bg, pageBg), chroma: Math.hypot(a, b), textOk: contrastRatio(text, bg) >= need };
    })
    .filter((c) => c.textOk);
  // Tier 1: meets WCAG 1.4.11 non-text contrast (≥ 3:1 vs the page) → most saturated brand colour first.
  const tier1 = all.filter((c) => c.standOut >= 3).sort((a, b) => b.chroma - a.chroma || b.standOut - a.standOut);
  // Tier 2: visibly different (≥ 1.5:1) → highest contrast first.
  const tier2 = all.filter((c) => c.standOut >= 1.5 && c.standOut < 3).sort((a, b) => b.standOut - a.standOut);
  // skip a candidate identical to the current background (no change)
  const curBg = parseColor(cta.bg);
  const fresh = [...tier1, ...tier2].filter((c) => !curBg || toHex(c.bg) !== toHex(curBg));
  return fresh[rank - 1] ?? fresh[0] ?? null;
}

/**
 * contrast_boost colour: brand palette FIRST (the palette colour closest in ΔE2000 to the current
 * text colour that reaches AA on the element's background); only if none does, synthesize one by
 * moving the current colour's lightness (which the palette guardrail may then reject).
 */
export function pickContrastColor(el:El, ctx:OpContext): { color:RGB|null; source:'palette'|'synthesized'; need:number }|null {
  const fg = parseColor(el.color), bg = parseColor(el.bg);
  if (!fg || !bg) return null;
  const need = aaThreshold(el.fontPx);
  const fromPalette = ctx.palette
    .map(parseColor)
    .filter((c):c is RGB => !!c && toHex(c) !== toHex(bg) && contrastRatio(c, bg) >= need)
    .sort((a, b) => deltaE2000Rgb(a, fg) - deltaE2000Rgb(b, fg))[0];
  if (fromPalette) return { color: fromPalette, source: 'palette', need };
  return { color: adjustForContrast(fg, bg, need), source: 'synthesized', need };
}

function opCss(op:Op, el:El, ctx:OpContext): { css:string; change?:StyleChange; note?:string } {
  const sel = selectorFor(el);
  const p = op.params ?? {};
  switch (op.opId) {
    case 'cta_emphasis': {
      const pick = pickEmphasisColor(el, ctx, Number(p.rank ?? 1));
      if (!pick) return { css: '', note: 'no palette colour both stands out and keeps AA contrast' };
      const bg = toHex(pick.bg), color = toHex(pick.text);
      const textChanged = !parseColor(el.color) || toHex(parseColor(el.color)!) !== color;
      return {
        css: `${sel} {\n  background-color: ${bg} !important;\n  border-color: ${bg} !important;\n  color: ${color} !important;\n  font-weight: 600 !important;\n  max-width: 100% !important;\n  box-sizing: border-box !important;\n}`,
        change: { elId: el.id, label: elLabel(el), color, bg, fontPx: el.fontPx, newColors: textChanged ? [bg, color] : [bg] },
      };
    }
    case 'cta_scale': {
      const f = el.fontPx ?? 16;
      const [, , w, h] = el.bbox;
      // estimate current padding from the box: text line ≈ 1.2·font, glyph width ≈ 0.55·font
      const textW = Math.min(w, 0.55 * f * Math.max(1, (el.text ?? '').length));
      const padY = Math.min(40, Math.max(6, (h - 1.2 * f) / 2));
      const padX = Math.min(64, Math.max(10, (w - textW) / 2));
      return {
        css: `${sel} {\n  font-size: ${px(f * 1.1)} !important;\n  padding: ${px(padY * 1.25)} ${px(padX * 1.25)} !important;\n  max-width: 100% !important;\n  box-sizing: border-box !important;\n}`,
        change: { elId: el.id, label: elLabel(el), color: el.color, bg: el.bg, fontPx: f * 1.1, newColors: [], resized: true },
      };
    }
    case 'whitespace_isolation': {
      const m = Math.min(48, Math.max(24, Number(p.marginPx ?? 32)));
      return { css: `${sel} {\n  margin-top: ${m}px !important;\n  margin-bottom: ${m}px !important;\n}` };
    }
    case 'hero_media_dampen': {
      if (p.mode === 'height') {
        return { css: `${sel} {\n  max-height: ${px(el.bbox[3] * 0.7)} !important;\n  object-fit: cover !important;\n}` };
      }
      return { css: `${sel} {\n  opacity: 0.7 !important;\n}` };
    }
    case 'declutter_above_fold':
      return { css: `${sel} {\n  visibility: hidden !important;\n}` };
    case 'contrast_boost': {
      const pick = pickContrastColor(el, ctx);
      if (!pick) return { css: '', note: `unknown colours on ${elLabel(el)}` };
      if (!pick.color) return { css: '', note: `no lightness reaches ${pick.need}:1 on ${elLabel(el)}` };
      const color = toHex(pick.color);
      const why = pick.source === 'palette'
        ? `brand palette colour closest to the current text that reaches ${pick.need}:1`
        : `synthesized: no brand palette colour reaches ${pick.need}:1 on this background`;
      return {
        css: `${sel} {\n  color: ${color} !important; /* ${why} */\n}`,
        change: { elId: el.id, label: elLabel(el), color, bg: el.bg, fontPx: el.fontPx, newColors: [color] },
      };
    }
    case 'headline_rewrite':
      return { css: '' };
  }
}

/**
 * One effective style per element: later ops override earlier ones (same as the CSS cascade, since
 * every rule is !important on the same selector and later rules win). Guardrails then check the
 * colours the visitor will actually see, e.g. cta_scale + cta_emphasis is checked on the NEW colours.
 */
export function mergeStyleChanges(changes:StyleChange[]): StyleChange[] {
  const byEl = new Map<string, StyleChange>();
  for (const c of changes) {
    const prev = byEl.get(c.elId);
    if (!prev) { byEl.set(c.elId, { ...c, newColors: [...c.newColors] }); continue; }
    const recoloured = c.newColors.length > 0;
    byEl.set(c.elId, {
      ...prev,
      color: recoloured ? c.color ?? prev.color : prev.newColors.length ? prev.color : c.color ?? prev.color,
      bg: recoloured ? c.bg ?? prev.bg : prev.newColors.length ? prev.bg : c.bg ?? prev.bg,
      fontPx: c.resized ? c.fontPx : prev.resized ? prev.fontPx : c.fontPx ?? prev.fontPx,
      resized: prev.resized || c.resized,
      newColors: [...new Set([...prev.newColors, ...c.newColors])],
    });
  }
  return [...byEl.values()];
}

/** Build a variant from ≤ 3 ops. Status starts 'ok'; guardrails may reject it afterwards. */
export function buildVariant(id:string, ops:Op[], ctx:OpContext): BuiltVariant {
  const byId = new Map(ctx.elements.map((e) => [e.id, e]));
  const cssParts:string[] = [];
  const textChanges:Variant['textChanges'] = [];
  const styleChanges:StyleChange[] = [];
  const reasons:string[] = [];
  for (const op of ops.slice(0, 3)) {
    const el = byId.get(op.targetElId);
    if (!el) { reasons.push(`unknown target element ${op.targetElId}`); continue; }
    if (op.opId === 'headline_rewrite') {
      const to = String(op.params?.to ?? '').trim();
      if (to) textChanges.push({ elId: el.id, from: el.text ?? '', to });
      else reasons.push('headline_rewrite without new text');
      continue;
    }
    const r = opCss(op, el, ctx);
    if (r.note) reasons.push(r.note);
    if (r.css) cssParts.push(`/* ${op.opId}: ${OP_LABELS[op.opId]} */\n${r.css}`);
    if (r.change) styleChanges.push(r.change);
  }
  const empty = cssParts.length === 0 && textChanges.length === 0;
  return {
    id,
    ops: ops.slice(0, 3),
    status: empty ? 'rejected' : 'ok',
    reasons: empty ? [...reasons, 'no applicable change'] : reasons,
    css: cssParts.join('\n\n'),
    textChanges,
    styleChanges: mergeStyleChanges(styleChanges),
  };
}

/** Strip the internal styleChanges field (contract shape). */
export function toVariant(v:BuiltVariant): Variant {
  const { styleChanges: _s, ...rest } = v;
  return rest;
}

/** Split a variant's recorded/measured CSS into per-op blocks keyed by their opId comment header. */
function splitRecordedCssBlocks(css:string): { opId:string; block:string }[] {
  const trimmed = css.trim();
  if (!trimmed) return [];
  const raw = trimmed.split(/\n\n(?=\/\*\s*[a-z_]+:)/);
  const out:{ opId:string; block:string }[] = [];
  for (const part of raw) {
    const m = /^\/\*\s*([a-z_]+):/.exec(part.trim());
    if (!m) return [];
    out.push({ opId: m[1], block: part.trim() });
  }
  return out;
}

/**
 * The final patch from the ops the founder kept. Preserves each variant's exact measured `v.css`
 * blocks when available so the exported CSS patch never drifts from what was rendered and logged
 * in the Decision Record.
 */
export function patchCss(variants:Variant[], kept:{ variantId:string; opId:OpId }[], ctx:OpContext): string {
  const header = `/* eyeline.patch.css — generated by EYELINE. Predicted attention, not a measured result:\n   validate with the A/B plan before shipping. */`;
  const blocks:string[] = [];
  for (const v of variants) {
    const cssOps = v.ops.filter((o) => !isCopyOp(o.opId));
    const keepOps = cssOps.filter((o) => kept.some((k) => k.variantId === v.id && k.opId === o.opId));
    if (!keepOps.length) continue;

    if (v.css.trim()) {
      if (keepOps.length === cssOps.length) {
        blocks.push(`/* from variant ${v.id} */\n${v.css.trim()}`);
        continue;
      }
      const recordedBlocks = splitRecordedCssBlocks(v.css);
      if (recordedBlocks.length === cssOps.length) {
        const picked = recordedBlocks
          .filter((_, idx) => kept.some((k) => k.variantId === v.id && k.opId === cssOps[idx].opId))
          .map((b) => b.block);
        if (picked.length > 0) {
          blocks.push(`/* from variant ${v.id} */\n${picked.join('\n\n')}`);
          continue;
        }
      }
    }

    const rebuilt = buildVariant(v.id, keepOps, ctx);
    if (rebuilt.css) blocks.push(`/* from variant ${v.id} */\n${rebuilt.css}`);
  }
  return [header, ...blocks].join('\n\n') + '\n';
}
