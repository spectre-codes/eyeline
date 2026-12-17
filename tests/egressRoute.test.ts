// /api/capture and /api/render must answer {error_code:'EGRESS_UNAVAILABLE'} (and never browse)
// when the egress proxy cannot start.
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/server/egress', async (orig) => {
  const real = await orig<typeof import('@/lib/server/egress')>();
  return { ...real, startEgressProxy: vi.fn(async () => { throw new real.EgressUnavailableError('bind failed (test)'); }) };
});
const launched = vi.fn();
vi.mock('playwright-core', () => ({ chromium: { launch: (...a:unknown[]) => { launched(...a); throw new Error('must not launch'); } } }));

const post = (body:unknown) => new Request('http://localhost/api/x', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 200)}` }, body: JSON.stringify(body) });

describe('routes without an egress guard', () => {
  it('/api/capture → 503 EGRESS_UNAVAILABLE, Chromium never launched', async () => {
    const { POST } = await import('@/app/api/capture/route');
    const res = await POST(post({ url: 'https://93.184.215.14/' }));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error_code: 'EGRESS_UNAVAILABLE' });
    expect(launched).not.toHaveBeenCalled();
  });

  it('/api/render → 503 EGRESS_UNAVAILABLE', async () => {
    const { POST } = await import('@/app/api/render/route');
    const res = await POST(post({ url: 'https://93.184.215.14/', viewport: 'desktop', variants: [{ id: 'v1', css: 'a{color:red}', textChanges: [] }], selectors: { c: 'a' }, ctaElId: 'c' }));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error_code: 'EGRESS_UNAVAILABLE' });
    expect(launched).not.toHaveBeenCalled();
  });
});
