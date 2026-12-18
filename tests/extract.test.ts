// EXTRACT_JS in a real (local) Chromium on fixture pages, no network. Skipped without Chromium.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright-core';
import type { El } from '@/lib/contracts';
import { closeBrowser, evaluateWithTimeout, launchBrowser, localChromium, PageEvalTimeoutError } from '@/lib/server/browser';
import { DISMISS_COOKIES_JS, EXTRACT_JS } from '@/lib/server/inpage';

type Extracted = { elements:El[]; ctaCandidates:string[] };
const hasChromium = !!localChromium();
let browser:Browser;

async function extract(html:string, viewport = { width: 1440, height: 900 }, want?:string[]): Promise<Extracted & { ctaTexts:string[] }> {
  const ctx = await browser.newContext({ viewport });
  try {
    const page = await ctx.newPage();
    await page.setContent(html);
    if (want) await page.evaluate(`window.__eyelineWantCtas = ${JSON.stringify(want)}`);
    const ex = (await page.evaluate(EXTRACT_JS)) as Extracted;
    return { ...ex, ctaTexts: ex.ctaCandidates.map((id) => ex.elements.find((e) => e.id === id)!.text!) };
  } finally { await ctx.close(); }
}

const EXAMPLE = `<html><body style="margin:0;font:16px sans-serif"><div style="width:600px;margin:200px auto">
  <h1>Example Domain</h1><p>This domain is for use in documentation examples without needing permission.</p>
  <p><a href="https://iana.org/help/example-domains">Learn more</a></p></div></body></html>`;

const BTN = 'display:inline-block;padding:10px 18px;background:#5e6ad2;color:#fff;border-radius:6px;font-size:15px;text-decoration:none';
const MOCKUP = `<html><body style="margin:0;font:16px sans-serif;background:#fff">
  <header><nav style="display:flex;gap:20px;padding:20px"><a href="/">Product</a><a href="/pricing">Pricing</a><a href="/signup" style="${BTN}">Sign up</a></nav></header>
  <main style="padding:40px">
    <h1 style="font-size:56px">Plan and build your product</h1>
    <a href="/start" style="${BTN}">Get started</a>
    <div aria-hidden="true" style="margin-top:20px"><button style="${BTN}">Overview</button><button style="${BTN}">Autopilot On</button></div>
    <div role="tablist"><button role="tab" tabindex="-1" style="${BTN}">Issue</button><button role="tab" tabindex="-1" style="${BTN}">Code</button></div>
    <figure><button style="${BTN}">Play demo</button></figure>
    <button style="${BTN};pointer-events:none">Ghost</button>
    <button style="${BTN};font-size:9px">Tiny UI</button>
    <button tabindex="-1" style="${BTN}">Skip me</button>
  </main></body></html>`;

describe.skipIf(!hasChromium)('EXTRACT_JS CTA extraction (local Chromium, fixture pages)', () => {
  beforeAll(async () => { browser = await launchBrowser({ egressGuard: false }); }, 30_000);
  afterAll(async () => { if (browser) await closeBrowser(browser); });

  it('an unstyled "Learn more" link is the CTA (example.com), not the paragraph', async () => {
    const ex = await extract(EXAMPLE);
    expect(ex.ctaTexts).toEqual(['Learn more']);
    expect(ex.elements.find((e) => e.text === 'Learn more')!.role).toBe('cta_primary');
  });

  it('controls inside mockups are never CTAs: aria-hidden, tabs with tabindex=-1, figure, pointer-events:none, tiny text', async () => {
    const ex = await extract(MOCKUP);
    expect(ex.ctaTexts).toEqual(expect.arrayContaining(['Get started', 'Sign up']));
    expect(ex.ctaTexts.filter((t) => !['Get started', 'Sign up'].includes(t))).toEqual([]);
    expect(ex.elements.find((e) => e.text === 'Get started')!.role).toBe('cta_primary');
  });

  it('the mobile pass keeps a desktop CTA that sits just below the first screen (for M6)', async () => {
    const below = EXAMPLE.replace('margin:200px auto', 'margin:900px auto');
    expect((await extract(below, { width: 390, height: 844 })).ctaTexts).toEqual([]);
    expect((await extract(below, { width: 390, height: 844 }, ['learn more'])).ctaTexts).toEqual(['Learn more']);
  });

  it('dismisses French/EU Axeptio cookie banners (refusal first) and excludes consent buttons from CTA candidates', async () => {
    const FRENCH_CONSENT = `<html><body style="margin:0;font:16px sans-serif;background:#fff">
      <main style="padding:40px">
        <h1 style="font-size:48px">Facturation simple pour PME</h1>
        <a href="/start" style="${BTN}">Démarrer gratuitement</a>
      </main>
      <div id="axeptio_overlay" style="position:fixed;bottom:16px;right:16px;padding:16px;background:#111;color:#fff">
        <button id="btn-accept" style="${BTN}">Tout accepter</button>
        <button id="btn-settings" style="${BTN}">Paramétrer</button>
        <button id="btn-refuse" style="${BTN}" onclick="window.__clicked='refuse'">Tout refuser</button>
      </div>
    </body></html>`;
    const ex = await extract(FRENCH_CONSENT);
    expect(ex.ctaTexts).toEqual(['Démarrer gratuitement']);

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await ctx.newPage();
      await page.setContent(FRENCH_CONSENT);
      const log = await page.evaluate(DISMISS_COOKIES_JS);
      const clicked = await page.evaluate('window.__clicked');
      expect(log).toMatch(/Tout refuser/i);
      expect(clicked).toBe('refuse');
    } finally {
      await ctx.close();
    }
  });

  it('keeps real product CTAs containing "accept" (e.g. "Start accepting payments") while excluding consent buttons', async () => {
    const FINTECH = `<html><body style="margin:0;font:16px sans-serif;background:#fff">
      <main style="padding:40px">
        <h1 style="font-size:48px">Modern payments for internet businesses</h1>
        <a href="/signup" style="${BTN}">Start accepting payments</a>
      </main>
      <div class="cookie-banner" style="position:fixed;bottom:12px;left:12px;padding:12px;background:#111;color:#fff">
        <button style="${BTN}">Accept all</button>
        <button style="${BTN}">Accept &amp; continue</button>
        <button style="${BTN}">Manage cookies</button>
      </div>
    </body></html>`;
    const ex = await extract(FINTECH);
    expect(ex.ctaTexts).toEqual(['Start accepting payments']);
  });

  it('aborts evaluateWithTimeout promptly on an infinite-loop page without wedging the browser', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await ctx.newPage();
      await page.setContent('<html><body><h1>Busy</h1></body></html>');
      const t0 = Date.now();
      await expect(evaluateWithTimeout(page, '(() => { while (true) {} })()', 400)).rejects.toBeInstanceOf(PageEvalTimeoutError);
      expect(Date.now() - t0).toBeLessThan(4000);
    } finally {
      await ctx.close().catch(() => {});
    }
    // Verify a normal extraction still succeeds immediately afterward
    const ex = await extract(EXAMPLE);
    expect(ex.ctaTexts).toEqual(['Learn more']);
  }, 15_000);
});
