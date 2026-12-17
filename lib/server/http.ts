// Route helpers: uniform {error_code, message} errors (never an unhandled 500) and a best-effort
// in-memory per-IP rate limiter (per serverless instance).
import type { ApiError, ErrorCode } from '../contracts';

const STATUS:Record<ErrorCode, number> = {
  bad_request: 400, invalid_url: 400, blocked_url: 400, blocked_by_site: 422, rate_limited: 429,
  timeout: 504, capture_failed: 502, render_failed: 502, llm_unavailable: 503, internal: 500, EGRESS_UNAVAILABLE: 503,
};

export function json<T>(data:T, status = 200, headers:Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
}

export function apiError(code:ErrorCode, message:string, extra:Partial<ApiError> = {}): Response {
  const body:ApiError = { error_code: code, message, ...extra };
  if (code === 'blocked_by_site') body.error = 'blocked_by_site';
  const headers:Record<string, string> = {};
  if (extra.retryAfterS) headers['Retry-After'] = String(extra.retryAfterS);
  return json(body, STATUS[code], headers);
}

export function clientIp(req:Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return req.headers.get('x-real-ip') ?? 'local';
}

const buckets = new Map<string, number[]>();
export const LIMITS = {
  capture: { max: 8, windowMs: 3_600_000 },
  render: { max: 16, windowMs: 3_600_000 },
  llm: { max: 16, windowMs: 3_600_000 },
} as const;

/** Returns null if allowed, or the seconds until the next slot frees up. */
export function rateLimit(kind:keyof typeof LIMITS, ip:string, now = Date.now()): number|null {
  const { max, windowMs } = LIMITS[kind];
  const key = `${kind}:${ip}`;
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) {
    buckets.set(key, hits);
    return Math.ceil((windowMs - (now - hits[0])) / 1000);
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 5000) for (const [k, v] of buckets) if (!v.some((t) => now - t < windowMs)) buckets.delete(k);
  return null;
}

export async function readJson<T>(req:Request, maxBytes = 64 * 1024): Promise<T|null> {
  try {
    const text = await req.text();
    if (text.length > maxBytes) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}
