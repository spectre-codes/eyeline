// Production Playwright regression test generator.
// CRITICAL: NEVER import `@playwright/test` or `playwright-core` in this file!
// Pure template string only so Vercel serverless bundles stay well under the 250 MB limit.

export type PlaywrightSpecInput = {
  url:string;
  goal:string;
  ctaSelector:string;
  ctaLabel:string;
  cssPatch:string;
  decisionHash:string;
};

export type PlaywrightSpecExport = {
  filename:'eyeline-regression.spec.ts';
  content:string;
};

const safeComment = (s:string) => s.replace(/\*\//g, '* /').replace(/\r?\n/g, ' ').trim();

/**
 * Generate a 100% self-contained runnable Playwright regression test (`eyeline-regression.spec.ts`)
 * with real inline WCAG 2.1 relative luminance + contrast math inside `page.evaluate()`,
 * above-the-fold `boundingBox()` checks at 1440×900 and 390×844, and the embedded `decisionHash`.
 */
export function generatePlaywrightSpec(input:PlaywrightSpecInput): PlaywrightSpecExport {
  const url = input.url || 'https://example.com';
  const goal = input.goal || 'Primary conversion action';
  const ctaSelector = input.ctaSelector || 'a, button';
  const ctaLabel = input.ctaLabel || 'Primary CTA';
  const cssPatch = input.cssPatch || '';
  const decisionHash = input.decisionHash || 'unhashed';

  const content = `/**
 * EYELINE Attention & Accessibility Regression Spec
 *
 * Goal:          ${safeComment(goal)}
 * Target URL:    ${safeComment(url)}
 * CTA:           ${safeComment(ctaLabel)} (${safeComment(ctaSelector)})
 * Decision Hash: ${safeComment(decisionHash)}
 *
 * Run with:
 *   npx playwright test eyeline-regression.spec.ts
 */
import { test, expect, type Page } from '@playwright/test';

const TARGET_URL = ${JSON.stringify(url)};
const GOAL = ${JSON.stringify(goal)};
const CTA_SELECTOR = ${JSON.stringify(ctaSelector)};
const CTA_LABEL = ${JSON.stringify(ctaLabel)};
const DECISION_HASH = ${JSON.stringify(decisionHash)};
const CSS_PATCH = ${JSON.stringify(cssPatch)};

type ContrastAudit = {
  found: boolean;
  ratio: number;
  threshold: number;
  pass: boolean;
  fontSizePx: number;
  fontWeight: number;
  fg: string;
  bg: string;
};

/**
 * Real WCAG 2.1 relative luminance and contrast ratio evaluated directly in the browser.
 * Alpha-composites translucent backgrounds up the ancestor chain before computing luminance.
 */
async function measureCtaContrast(page: Page, selector: string): Promise<ContrastAudit> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) {
      return { found: false, ratio: 0, threshold: 4.5, pass: false, fontSizePx: 0, fontWeight: 400, fg: '', bg: '' };
    }

    const parseRgba = (color: string): [number, number, number, number] | null => {
      const m = (color || '').match(/[\\d.]+/g);
      if (!m || m.length < 3) return null;
      return [Number(m[0]), Number(m[1]), Number(m[2]), m.length > 3 ? Number(m[3]) : 1];
    };

    const resolveEffectiveBg = (node: Element): [number, number, number] => {
      const layers: [number, number, number, number][] = [];
      let cur: Element | null = node;
      while (cur && cur.nodeType === 1) {
        const parsed = parseRgba(getComputedStyle(cur).backgroundColor);
        if (parsed && parsed[3] > 0) {
          layers.push(parsed);
          if (parsed[3] >= 0.999) break;
        }
        cur = cur.parentElement;
      }
      let base: [number, number, number] = [255, 255, 255];
      if (layers.length > 0 && layers[layers.length - 1][3] >= 0.999) {
        const opaque = layers.pop()!;
        base = [opaque[0], opaque[1], opaque[2]];
      }
      let [r, g, b] = base;
      while (layers.length > 0) {
        const [lr, lg, lb, la] = layers.pop()!;
        r = lr * la + r * (1 - la);
        g = lg * la + g * (1 - la);
        b = lb * la + b * (1 - la);
      }
      return [Math.round(r), Math.round(g), Math.round(b)];
    };

    const linearize = (channel8: number): number => {
      const s = channel8 / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };

    const relativeLuminance = ([r, g, b]: [number, number, number]): number =>
      0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);

    const contrastRatio = (fg: [number, number, number], bg: [number, number, number]): number => {
      const l1 = relativeLuminance(fg);
      const l2 = relativeLuminance(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const cs = getComputedStyle(el);
    const bgRgb = resolveEffectiveBg(el);
    const fgRaw = parseRgba(cs.color) ?? [0, 0, 0, 1];
    const fgRgb: [number, number, number] = [
      Math.round(fgRaw[0] * fgRaw[3] + bgRgb[0] * (1 - fgRaw[3])),
      Math.round(fgRaw[1] * fgRaw[3] + bgRgb[1] * (1 - fgRaw[3])),
      Math.round(fgRaw[2] * fgRaw[3] + bgRgb[2] * (1 - fgRaw[3])),
    ];

    const fontSizePx = parseFloat(cs.fontSize) || 16;
    const rawWeight = parseInt(cs.fontWeight, 10);
    const fontWeight = Number.isFinite(rawWeight) ? rawWeight : (cs.fontWeight === 'bold' ? 700 : 400);
    const isLargeText = fontSizePx >= 24 || (fontSizePx >= 18.66 && fontWeight >= 700);
    const threshold = isLargeText ? 3.0 : 4.5;
    const ratio = Math.floor(contrastRatio(fgRgb, bgRgb) * 100) / 100;

    return {
      found: true,
      ratio,
      threshold,
      pass: ratio >= threshold,
      fontSizePx,
      fontWeight,
      fg: \`rgb(\${fgRgb.join(', ')})\`,
      bg: \`rgb(\${bgRgb.join(', ')})\`,
    };
  }, selector);
}

test.describe(\`EYELINE regression [\${DECISION_HASH.slice(0, 12)}] — \${GOAL}\`, () => {
  test(\`Desktop 1440x900: "\${CTA_LABEL}" stays above the fold and passes WCAG 2.1 AA\`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded' });
    if (CSS_PATCH.trim()) {
      await page.addStyleTag({ content: CSS_PATCH });
    }

    const cta = page.locator(CTA_SELECTOR).first();
    await expect(cta).toBeVisible();

    const box = await cta.boundingBox();
    expect(box, 'CTA boundingBox should exist on desktop').not.toBeNull();
    expect(box!.width).toBeGreaterThan(0);
    expect(box!.height).toBeGreaterThan(0);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(1440);
    expect(box!.y + box!.height).toBeLessThanOrEqual(900);

    const h1 = page.locator('h1').first();
    if ((await h1.count()) > 0 && (await h1.isVisible())) {
      const h1Box = await h1.boundingBox();
      if (h1Box) {
        const overlapX = Math.min(box!.x + box!.width, h1Box.x + h1Box.width) - Math.max(box!.x, h1Box.x);
        const overlapY = Math.min(box!.y + box!.height, h1Box.y + h1Box.height) - Math.max(box!.y, h1Box.y);
        expect(overlapX > 1 && overlapY > 1, 'CTA must not overlap the primary headline').toBe(false);
      }
    }

    const audit = await measureCtaContrast(page, CTA_SELECTOR);
    expect(audit.found).toBe(true);
    expect(audit.ratio, \`WCAG 2.1 contrast \${audit.ratio}:1 (\${audit.fg} on \${audit.bg}) must meet \${audit.threshold}:1\`).toBeGreaterThanOrEqual(audit.threshold);
  });

  test(\`Mobile 390x844: "\${CTA_LABEL}" stays above the fold, meets tap target, and has no overflow\`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded' });
    if (CSS_PATCH.trim()) {
      await page.addStyleTag({ content: CSS_PATCH });
    }

    const cta = page.locator(CTA_SELECTOR).first();
    await expect(cta).toBeVisible();

    const box = await cta.boundingBox();
    expect(box, 'CTA boundingBox should exist on mobile').not.toBeNull();
    expect(box!.width, 'WCAG 2.2 SC 2.5.8 minimum tap width').toBeGreaterThanOrEqual(24);
    expect(box!.height, 'WCAG 2.2 SC 2.5.8 minimum tap height').toBeGreaterThanOrEqual(24);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    expect(box!.y + box!.height).toBeLessThanOrEqual(844);

    const overflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflowPx, 'Patched page must not cause horizontal overflow on mobile').toBeLessThanOrEqual(1);

    const audit = await measureCtaContrast(page, CTA_SELECTOR);
    expect(audit.found).toBe(true);
    expect(audit.ratio, \`Mobile WCAG 2.1 contrast \${audit.ratio}:1 (\${audit.fg} on \${audit.bg}) must meet \${audit.threshold}:1\`).toBeGreaterThanOrEqual(audit.threshold);
  });
});
`;

  return { filename: 'eyeline-regression.spec.ts', content };
}
