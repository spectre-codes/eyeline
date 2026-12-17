// GET /api/health → which tiers are live (record the demo video from a green health check).
import type { HealthRes } from '@/lib/contracts';
import { browserAvailable } from '@/lib/server/browser';
import { json } from '@/lib/server/http';
import { groqModels } from '@/lib/server/llm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const browser = await browserAvailable();
  const groq = !!process.env.GROQ_API_KEY;
  const body:HealthRes = {
    ok: true,
    time: new Date().toISOString(),
    llm: { groq, models: [...(groq ? groqModels(process.env) : []), 'offline-rules'] },
    browser,
    version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'dev',
  };
  return json(body);
}
