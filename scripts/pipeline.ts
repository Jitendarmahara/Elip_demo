// FULL PIPELINE, LIVE. Real GitHub ledger -> real DeepSeek agents -> deterministic gate.
// No static data: the ledger is your real account; the answers are generated live; the
// only input is the application question text.

import { GithubSource } from '../src/sources/github';
import { claimsFromCollected } from '../src/ledger/claims';
import { buildLedger } from '../src/domain/scoring';
import { DeepSeekClient } from '../src/llm/client';
import { DrafterAgent } from '../src/agents/DrafterAgent';
import { Orchestrator } from '../src/orchestrator/Orchestrator';
import { makeJudge, makeRepair, configSummary } from './agentConfig';
import { loadEnv } from './env';

const QUESTIONS = [
  'Describe your experience building real-time or distributed backend systems.',
  'What have you built with TypeScript, and how production-ready was it?',
  'Tell us about a time you achieved 99.99% uptime at massive scale.', // intentionally bait: the gate should force an abstain
];

async function main() {
  loadEnv();
  const { GITHUB_TOKEN, GITHUB_LOGIN, DEEPSEEK_API_KEY } = process.env;
  if (!GITHUB_TOKEN || !GITHUB_LOGIN || !DEEPSEEK_API_KEY) {
    console.error('Missing GITHUB_TOKEN / GITHUB_LOGIN / DEEPSEEK_API_KEY in .env');
    process.exit(1);
  }

  console.log(`\n⏳ Building live ledger for @${GITHUB_LOGIN} …  (${configSummary()})`);
  const collected = await new GithubSource(GITHUB_TOKEN).collect(GITHUB_LOGIN);
  const ledger = buildLedger(claimsFromCollected(collected));
  console.log(`   ledger: ${ledger.length} claims · ownership ${collected.ownershipVerified ? 'PROVEN' : 'NOT proven'} (keys: ${ledger.map((c) => c.skill).slice(0, 8).join(', ')}…)`);
  for (const w of collected.warnings) console.log(`   ⚠️  ${w}`);

  const llm = new DeepSeekClient({
    apiKey: DEEPSEEK_API_KEY,
    baseUrl: process.env.LLM_BASE_URL,
    model: process.env.LLM_MODEL,
  });
  const orch = new Orchestrator({
    drafter: new DrafterAgent(llm),
    judge: makeJudge(llm),
    repair: makeRepair(llm),
  });

  for (const q of QUESTIONS) {
    console.log('\n' + '═'.repeat(76));
    console.log(`Q: ${q}`);
    const r = await orch.answerQuestion(q, ledger);
    console.log(`\n→ ${r.status.toUpperCase()}`);
    if (r.status === 'answered' && r.answer) {
      for (const s of r.answer.sentences) {
        console.log(`   • ${s.text}`);
        if (s.citations.length) console.log(`     ⤷ grounded in: ${s.citations.join(', ')}`);
      }
    } else if (r.ask) {
      console.log(`   ⚠️  abstained — asking the candidate:`);
      console.log(`   "${r.ask}"`);
    }
    console.log(`\n   agent trace: ${r.events.join('  →  ')}`);
  }
  console.log('\n' + '═'.repeat(76));
}

main().catch((err) => {
  console.error('PIPELINE FAILED:', err?.message ?? err);
  process.exit(1);
});
