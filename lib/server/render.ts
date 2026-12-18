// Live variant rendering: load the page ONCE, then for each variant: inject CSS + text changes,
// wait 300 ms, re-measure boxes, screenshot, restore from the snapshot. ≤ 4 variants, ≤ 32 s soft deadline.
import type { Browser } from 'playwright-core';
import type { El, RenderOut, RenderReq, RenderShot } from '../contracts';
import { parseColor, toHex } from '../engine/color';
import { BrowserSlotTimeoutError, PageEvalTimeoutError, closeBrowser, closeContextSafe, evaluateWithTimeout, launchBrowser, withBrowserSlot, type ContextOpts } from './browser';
import { CaptureError, measure, openPage, screenshot } from './capture';
import { APPLY_JS, RESTORE_JS } from './inpage';
import { assertSafeUrl, SsrfError } from './ssrf';

export const MAX_VARIANTS = 4;
export const RENDER_BUDGET_MS = 32_000;

export async function renderVariants(req:RenderReq, opts:ContextOpts & { browser?:Browser; baseElements?:El[]; budgetMs?:number } = {}): Promise<RenderOut> {
  let url:URL;
  try {
    url = opts.allowPrivate ? new URL(req.url) : await assertSafeUrl(req.url, opts.lookup);
  } catch (e) {
    if (e instanceof SsrfError) throw new CaptureError(e.code, e.message);
    throw e;
  }
  const budgetMs = opts.budgetMs ?? RENDER_BUDGET_MS;
  const started = Date.now();
  const deadlineAt = started + budgetMs;
  const capped = req.variants.slice(0, MAX_VARIANTS);
  const softFallback = (reason:string): RenderOut => ({
    shots: capped.map((v) => ({ variantId: v.id, shot: null, error: reason })),
  });
  const run = async (): Promise<RenderOut> => {
    if (Date.now() >= deadlineAt) {
      return softFallback('render soft deadline reached while waiting for browser slot; CSS patch fallback available');
    }
    const notes:string[] = [];
    const browser = opts.browser ?? (await launchBrowser({ egressGuard: !opts.allowPrivate, lookup: opts.lookup }));
    const shots:RenderShot[] = [];
    try {
      let page;
      try {
        page = await openPage(browser, url.href, req.viewport, notes, { ...opts, deadlineAt });
      } catch (e) {
        // Soft deadline fallback: return CSS-only fallback entries instead of a 504 timeout.
        if (e instanceof CaptureError && e.code === 'timeout') {
          return softFallback('render soft deadline reached while opening page; CSS patch fallback available');
        }
        throw e;
      }
      try {
        for (const v of capped) {
          if (Date.now() >= deadlineAt) {
            shots.push({ variantId: v.id, shot: null, error: 'render soft deadline reached; CSS patch fallback available' });
            continue;
          }
          try {
            const evalLimit = Math.max(1_000, Math.min(6_000, deadlineAt - Date.now()));
            await evaluateWithTimeout(page, `(${APPLY_JS})(${JSON.stringify({ css: v.css, textChanges: v.textChanges, selectors: req.selectors })})`, evalLimit);
            await page.waitForTimeout(300);
            const m = await measure(page, req.selectors, req.ctaElId, req.headlineElId, Math.max(1_000, Math.min(6_000, deadlineAt - Date.now())));
            const shot = await screenshot(page, req.viewport, Math.max(1_500, deadlineAt - Date.now()));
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
            if (e instanceof PageEvalTimeoutError) {
              shots.push({ variantId: v.id, shot: null, error: 'page script stopped responding; CSS patch fallback available' });
              break;
            }
            shots.push({ variantId: v.id, shot: null, error: (e as Error).message.split('\n')[0].slice(0, 160) });
          } finally {
            await evaluateWithTimeout(page, RESTORE_JS, 2_000).catch(() => {});
          }
        }
      } finally {
        await closeContextSafe(page.context());
      }
    } finally {
      if (!opts.browser) await closeBrowser(browser);
    }
    return { shots };
  };
  if (opts.browser) return run();
  try {
    return await withBrowserSlot(run, { waitTimeoutMs: Math.max(1_000, deadlineAt - Date.now()) });
  } catch (e) {
    if (e instanceof BrowserSlotTimeoutError) {
      return softFallback('render browser queue busy; CSS patch fallback available');
    }
    throw e;
  }
}
