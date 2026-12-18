// Page capture: one browser session, desktop 1440×900 then mobile 390×844, first-screen JPEG
// screenshots + DOM elements + palette + page text. Used by /api/capture and scripts/precompute-demos.ts.
import { randomUUID } from 'node:crypto';
import jpeg from 'jpeg-js';
import type { Browser, Page } from 'playwright-core';
import type { CaptureOut, El, Shot, Viewport } from '../contracts';
import { deltaE2000Rgb, kmeansColors, parseColor, toHex, type RGB } from '../engine/color';
import { BrowserSlotTimeoutError, PageEvalTimeoutError, VIEWPORTS, closeBrowser, closeContextSafe, egressBlocked, evaluateWithTimeout, hardenPage, launchBrowser, newSafeContext, settle, withBrowserSlot, type ContextOpts } from './browser';
import { BOT_CHECK_JS, DISMISS_COOKIES_JS, EXTRACT_JS, MEASURE_JS } from './inpage';
import { alignMobileIds } from '../engine/viewportMatch';
import { EGRESS_HEADER } from './egress';
import { assertSafeUrl, MAX_REDIRECTS, SsrfError } from './ssrf';

export const SCREENSHOT_TIMEOUT_MS = 12_000;
export const CAPTURE_BUDGET_MS = 22_000;

export class CaptureError extends Error {
  constructor(public code:'bad_request'|'blocked_by_site'|'capture_failed'|'timeout'|'invalid_url'|'blocked_url', message:string) {
    super(message);
  }
}

/** Reject non-HTML responses (e.g., application/pdf, application/zip, binaries) cleanly. */
export function assertHtmlContentType(contentType:string|undefined): void {
  if (!contentType) return;
  const mime = contentType.split(';')[0].trim().toLowerCase();
  if (!mime || mime === 'text/html' || mime === 'application/xhtml+xml') return;
  throw new CaptureError('bad_request', `Expected an HTML web page, but the URL returned ${mime}. Submit a landing page URL or upload a screenshot instead.`);
}

type Extracted = { elements:El[]; ctaCandidates:string[]; palette:string[]; pageText:string; title:string };

export async function openPage(browser:Browser, url:string, viewport:Viewport, notes:string[], opts:ContextOpts & { deadlineAt?:number } = {}): Promise<Page> {
  const context = await newSafeContext(browser, viewport, { ...opts, notes });
  try {
    const page = await context.newPage();
    await hardenPage(page);
    const remaining = () => (opts.deadlineAt ? opts.deadlineAt - Date.now() : 20_000);
    const gotoTimeout = Math.max(3_000, Math.min(20_000, remaining()));
    let res;
    try {
      res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: gotoTimeout });
    } catch (e) {
      const msg = (e as Error).message;
      const refused = egressBlocked(browser);
      if (refused.length) throw new CaptureError('blocked_url', `The page redirected to a non-public address (${refused[refused.length - 1]}); refusing.`);
      if (/timeout/i.test(msg)) throw new CaptureError('timeout', 'The page took too long to start loading.');
      throw new CaptureError('capture_failed', `Could not open the page (${msg.split('\n')[0].slice(0, 120)}).`);
    }
    const status = res?.status() ?? 0;
    let hops = 0;
    for (let r = res?.request().redirectedFrom(); r; r = r.redirectedFrom()) hops++;
    if (hops > MAX_REDIRECTS) throw new CaptureError('capture_failed', `The page redirected ${hops} times (max ${MAX_REDIRECTS}).`);
    if (res?.headers()[EGRESS_HEADER]) {
      throw new CaptureError('blocked_url', `The page redirected to a non-public address (${new URL(res.url()).hostname}); refusing.`);
    }
    if (status === 403 || status === 429) throw new CaptureError('blocked_by_site', `The site refused automated access (HTTP ${status}).`);
    if (status === 503 && await evaluateWithTimeout<boolean>(page, BOT_CHECK_JS, 2_000).catch(() => false)) {
      throw new CaptureError('blocked_by_site', 'The site shows a bot check. EYELINE never bypasses those: upload a screenshot instead.');
    }
    if (status >= 400) throw new CaptureError('capture_failed', `The page returned HTTP ${status}.`);
    assertHtmlContentType(res?.headers()['content-type']);
    if (viewport === 'desktop') notes.push(`Opened ${new URL(page.url()).host} (HTTP ${status})`);
    const settleBudget = opts.deadlineAt ? Math.max(500, Math.min(6000, remaining() - 2500)) : 6000;
    await settle(page, viewport === 'desktop' ? notes : undefined, settleBudget);
    const evalBudget = (cap:number) => Math.max(500, Math.min(cap, remaining()));
    let cookie = '';
    try {
      cookie = (await evaluateWithTimeout<string>(page, DISMISS_COOKIES_JS, evalBudget(4_000))) || '';
    } catch (e) {
      if (e instanceof PageEvalTimeoutError) {
        throw new CaptureError('timeout', 'The page stopped responding to browser scripts.');
      }
    }
    if (cookie) { notes.push(`${cookie} (${viewport})`); await page.waitForTimeout(500); }
    let isBot = false;
    try {
      isBot = Boolean(await evaluateWithTimeout<boolean>(page, BOT_CHECK_JS, evalBudget(3_000)));
    } catch (e) {
      if (e instanceof PageEvalTimeoutError) {
        throw new CaptureError('timeout', 'The page stopped responding to browser scripts.');
      }
    }
    if (isBot) {
      throw new CaptureError('blocked_by_site', 'The site shows a bot check. EYELINE never bypasses those: upload a screenshot instead.');
    }
    try {
      await evaluateWithTimeout(page, 'window.scrollTo(0, 0)', evalBudget(2_000));
    } catch (e) {
      if (e instanceof PageEvalTimeoutError) {
        throw new CaptureError('timeout', 'The page stopped responding to browser scripts.');
      }
    }
    return page;
  } catch (e) {
    await closeContextSafe(context);
    throw e;
  }
}

export async function screenshot(page:Page, viewport:Viewport, timeoutMs = SCREENSHOT_TIMEOUT_MS): Promise<Shot> {
  const v = VIEWPORTS[viewport];
  try {
    const buf = await page.screenshot({ type: 'jpeg', quality: 80, fullPage: false, animations: 'disabled', caret: 'hide', timeout: Math.max(1_500, Math.min(SCREENSHOT_TIMEOUT_MS, timeoutMs)) });
    return { viewport, width: v.width, height: v.height, dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}` };
  } catch (e) {
    const msg = (e as Error)?.message ?? '';
    if ((e as Error)?.name === 'TimeoutError' || /timeout/i.test(msg)) {
      throw new CaptureError('timeout', 'The page took too long to paint a screenshot. Try again, or upload a screenshot instead.');
    }
    throw new CaptureError('capture_failed', `Could not capture a screenshot (${msg.split('\n')[0].slice(0, 120)}).`);
  }
}

export function decodeJpegDataUrl(dataUrl:string): { width:number; height:number; data:Uint8Array } {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const img = jpeg.decode(Buffer.from(b64, 'base64'), { useTArray: true, formatAsRGBA: true });
  return { width: img.width, height: img.height, data: img.data };
}

/** Palette: CSS colours of the main buttons/headline + k-means(5) of the first screen, deduped (ΔE < 6). */
export function buildPalette(cssColors:string[], shot:Shot): string[] {
  const img = decodeJpegDataUrl(shot.dataUrl);
  const samples:RGB[] = [];
  const step = Math.max(1, Math.floor(Math.sqrt((img.width * img.height) / 6000)));
  for (let y = 0; y < img.height; y += step) for (let x = 0; x < img.width; x += step) {
    const i = (y * img.width + x) * 4;
    samples.push([img.data[i], img.data[i + 1], img.data[i + 2]]);
  }
  const fromCss = cssColors.map(parseColor).filter((c):c is RGB => !!c);
  const fromPixels = kmeansColors(samples, 5).map((c) => c.center);
  const out:RGB[] = [];
  for (const c of [...fromCss, ...fromPixels]) if (out.every((p) => deltaE2000Rgb(p, c) >= 6)) out.push(c);
  return out.slice(0, 8).map(toHex);
}

/**
 * Normalise colours to hex. When no DOM ancestor paints a background (the page colour comes from a
 * sibling/fixed layer, common on dark sites), take the dominant colour of the element's box in the
 * screenshot instead of assuming white.
 */
function normaliseColors(els:(El & { bgFromPixels?:boolean })[], shot:Shot): El[] {
  let img:ReturnType<typeof decodeJpegDataUrl>|null = null;
  return els.map(({ bgFromPixels, ...e }) => {
    const color = parseColor(e.color);
    let bg = parseColor(e.bg);
    if (bgFromPixels) {
      const [x, y, w, h] = e.bbox;
      if (y < shot.height && x < shot.width && w > 0 && h > 0) {
        img ??= decodeJpegDataUrl(shot.dataUrl);
        const samples:RGB[] = [];
        const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
        const x1 = Math.min(img.width, Math.ceil(x + w)), y1 = Math.min(img.height, Math.ceil(y + h));
        const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 1500)));
        for (let yy = y0; yy < y1; yy += step) for (let xx = x0; xx < x1; xx += step) {
          const i = (yy * img.width + xx) * 4;
          samples.push([img.data[i], img.data[i + 1], img.data[i + 2]]);
        }
        const dominant = kmeansColors(samples, 2)[0]?.center;
        if (dominant) bg = dominant;
      }
    }
    return { ...e, color: color ? toHex(color) : undefined, bg: bg ? toHex(bg) : undefined, text: e.text || undefined };
  });
}

export async function capturePage(input:string, opts:ContextOpts & { browser?:Browser; budgetMs?:number } = {}): Promise<CaptureOut> {
  const notes:string[] = ['Resolving URL safely'];
  let url:URL;
  try {
    url = opts.allowPrivate ? new URL(input) : await assertSafeUrl(input, opts.lookup);
  } catch (e) {
    if (e instanceof SsrfError) throw new CaptureError(e.code, e.message);
    throw e;
  }
  const budgetMs = opts.budgetMs ?? CAPTURE_BUDGET_MS;
  const started = Date.now();
  const deadlineAt = started + budgetMs;
  const run = async (): Promise<CaptureOut> => {
    if (Date.now() >= deadlineAt) {
      throw new CaptureError('timeout', 'The server was busy and the capture time budget expired. Try again shortly.');
    }
    const browser = opts.browser ?? (await launchBrowser({ egressGuard: !opts.allowPrivate, lookup: opts.lookup }));
    try {
      const shots:Shot[] = [];
      const elements = { desktop: [] as El[], mobile: [] as El[] };
      let meta:Extracted|null = null;
      for (const viewport of ['desktop', 'mobile'] as Viewport[]) {
        if (viewport === 'mobile' && Date.now() >= deadlineAt) {
          notes.push(`Soft time budget (${Math.round(budgetMs / 1000)} s) reached after desktop capture; skipped mobile pass to avoid timeout`);
          break;
        }
        try {
          const page = await openPage(browser, url.href, viewport, notes, { ...opts, deadlineAt });
          try {
            const evalLimit = Math.max(1_000, Math.min(8_000, deadlineAt - Date.now()));
            if (viewport === 'mobile' && meta) {
              const want = meta.ctaCandidates.map((id) => meta!.elements.find((e) => e.id === id)?.text?.toLowerCase()).filter(Boolean);
              await evaluateWithTimeout(page, `window.__eyelineWantCtas = ${JSON.stringify(want)}`, Math.min(2_000, evalLimit)).catch(() => {});
            }
            let ex:Extracted;
            try {
              ex = await evaluateWithTimeout<Extracted>(page, EXTRACT_JS, evalLimit);
            } catch (evalErr) {
              const emsg = (evalErr as Error)?.message ?? '';
              // Handle client-side JS / locale redirects (e.g. / -> /en) that destroy the initial execution context
              if (/execution context was destroyed|navigating/i.test(emsg) && deadlineAt - Date.now() >= 2_500) {
                await page.waitForLoadState('domcontentloaded', { timeout: 2_500 }).catch(() => {});
                await page.waitForTimeout(400).catch(() => {});
                if (viewport === 'mobile' && meta) {
                  const want = meta.ctaCandidates.map((id) => meta!.elements.find((e) => e.id === id)?.text?.toLowerCase()).filter(Boolean);
                  await evaluateWithTimeout(page, `window.__eyelineWantCtas = ${JSON.stringify(want)}`, 1_500).catch(() => {});
                }
                ex = await evaluateWithTimeout<Extracted>(page, EXTRACT_JS, Math.max(1_000, Math.min(6_000, deadlineAt - Date.now())));
              } else {
                throw evalErr;
              }
            }
            const shotLimit = Math.max(1_500, Math.min(SCREENSHOT_TIMEOUT_MS, deadlineAt - Date.now()));
            const shot = await screenshot(page, viewport, shotLimit);
            shots.push(shot);
            elements[viewport] = normaliseColors(ex.elements, shot);
            notes.push(`Extracted ${ex.elements.length} elements (${viewport})`);
            if (viewport === 'desktop') meta = ex;
          } catch (e) {
            if (e instanceof CaptureError) throw e;
            if (e instanceof PageEvalTimeoutError) {
              throw new CaptureError('timeout', 'The page stopped responding during DOM extraction.');
            }
            const msg = (e as Error)?.message ?? '';
            if ((e as Error)?.name === 'TimeoutError' || /timeout/i.test(msg)) {
              throw new CaptureError('timeout', 'The page took too long to settle for extraction.');
            }
            throw new CaptureError('capture_failed', `Could not inspect the page (${msg.split('\n')[0].slice(0, 120)}). Try again, or upload a screenshot instead.`);
          } finally {
            await closeContextSafe(page.context());
          }
        } catch (e) {
          // If desktop already succeeded, never discard it due to a secondary mobile pass failure or budget overrun.
          if (viewport === 'mobile' && shots.length > 0) {
            notes.push(
              e instanceof CaptureError && e.code === 'timeout' || Date.now() >= deadlineAt
                ? 'Mobile pass hit the capture time budget; returning desktop capture'
                : 'Mobile pass did not complete; returning desktop capture',
            );
            break;
          }
          throw e;
        }
      }
      // same element, same id in both viewports (responsive pages change selector paths)
      const aligned = alignMobileIds(elements.desktop, elements.mobile);
      elements.mobile = aligned.mobile;
      if (aligned.matched) notes.push(`Matched ${aligned.matched} mobile element(s) to desktop by role and text`);
      const palette = buildPalette(meta?.palette ?? [], shots[0]);
      return {
        runId: randomUUID(),
        shots,
        elements,
        ctaCandidates: meta?.ctaCandidates ?? [],
        pageText: meta?.pageText ?? '',
        palette,
        notes,
      };
    } finally {
      if (!opts.browser) await closeBrowser(browser);
    }
  };
  if (opts.browser) return run();
  try {
    return await withBrowserSlot(run, { waitTimeoutMs: Math.max(1_000, deadlineAt - Date.now()) });
  } catch (e) {
    if (e instanceof BrowserSlotTimeoutError) throw new CaptureError('timeout', e.message);
    throw e;
  }
}

/** Measure boxes for selectors in an open page (render route + tests). */
export async function measure(page:Page, selectors:Record<string, string>, ctaElId:string, headlineElId?:string, timeoutMs = 6_000) {
  return evaluateWithTimeout<{
    boxes:Record<string, [number, number, number, number]|null>;
    styles:Record<string, { color:string; bg:string; fontPx:number }>;
    ctaInViewport:boolean;
    overlapsHeadline:boolean;
  }>(page, `(${MEASURE_JS})(${JSON.stringify({ selectors, ctaElId, headlineElId })})`, timeoutMs);
}
