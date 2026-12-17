// Dev E2E smoke: open /dev/engine in headless Chromium, let the worker download + verify + run the
// model, print the log and any console errors. Usage: tsx scripts/dev/e2e-smoke.ts http://localhost:3000
import { launchBrowser } from '../../lib/server/browser';
async function main() {
  const base = process.argv[2] ?? 'http://localhost:3000';
  const browser = await launchBrowser({ egressGuard: false }); // talks to our own local dev server
  const page = await browser.newPage();
  const errors:string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const t0 = Date.now();
  await page.goto(`${base}/dev/engine`);
  await page.waitForFunction(() => /model: (ready|error)/.test(document.querySelector('[data-testid=model-state]')?.textContent ?? ''), null, { timeout: 180_000 });
  console.log('state after', Date.now() - t0, 'ms:', await page.textContent('[data-testid=model-state]'));
  await page.click('[data-testid=run]');
  await page.waitForFunction(() => /OK|ERROR/.test(document.querySelector('[data-testid=log]')?.textContent ?? ''), null, { timeout: 120_000 });
  console.log(await page.textContent('[data-testid=log]'));
  // second load: should come from the Cache API
  await page.reload();
  await page.waitForFunction(() => /model: (ready|error)/.test(document.querySelector('[data-testid=model-state]')?.textContent ?? ''), null, { timeout: 60_000 });
  console.log('reload state:', await page.textContent('[data-testid=model-state]'));
  console.log('console errors/warnings:', errors.length ? errors.join('\n') : 'none');
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
