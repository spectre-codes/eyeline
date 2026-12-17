import { describe, expect, it } from 'vitest';
import type { DecisionRecord } from '@/lib/contracts';
import { canonicalJSON, checkIntegrity, finalizeRecord, hashRecord, verifyRecord } from '@/lib/engine/record';
import { sampleSize } from '@/lib/engine/stats';
import { assertSafeUrl, isBlockedIp, makeRequestChecker, normalizeUrl, type LookupFn } from '@/lib/server/ssrf';

const publicLookup:LookupFn = async () => [{ address: '93.184.215.14', family: 4 }];

describe('SSRF guard', () => {
  for (const url of ['https://127.0.0.1/', 'https://10.0.0.5/', 'http://169.254.169.254/latest/meta-data/', 'https://[::1]/', 'https://100.64.1.1/', 'https://[fe80::1]/', 'https://[fd00::1]/', 'https://[::ffff:127.0.0.1]/']) {
    it(`blocks ${url}`, async () => {
      await expect(assertSafeUrl(url, publicLookup)).rejects.toMatchObject({ code: 'blocked_url' });
    });
  }
  it('blocks a hostname that resolves to a private address', async () => {
    const privateLookup:LookupFn = async () => [{ address: '93.184.215.14', family: 4 }, { address: '10.0.0.5', family: 4 }];
    await expect(assertSafeUrl('https://sneaky.example.com/', privateLookup)).rejects.toMatchObject({ code: 'blocked_url' });
  });
  it('blocks localhost names, other schemes, credentials and odd ports', async () => {
    await expect(assertSafeUrl('https://localhost/', publicLookup)).rejects.toMatchObject({ code: 'blocked_url' });
    await expect(assertSafeUrl('file:///etc/passwd', publicLookup)).rejects.toMatchObject({ code: 'blocked_url' });
    await expect(assertSafeUrl('ftp://example.com/', publicLookup)).rejects.toMatchObject({ code: 'blocked_url' });
    await expect(assertSafeUrl('https://user:pw@example.com/', publicLookup)).rejects.toMatchObject({ code: 'blocked_url' });
    await expect(assertSafeUrl('https://example.com:8080/', publicLookup)).rejects.toMatchObject({ code: 'blocked_url' });
  });
  it('upgrades http and adds https:// to bare hosts', async () => {
    expect(normalizeUrl('http://example.com/a').href).toBe('https://example.com/a');
    expect(normalizeUrl('example.com').href).toBe('https://example.com/');
    await expect(assertSafeUrl('example.com', publicLookup)).resolves.toBeInstanceOf(URL);
  });
  it('classifies IPs', () => {
    expect(isBlockedIp('8.8.8.8')).toBe(false);
    expect(isBlockedIp('2606:4700:4700::1111')).toBe(false);
    expect(isBlockedIp('172.20.1.1')).toBe(true);
    expect(isBlockedIp('192.168.1.1')).toBe(true);
    expect(isBlockedIp('::')).toBe(true);
    expect(isBlockedIp('64:ff9b::a00:5')).toBe(true); // NAT64 of 10.0.0.5
  });
  it('request checker (browser interceptor) blocks private sub-requests and caches DNS', async () => {
    let calls = 0;
    const lookup:LookupFn = async (h) => { calls++; return [{ address: h === 'evil.example.com' ? '192.168.0.10' : '93.184.215.14', family: 4 }]; };
    const ok = makeRequestChecker(lookup);
    expect(await ok('https://cdn.example.com/a.js')).toBe(true);
    expect(await ok('https://cdn.example.com/b.js')).toBe(true);
    expect(await ok('https://evil.example.com/x')).toBe(false);
    expect(await ok('http://127.0.0.1:8080/')).toBe(false);
    expect(await ok('data:image/png;base64,AAAA')).toBe(true);
    expect(await ok('chrome://settings')).toBe(false);
    expect(calls).toBe(2);
  });
});

describe('A/B sample size', () => {
  it('p1 = 3%, MDE 20% is within 1% of an independent reference (arcsine method: 13,886 per arm)', () => {
    const plan = sampleSize(0.03, 0.2, 1000);
    expect(Math.abs(plan.nPerArm - 13886) / 13886).toBeLessThan(0.01);
    expect(plan.nPerArm).toBe(13914); // pooled-variance formula in the spec
    expect(plan.days).toBe(Math.ceil((2 * plan.nPerArm) / 1000));
  });
});

describe('Decision Record hash', () => {
  const rec:DecisionRecord = {
    version: 'eyeline/1',
    goal: { action: 'Start a subscription', audience: 'cold_ad', ctaElId: 'e1' },
    bet: { clicks: [{ x: 1, y: 2, order: 1 }], lockedAt: '2026-12-17T10:00:00.000Z', result: { hits: [true, false, false], gapPx: 120, score: 0.333 } },
    perceptionAt: '2026-12-17T10:00:02.000Z',
    hypotheses: [], variants: [], ranking: ['v1', 'original'], decisions: [],
    scoresRevealedAt: '2026-12-17T10:03:00.000Z',
    abPlan: { baseline: 0.03, mde: 0.2, daily: 1000, nPerArm: 13914, days: 28 },
    models: { attention: 'foveacast-v3-1s-int8.onnx@sha256:3d94ce75c9500b61', llm: [] },
    tokens: { in: 0, out: 0 },
  };
  it('is stable for the same record and independent of key order', async () => {
    const a = await hashRecord(rec);
    const b = await hashRecord(JSON.parse(JSON.stringify(rec)));
    const reordered = Object.fromEntries(Object.entries(rec).reverse()) as DecisionRecord;
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toBe(a);
    expect(await hashRecord(reordered)).toBe(a);
    expect(canonicalJSON({ b: 1, a: { d: 2, c: undefined } })).toBe('{"a":{"d":2},"b":1}');
  });
  it('changes when a decision changes, and verifies', async () => {
    const fin = await finalizeRecord(rec);
    expect(await verifyRecord(fin)).toBe(true);
    expect(await verifyRecord({ ...fin, ranking: ['original', 'v1'] })).toBe(false);
    expect(checkIntegrity(rec)).toBe(true);
  });
});
