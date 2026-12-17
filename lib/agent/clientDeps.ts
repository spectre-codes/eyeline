'use client';
// AgentDeps for the browser: LLM + render through the API routes, perception in the model worker.
import type { RunSource } from '../contracts';
import { api } from '../client/api';
import { getAttentionClient } from '../hooks/useAttentionModel';
import type { AgentDeps } from './run';

/**
 * url runs: LLM + live render + model.  upload runs: LLM + model, no render (CSS patch only).
 * `offline: true` skips the LLM (e.g. the user asked for zero server calls).
 */
export function browserAgentDeps(source:RunSource, opts:{ offline?:boolean } = {}): AgentDeps {
  return {
    llm: opts.offline
      ? async () => ({ fallback: 'offline', reason: 'offline mode', steps: [] })
      : (kind, payload) => api.llm(kind, payload),
    render: source === 'url' ? (req) => api.render(req) : undefined,
    perceive: async (shot, ctx) => getAttentionClient().perceive(shot, ctx),
  };
}
