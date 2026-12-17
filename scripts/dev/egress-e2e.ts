// Dev E2E: with the egress guard on, Chromium must not reach a loopback "secret" server, neither
// directly (sub-resource) nor through a public redirect (httpbin.org/redirect-to → 127.0.0.1).
import { createServer } from 'node:http';
import { EGRESS_HEADER } from '../../lib/server/egress';
import { launchBrowser, newSafeContext, egressBlocked } from '../../lib/server/browser';
async function main() {
  const hits:string[] = [];
  const secret = createServer((req, res) => { hits.push(req.url ?? ''); res.end('SECRET'); });
  await new Promise<void>((r) => secret.listen(0, '127.0.0.1', r));
  const sp = (secret.address() as { port:number }).port;
  const target = `http://127.0.0.1:${sp}/secret`;

  // 1. the capture path: our safe context + a simulated public site that 302s to loopback
  {
    const b = await launchBrowser();
    const notes:string[] = [];
    const ctx = await newSafeContext(b, 'desktop', { notes, lookup: async () => [{ address: '93.184.215.14', family: 4 }] });
    // registered after the SSRF route, so it runs first: plays the public site's 302
    await ctx.route('https://public.example/**', (r) => r.fulfill({ status: 302, headers: { location: target } }));
    const page = await ctx.newPage();
    const r = await page.goto('https://public.example/landing').catch((e) => { console.log('1. goto error', (e as Error).message.split('\n')[0]); return null; });
    console.log('1. capture path → status', r?.status(), 'guard header', r?.headers()[EGRESS_HEADER], '| refused', egressBlocked(b));
    await b.close();
  }
  const redirectUrl = `https://httpbin.org/redirect-to?url=${encodeURIComponent(target)}&status_code=302`;

  // 2. raw browser with the guard but WITHOUT our route handler: does the network layer alone block?
  const b = await launchBrowser();
  const ctx = await b.newContext();
  const page = await ctx.newPage();
  for (const u of [target, redirectUrl, 'http://169.254.169.254/latest/meta-data/']) {
    const r = await page.goto(u, { timeout: 15000 }).then((r) => `HTTP ${r?.status()}`, (e) => (e as Error).message.split('\n')[0].slice(0, 70));
    console.log('2. goto', u.slice(0, 60), '→', r);
  }
  console.log('   guard refused:', egressBlocked(b));
  // 3. public page still works through the guard
  const ok = await page.goto('https://example.com', { timeout: 20000 }).then((r) => r?.status());
  console.log('3. example.com through guard:', ok, await page.title());
  await b.close();
  console.log('secret server hits:', hits.length ? hits : 'none');
  secret.close();
  void newSafeContext;
}
main();
