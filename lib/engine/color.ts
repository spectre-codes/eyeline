// Color math: parsing, WCAG 2.x relative luminance + contrast, sRGB → CIELAB (D65), CIEDE2000.
// Pure, deterministic, 0 tokens.

export type RGB = [r:number, g:number, b:number]; // 0..255
export type Lab = [L:number, a:number, b:number];

const clamp = (v:number, lo:number, hi:number) => (v < lo ? lo : v > hi ? hi : v);

/** Parse #rgb, #rrggbb, #rrggbbaa, rgb()/rgba() (comma or space syntax). Returns null for transparent/unknown. */
export function parseColor(input:string|undefined|null): RGB|null {
  if (!input) return null;
  const s = input.trim().toLowerCase();
  if (s === 'transparent' || s === 'none') return null;
  if (s.startsWith('#')) {
    let h = s.slice(1);
    if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    if (h.length === 8 && parseInt(h.slice(6, 8), 16) === 0) return null;
    const n = parseInt(h.slice(0, 6), 16);
    if (Number.isNaN(n)) return null;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const ch = parts.slice(0, 3).map((p) => (p.endsWith('%') ? (parseFloat(p) * 255) / 100 : parseFloat(p)));
    if (ch.some((v) => Number.isNaN(v))) return null;
    if (parts.length >= 4) {
      const a = parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
      if (a === 0) return null;
    }
    return [clamp(Math.round(ch[0]), 0, 255), clamp(Math.round(ch[1]), 0, 255), clamp(Math.round(ch[2]), 0, 255)];
  }
  if (s === 'white') return [255, 255, 255];
  if (s === 'black') return [0, 0, 0];
  return null;
}

export function toHex([r, g, b]:RGB): string {
  const h = (v:number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

function srgbToLinear(c8:number): number {
  const c = c8 / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function linearToSrgb(c:number): number {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return clamp(v * 255, 0, 255);
}

/** WCAG 2.x relative luminance. */
export function relativeLuminance([r, g, b]:RGB): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

/** WCAG contrast ratio, 1..21. */
export function contrastRatio(a:RGB, b:RGB): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** WCAG large text: ≥ 24 CSS px, or ≥ 18.66 px when bold (weight ≥ 700). */
export function isLargeText(fontPx?:number, fontWeight?:number): boolean {
  if (!fontPx) return false;
  return fontPx >= 24 || (fontPx >= 18.66 && (fontWeight ?? 400) >= 700);
}

/** AA threshold for the given text size. */
export function aaThreshold(fontPx?:number, fontWeight?:number): number {
  return isLargeText(fontPx, fontWeight) ? 3 : 4.5;
}

// D65 reference white
const XN = 0.95047, YN = 1.0, ZN = 1.08883;

export function rgbToLab(rgb:RGB): Lab {
  const r = srgbToLinear(rgb[0]), g = srgbToLinear(rgb[1]), b = srgbToLinear(rgb[2]);
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / XN;
  const y = (0.2126729 * r + 0.7151522 * g + 0.072175 * b) / YN;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / ZN;
  const f = (t:number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function labToRgb([L, a, b]:Lab): RGB {
  const fy = (L + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const finv = (t:number) => (t * t * t > 216 / 24389 ? t * t * t : (116 * t - 16) / (24389 / 27));
  const x = finv(fx) * XN, y = finv(fy) * YN, z = finv(fz) * ZN;
  const r = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const g = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  const bl = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
  return [linearToSrgb(r), linearToSrgb(g), linearToSrgb(bl)].map(Math.round) as RGB;
}

/** CIEDE2000 color difference (Sharma, Wu & Dalal 2005), kL = kC = kH = 1. */
export function deltaE2000(lab1:Lab, lab2:Lab): number {
  const [L1, a1, b1] = lab1;
  const [L2, a2, b2] = lab2;
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + Math.pow(25, 7))));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hp = (b:number, ap:number) => {
    if (b === 0 && ap === 0) return 0;
    const h = Math.atan2(b, ap) / rad;
    return h >= 0 ? h : h + 360;
  };
  const h1p = hp(b1, a1p);
  const h2p = hp(b2, a2p);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  const Lbarp = (L1 + L2) / 2;
  const Cbarp = (C1p + C2p) / 2;
  let hbarp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hbarp = (h1p + h2p) / 2;
    else hbarp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
  }
  const T = 1
    - 0.17 * Math.cos((hbarp - 30) * rad)
    + 0.24 * Math.cos(2 * hbarp * rad)
    + 0.32 * Math.cos((3 * hbarp + 6) * rad)
    - 0.2 * Math.cos((4 * hbarp - 63) * rad);
  const dTheta = 30 * Math.exp(-Math.pow((hbarp - 275) / 25, 2));
  const Cbarp7 = Math.pow(Cbarp, 7);
  const Rc = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + Math.pow(25, 7)));
  const Sl = 1 + (0.015 * Math.pow(Lbarp - 50, 2)) / Math.sqrt(20 + Math.pow(Lbarp - 50, 2));
  const Sc = 1 + 0.045 * Cbarp;
  const Sh = 1 + 0.015 * Cbarp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt(
    Math.pow(dLp / Sl, 2) + Math.pow(dCp / Sc, 2) + Math.pow(dHp / Sh, 2) + Rt * (dCp / Sc) * (dHp / Sh),
  );
}

export function deltaE2000Rgb(a:RGB, b:RGB): number {
  return deltaE2000(rgbToLab(a), rgbToLab(b));
}

/** Smallest ΔE2000 from `c` to any palette color (Infinity for an empty palette). */
export function nearestPaletteDistance(c:RGB, palette:RGB[]): { distance:number; index:number } {
  let best = Infinity, index = -1;
  palette.forEach((p, i) => {
    const d = deltaE2000Rgb(c, p);
    if (d < best) { best = d; index = i; }
  });
  return { distance: best, index };
}

/**
 * Move `fg` lightness (L*) away from `bg` until the contrast reaches `target`, keeping hue/chroma.
 * Returns the adjusted color, or null if even black/white can't reach the target.
 */
export function adjustForContrast(fg:RGB, bg:RGB, target:number): RGB|null {
  if (contrastRatio(fg, bg) >= target) return fg;
  const [L, a, b] = rgbToLab(fg);
  const bgLighter = relativeLuminance(bg) > relativeLuminance(fg);
  // Try both directions; prefer the one that moves L the least.
  const tryDir = (dir:1|-1): RGB|null => {
    for (let step = 1; step <= 100; step++) {
      const Ln = clamp(L + dir * step, 0, 100);
      const c = labToRgb([Ln, a, b]);
      if (contrastRatio(c, bg) >= target) return c;
      if (Ln === 0 || Ln === 100) break;
    }
    return null;
  };
  const primary = tryDir(bgLighter ? -1 : 1);
  if (primary) return primary;
  return tryDir(bgLighter ? 1 : -1);
}

/** Best of black/white text on a background. */
export function bestTextOn(bg:RGB): RGB {
  return contrastRatio([255, 255, 255], bg) >= contrastRatio([0, 0, 0], bg) ? [255, 255, 255] : [0, 0, 0];
}

/** Deterministic k-means on RGB samples (k-means++ style seeding with a fixed LCG). */
export function kmeansColors(samples:RGB[], k:number, iterations = 12): { center:RGB; count:number }[] {
  if (samples.length === 0) return [];
  const kk = Math.min(k, samples.length);
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const d2 = (p:RGB, q:number[]) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
  const centers:number[][] = [samples[Math.floor(rnd() * samples.length)].slice()];
  while (centers.length < kk) {
    const dists = samples.map((s) => Math.min(...centers.map((c) => d2(s, c))));
    const total = dists.reduce((x, y) => x + y, 0);
    if (total === 0) break;
    let r = rnd() * total;
    let idx = 0;
    for (; idx < dists.length - 1; idx++) { r -= dists[idx]; if (r <= 0) break; }
    centers.push(samples[idx].slice());
  }
  const assign = new Int32Array(samples.length);
  for (let it = 0; it < iterations; it++) {
    samples.forEach((s, i) => {
      let best = 0, bd = Infinity;
      centers.forEach((c, j) => { const d = d2(s, c); if (d < bd) { bd = d; best = j; } });
      assign[i] = best;
    });
    const sums = centers.map(() => [0, 0, 0, 0]);
    samples.forEach((s, i) => { const t = sums[assign[i]]; t[0] += s[0]; t[1] += s[1]; t[2] += s[2]; t[3]++; });
    sums.forEach((t, j) => { if (t[3] > 0) centers[j] = [t[0] / t[3], t[1] / t[3], t[2] / t[3]]; });
  }
  const counts = centers.map(() => 0);
  assign.forEach((a) => counts[a]++);
  return centers
    .map((c, j) => ({ center: c.map(Math.round) as RGB, count: counts[j] }))
    .filter((c) => c.count > 0)
    .sort((x, y) => y.count - x.count);
}
