// HUD: "offline" only when no LLM answer was used; mixed runs are not offline.
import { describe, expect, it } from 'vitest';
import type { AgentStep } from '@/lib/contracts';
import { hudFromSteps } from '@/lib/agent/run';

const answer = (tool:string, model = 'openai/gpt-oss-120b', n = 3):AgentStep => ({ tool, summary: `${n} hypotheses from ${model}`, ms: 900, model, tokensIn: 1300, tokensOut: 500 });
const rules = (tool:string):AgentStep => ({ tool, summary: '3 hypotheses from deterministic rules (0 tokens)', ms: 1 });

describe('hudFromSteps', () => {
  it('no LLM answer at all → offline', () => {
    const h = hudFromSteps([{ tool: 'llm.diagnose', summary: 'openai/gpt-oss-120b failed (no HTTP response ENOTFOUND: fetch failed): trying the next model', ms: 12 }, { tool: 'llm.diagnose', summary: 'LLM unavailable (all models failed): offline rules mode', ms: 30 }, rules('rules.diagnose')]);
    expect(h).toMatchObject({ offline: true, offlineRounds: 1, llmCalls: 0, model: 'offline rules' });
  });
  it('mixed run (round 1 LLM, round 2 rules) is NOT offline', () => {
    const h = hudFromSteps([answer('llm.diagnose'), { tool: 'llm.reflect', summary: 'LLM unavailable (LLM rate-limited): offline rules mode', ms: 400 }, rules('rules.reflect')]);
    expect(h).toMatchObject({ offline: false, offlineRounds: 1, llmCalls: 1, tokens: 1800, model: 'openai/gpt-oss-120b' });
  });
  it('an LLM answer whose hypotheses were all dropped does not count as used', () => {
    const h = hudFromSteps([answer('llm.diagnose', 'qwen/qwen3.8-27b', 2), { tool: 'validate.hypotheses', summary: 'No valid hypotheses from the LLM: using offline rules', ms: 0 }, rules('rules.diagnose')]);
    expect(h.offline).toBe(true);
    expect(h.llmCalls).toBe(1); // the call happened and used tokens
  });
  it('a salvaged json_validate_failed reply counts as one call', () => {
    const h = hudFromSteps([{ tool: 'llm.diagnose', summary: 'qwen/qwen3.8-27b: Groq rejected the reply as invalid JSON (HTTP 400 json_validate_failed); recovered the JSON object from it', ms: 900 }, answer('llm.diagnose', 'qwen/qwen3.8-27b')]);
    expect(h).toMatchObject({ llmCalls: 1, offline: false, offlineRounds: 0 });
  });
});
