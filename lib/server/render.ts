// Live variant rendering: load the page ONCE, then for each variant: inject CSS + text changes,
// wait 300 ms, re-measure boxes, screenshot, restore from the snapshot. ≤ 4 variants, ≤ 45 s total.
import type { Browser } from 'playwright-core';
import type { El, RenderOut, RenderReq, RenderShot } from '../contracts';
import { parseColor, toHex } from '../engine/color';
import { closeBrowser, launchBrowser, type ContextOpts } from './browser';
import { CaptureError, measure, openPage, screenshot } from './capture';
import { APPLY_JS, RESTORE_JS } from './inpage';
import { assertSafeUrl, SsrfError } from './ssrf';

export const MAX_VARIANTS = 4;
export const RENDER_BUDGET_MS = 45_000;

export async function renderVariants(req:RenderReq, opts:ContextOpts & { browser?:Browser; baseElements?:El[] } = {}): Promise<RenderOut> {
  const started = Date.now();
  let url:URL;
  try {
    url = opts.allowPrivate ? new URL(req.url) : await assertSafeUrl(req.url, opts.lookup);
  } catch (e) {
    if (e instanceof SsrfError) throw new CaptureError(e.code, e.message);
    throw e;
  }
  const notes:string[] = [];
  const browser = opts.browser ?? (await launchBrowser({ egressGuard: !opts.allowPrivate, lookup: opts.lookup }));
  const shots:RenderShot[] = [];
  try {
    const page = await openPage(browser, url.href, req.viewport, notes, opts);
    try {
      for (const v of req.variants.slice(0, MAX_VARIANTS)) {
        if (Date.now() - started > RENDER_BUDGET_MS) {
          shots.push({ variantId: v.id, shot: null, error: 'render time budget exceeded' });
          continue;
        }
        try {
          await page.evaluate(`(${APPLY_JS})(${JSON.stringify({ css: v.css, textChanges: v.textChanges, selectors: req.selectors })})`);
          await page.waitForTimeout(300);
          const m = await measure(page, req.selectors, req.ctaElId, req.headlineElId);
          const shot = await screenshot(page, req.viewport);
          const elements:El[] = [];
          for (const [id, box] of Object.entries(m.boxes)) {
            if (!box) continue;
            const base = opts.baseElements?.find((e) => e.id === id);
            const st = m.styles[id];
            const color = parseColor(st?.color), bg = parseColor(st?.bg);
            elements.push({
              ...(base ?? { id, role: 'other' as const }), id, bbox: box, selector: req.selectors[id],
              ...(color ? { color: toHex(color) } : {}), ...(bg ? { bg: toHex(bg) } : {}), ...(st?.fontPx ? { fontPx: st.fontPx } : {}),
            });
          }
          shots.push({ variantId: v.id, shot, elements, layout: { ctaInViewport: m.ctaInViewport, overlapsHeadline: m.overlapsHeadline } });
        } catch (e) {
          shots.push({ variantId: v.id, shot: null, error: (e as Error).message.split('\n')[0].slice(0, 160) });
        } finally {
          await page.evaluate(RESTORE_JS).catch(() => {});
        }
      }
    } finally {
      await page.context().close().catch(() => {});
    }
  } finally {
    if (!opts.browser) await closeBrowser(browser);
  }
  return { shots };
}
