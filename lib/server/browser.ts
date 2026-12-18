// Headless Chromium launcher: @sparticuz/chromium on Vercel/Lambda, a local Chromium in dev
// (CHROMIUM_PATH, or the newest Playwright-cached build). Shared context hardening + SSRF routing.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Browser, BrowserContext, Page, Route } from 'playwright-core';
import type { Viewport } from '../contracts';
import { EgressUnavailableError, startEgressProxy, type EgressProxy } from './egress';
import { makeRequestChecker, MAX_MEDIA_BYTES, MAX_RESPONSE_BYTES, type LookupFn } from './ssrf';

export const VIEWPORTS:Record<Viewport, { width:number; height:number; isMobile:boolean; hasTouch:boolean; userAgent:string }> = {
  desktop: {
    width: 1440, height: 900, isMobile: false, hasTouch: false,
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 EYELINE/1.0 (+landing-page review)',
  },
  mobile: {
    width: 390, height: 844, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36 EYELINE/1.0 (+landing-page review)',
  },
};

export const NO_MOTION_CSS = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}';

export function localChromium(): string|undefined {
  if (process.env.CHROMIUM_PATH && existsSync(process.env.CHROMIUM_PATH)) return process.env.CHROMIUM_PATH;
  const base = join(homedir(), '.cache', 'ms-playwright');
  if (!existsSync(base)) return undefined;
  const dirs = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const d of dirs) {
    for (const rel of ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-win/chrome.exe']) {
      const p = join(base, d, rel);
      if (existsSync(p)) return p;
    }
  }
  return undefined;
}

export const onServerless = () => !!(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

const egressOf = new WeakMap<Browser, EgressProxy>();

export const DEFAULT_BROWSER_SLOT_WAIT_MS = 15_000;
export const DEFAULT_EVAL_TIMEOUT_MS = 8_000;

export class BrowserSlotTimeoutError extends Error {
  constructor(message = 'Server browser queue busy; please retry shortly.') {
    super(message);
    this.name = 'BrowserSlotTimeoutError';
  }
}

export class PageEvalTimeoutError extends Error {
  constructor(message = 'Page script evaluation timed out.') {
    super(message);
    this.name = 'PageEvalTimeoutError';
  }
}

/**
 * In-process 1-slot semaphore for Chromium launches. Prevents Vercel/Lambda OOM (HTTP 502) when
 * concurrent /api/capture or /api/render requests hit the same warm container, while bounding queue
 * wait time so a slow or hung capture never wedges later requests indefinitely.
 */
let browserSlotTail:Promise<void> = Promise.resolve();
export async function withBrowserSlot<T>(
  fn:()=>Promise<T>,
  opts:{ waitTimeoutMs?:number } = {},
): Promise<T> {
  const waitTimeoutMs = opts.waitTimeoutMs ?? DEFAULT_BROWSER_SLOT_WAIT_MS;
  const prev = browserSlotTail;
  let release!:()=>void;
  browserSlotTail = new Promise<void>((resolve) => { release = resolve; });

  let timedOut = false;
  let timer:ReturnType<typeof setTimeout>|undefined;
  try {
    if (waitTimeoutMs > 0 && Number.isFinite(waitTimeoutMs)) {
      await Promise.race([
        prev,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            timedOut = true;
            reject(new BrowserSlotTimeoutError(`Server browser queue busy (waited ${Math.max(1, Math.round(waitTimeoutMs / 1000))} s). Try again shortly.`));
          }, waitTimeoutMs);
        }),
      ]);
    } else {
      await prev;
    }
  } catch (e) {
    if (timer) clearTimeout(timer);
    // Pass the baton once the active holder releases; never execute `fn` after timing out.
    void prev.finally(() => release());
    throw e;
  }
  if (timer) clearTimeout(timer);
  if (timedOut) {
    release();
    throw new BrowserSlotTimeoutError('Server browser queue wait expired.');
  }
  try {
    return await fn();
  } finally {
    release();
  }
}

/**
 * Run `page.evaluate(script)` with a hard deadline so an infinite JS loop on the target page
 * cannot hang the serverless route or hold the browser slot until the platform 60 s kill.
 */
export async function evaluateWithTimeout<T>(page:Page, script:string, timeoutMs = DEFAULT_EVAL_TIMEOUT_MS): Promise<T> {
  const ms = Math.max(250, timeoutMs);
  let timer:ReturnType<typeof setTimeout>|undefined;
  try {
    return await Promise.race([
      page.evaluate(script) as Promise<T>,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          void page.close({ runBeforeUnload: false }).catch(() => {});
          reject(new PageEvalTimeoutError(`Page script did not respond within ${Math.max(1, Math.round(ms / 1000))} s.`));
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const HEAVY_BINARY_RE = /\.(?:onnx|wasm)(?:$|[?#])/i;
const TRACKER_HOST_RE = /(?:^|\.)(?:google-analytics\.com|analytics\.google\.com|googletagmanager\.com|doubleclick\.net|hotjar\.com|hotjar\.io|fullstory\.com|intercom\.io|intercomcdn\.com|segment\.io|cdn\.segment\.com)$/i;

/**
 * Decide whether a sub-resource request should be aborted in Chromium to save bandwidth/CPU and
 * avoid self-capture stalls (*.onnx / *.wasm) or third-party analytics/tracker hosts.
 * Tracker matching is strictly hostname-only so first-party assets like `/css/intercom.css` or
 * `/logos/intercom.svg` are never blocked.
 */
export function shouldAbortResource(rawUrl:string, resourceType?:string): string|null {
  if (resourceType === 'media') return 'media';
  let parsed:URL|null = null;
  try { parsed = new URL(rawUrl); } catch { /* fall through */ }
  const pathname = parsed?.pathname ?? rawUrl;
  if (HEAVY_BINARY_RE.test(pathname) || HEAVY_BINARY_RE.test(rawUrl)) return 'heavy_binary';
  if (resourceType !== 'document') {
    const host = parsed?.hostname ?? '';
    if (host && TRACKER_HOST_RE.test(host)) return 'tracker';
  }
  return null;
}

/**
 * Launch headless Chromium. By default every connection goes through the egress guard
 * (lib/server/egress.ts), which enforces the SSRF rule at the network layer, redirect hops
 * included. `egressGuard:false` is only for our own scripts that load the local demo server.
 */
export async function launchBrowser(opts:{ egressGuard?:boolean; lookup?:LookupFn; proxyHost?:string } = {}): Promise<Browser> {
  // defence in depth: the deployed functions never browse without the guard
  if (opts.egressGuard === false && onServerless()) throw new EgressUnavailableError('refusing to browse without the egress guard on a server');
  // the guard starts BEFORE Chromium: if it cannot start, this throws and no browser is launched
  const guard = opts.egressGuard === false ? null : await startEgressProxy({ lookup: opts.lookup, host: opts.proxyHost });
  const { chromium } = await import('playwright-core');
  // '<-loopback>' removes Chromium's implicit proxy bypass for localhost/127.0.0.1
  const proxy = guard ? { server: guard.server, bypass: '<-loopback>' } : undefined;
  const guardArgs = guard ? ['--proxy-bypass-list=<-loopback>'] : [];
  let browser:Browser;
  try {
    const local = onServerless() ? undefined : localChromium();
    if (local) {
      browser = await chromium.launch({ executablePath: local, headless: true, proxy, args: ['--disable-dev-shm-usage', '--no-first-run', '--mute-audio', ...guardArgs] });
    } else {
      const sparticuz = (await import('@sparticuz/chromium')).default;
      browser = await chromium.launch({ executablePath: await sparticuz.executablePath(), args: [...sparticuz.args, ...guardArgs], headless: true, proxy });
    }
  } catch (e) {
    await guard?.close();
    throw e;
  }
  if (guard) {
    egressOf.set(browser, guard);
    browser.on('disconnected', () => { void guard.close(); });
  }
  return browser;
}

/** Close a BrowserContext with a safety deadline so a wedged tab cannot stall cleanup. */
export async function closeContextSafe(context:BrowserContext, timeoutMs = 2_000): Promise<void> {
  let timer:ReturnType<typeof setTimeout>|undefined;
  await Promise.race([
    context.close().catch(() => {}),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); }),
  ]);
  if (timer) clearTimeout(timer);
}

/** Close the browser AND its egress guard (call in `finally`; bounded so a wedged page cannot hang teardown). */
export async function closeBrowser(browser:Browser): Promise<void> {
  let timer:ReturnType<typeof setTimeout>|undefined;
  await Promise.race([
    browser.close().catch(() => {}),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, 3_000); }),
  ]);
  if (timer) clearTimeout(timer);
  await egressOf.get(browser)?.close();
}

/** Hosts the egress guard refused for this browser (redirect hops to private addresses etc.). */
export function egressBlocked(browser:Browser): string[] {
  return egressOf.get(browser)?.blocked ?? [];
}

export async function browserAvailable(): Promise<{ available:boolean; detail:string }> {
  if (onServerless()) {
    const bin = join(process.cwd(), 'node_modules', '@sparticuz', 'chromium', 'bin', 'chromium.br');
    return existsSync(bin)
      ? { available: true, detail: '@sparticuz/chromium (serverless)' }
      : { available: false, detail: '@sparticuz/chromium binary not found in the function bundle' };
  }
  const local = localChromium();
  return local ? { available: true, detail: 'local Chromium' } : { available: false, detail: 'no local Chromium: set CHROMIUM_PATH' };
}

export type ContextOpts = { allowPrivate?:boolean; lookup?:LookupFn; notes?:string[] };

/** New incognito context for a viewport: SSRF-checked routing on EVERY request, no downloads/permissions/SW. */
export async function newSafeContext(browser:Browser, viewport:Viewport, opts:ContextOpts = {}): Promise<BrowserContext> {
  const v = VIEWPORTS[viewport];
  const context = await browser.newContext({
    viewport: { width: v.width, height: v.height },
    screen: { width: v.width, height: v.height },
    deviceScaleFactor: 1,
    isMobile: v.isMobile,
    hasTouch: v.hasTouch,
    userAgent: v.userAgent,
    acceptDownloads: false,
    permissions: [],
    serviceWorkers: 'block',
    locale: 'en-US',
    javaScriptEnabled: true,
    ignoreHTTPSErrors: false,
  });
  const allowed = makeRequestChecker(opts.lookup, { allowPrivate: opts.allowPrivate });
  let blocked = 0;
  await context.route('**/*', async (route:Route) => {
    const req = route.request();
    if (!(await allowed(req.url()))) {
      blocked++;
      if (blocked <= 3) opts.notes?.push(`Blocked a request to a non-public address (${new URL(req.url()).hostname})`);
      return route.abort('blockedbyclient');
    }
    const type = req.resourceType();
    if (shouldAbortResource(req.url(), type)) return route.abort('blockedbyclient');
    if (type === 'document') {
      // documents: fetch ourselves so the size is capped
      try {
        // (a 3xx is handed to Chromium, which follows it without calling this handler again: the
        // egress guard checks those hops, and openPage enforces MAX_REDIRECTS on the recorded chain)
        const resp = await route.fetch({ maxRedirects: 0, timeout: 15_000 });
        const body = await resp.body();
        if (body.byteLength > MAX_RESPONSE_BYTES) return route.abort('blockedbyclient');
        return route.fulfill({ response: resp, body });
      } catch {
        return route.abort('failed');
      }
    }
    return route.continue();
  });
  // Size cap on sub-resources by declared length (they stream straight to the browser).
  context.on('response', (res) => {
    const len = Number(res.headers()['content-length'] ?? 0);
    const cap = res.request().resourceType() === 'image' ? MAX_MEDIA_BYTES : MAX_RESPONSE_BYTES;
    if (len > cap) opts.notes?.push(`Skipped an oversized ${res.request().resourceType()} (${(len / 1e6).toFixed(1)} MB)`);
  });
  return context;
}

export async function hardenPage(page:Page) {
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  page.on('popup', (p) => p.close().catch(() => {}));
  page.on('download', (d) => d.cancel().catch(() => {}));
}

export async function settle(page:Page, notes?:string[], maxIdleMs = 6000) {
  const t0 = Date.now();
  const idleTimeout = Math.max(500, Math.min(6000, maxIdleMs));
  await page.waitForLoadState('networkidle', { timeout: idleTimeout }).catch(() => notes?.push(`Network still busy after ${Math.round(idleTimeout / 1000)} s; continuing`));
  let styleTimer:ReturnType<typeof setTimeout>|undefined;
  await Promise.race([
    page.addStyleTag({ content: NO_MOTION_CSS }).catch(() => {}),
    new Promise<void>((resolve) => { styleTimer = setTimeout(resolve, Math.min(2_000, idleTimeout)); }),
  ]);
  if (styleTimer) clearTimeout(styleTimer);
  await page.waitForTimeout(Math.min(800, Math.max(150, idleTimeout)));
  return Date.now() - t0;
}
