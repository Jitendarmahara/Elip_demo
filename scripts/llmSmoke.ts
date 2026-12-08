// Live smoke test for the DeepSeek-backed LLM client. Proves the provider-agnostic
// client works end-to-end and returns valid, parseable JSON. No static data.

import { readFileSync } from 'node:fs';
import { DeepSeekClient, parseJson } from '../src/llm/client';

function loadEnv(path = '.env'): void {
  try {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && m[1] && !(m[1] in process.env)) process.env[m[1]] = m[2];
    }
  } catch {
    /* rely on real environment */
  }
}

async function main() {
  loadEnv();
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    console.error('Missing DEEPSEEK_API_KEY in .env');
    process.exit(1);
  }
  const llm = new DeepSeekClient({
    apiKey,
    baseUrl: process.env.LLM_BASE_URL,
    model: process.env.LLM_MODEL,
  });

  console.log(`\n⏳ Calling ${llm.model} …`);
  const raw = await llm.complete({
    system: 'You are a strict JSON API. Reply with ONLY a JSON object.',
    messages: [
      {
        role: 'user',
        content:
          'Return JSON {"ok": true, "ping": "pong"} exactly, to confirm the connection works.',
      },
    ],
    json: true,
  });

  console.log('raw:', raw);
  const parsed = parseJson<{ ok: boolean; ping: string }>(raw);
  console.log('parsed:', parsed);
  console.log(parsed.ok ? '\n✅ LLM client works end-to-end (valid JSON parsed).' : '\n⚠️ Unexpected payload.');
}

main().catch((err) => {
  console.error('SMOKE FAILED:', err?.message ?? err);
  process.exit(1);
});
