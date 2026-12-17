'use client';
// Typed fetch wrappers for the API routes. Network failures come back as ApiError, never throw.
import type { ApiError, CaptureRes, DiagnosePayload, HealthRes, LlmKind, LlmRes, RenderReq, RenderRes } from '../contracts';

async function post<T>(path:string, body:unknown, timeoutMs:number): Promise<T|ApiError> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
    const data = await res.json().catch(() => null);
    if (data && typeof data === 'object') return data as T|ApiError;
    return { error_code: 'internal', message: `Unexpected response (HTTP ${res.status})` };
  } catch (e) {
    const aborted = (e as Error).name === 'AbortError';
    return { error_code: aborted ? 'timeout' : 'internal', message: aborted ? 'The request timed out.' : `Network error in the browser (${(e as Error).message || 'fetch failed'}): are you offline?` };
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  capture: (url:string) => post<CaptureRes>('/api/capture', { url }, 65_000),
  render: (req:RenderReq) => post<RenderRes>('/api/render', req, 65_000),
  llm: (kind:LlmKind, payload:DiagnosePayload) => post<LlmRes>('/api/llm', { kind, payload }, 65_000),
  health: async (): Promise<HealthRes|ApiError> => {
    try { return (await (await fetch('/api/health', { cache: 'no-store' })).json()) as HealthRes; } catch { return { error_code: 'internal', message: 'health check failed' }; }
  },
};
