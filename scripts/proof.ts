// Generates the employer-facing proof page from LIVE data: the real GitHub ledger, a real
// pipeline run (DeepSeek drafter + judge + deterministic gate), and the real deterministic
// trust numbers. No static candidate data — rerun it and the page reflects your account now.

import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GithubSource } from '../src/sources/github';
import { claimsFromCollected } from '../src/ledger/claims';
import { buildLedger } from '../src/domain/scoring';
import { DeepSeekClient } from '../src/llm/client';
import { DrafterAgent } from '../src/agents/DrafterAgent';
import { RelevanceAgent } from '../src/agents/RelevanceAgent';
import { makeJudge, makeRepair, configSummary } from './agentConfig';
import { Orchestrator, type AnswerOutcome } from '../src/orchestrator/Orchestrator';
import { runGateEval, runGamingEval } from '../src/eval/harness';
import { buildCoverage, orderByRelevance } from '../src/fit/coverage';
import { renderProofPage } from '../src/proof/render';
import type { TrustSummary } from '../src/proof/types';
import { loadEnv } from './env';

const ROLE = {
  title: 'Software Engineer Intern (6 months, PPO opportunity) — Elip AI',
  sourceUrl:
    'https://www.ycombinator.com/companies/elip-ai/jobs/Z3IDeCh-software-engineer-intern-6-months-ppo-opportunity',
};

// The application questions. The last is intentional bait: no evidence supports it, so the
// page must show an honest abstention — that is the feature, on display.
const QUESTIONS = [
  'Describe your experience building real-time or distributed backend systems.',
  'What have you built with TypeScript, and how production-ready was it?',
  'Tell us about a time you achieved 99.99% uptime at massive scale.',
];

async function main() {
  loadEnv();
  const { GITHUB_TOKEN, GITHUB_LOGIN, DEEPSEEK_API_KEY } = process.env;
  if (!GITHUB_TOKEN || !GITHUB_LOGIN || !DEEPSEEK_API_KEY) {
    console.error('Missing GITHUB_TOKEN / GITHUB_LOGIN / DEEPSEEK_API_KEY in .env');
    process.exit(1);
  }

  const jdPath = resolve('data/jobs/elip-intern.md');
  let jobDescription: string;
  try {
    jobDescription = readFileSync(jdPath, 'utf8');
  } catch {
    console.error(`Missing job description at ${jdPath}`);
    process.exit(1);
  }

  console.log(`\n⏳ Building live ledger for @${GITHUB_LOGIN} …  (${configSummary()})`);
  const collected = await new GithubSource(GITHUB_TOKEN).collect(GITHUB_LOGIN);
  const ledger = buildLedger(claimsFromCollected(collected));
  console.log(`   ledger: ${ledger.length} claims · ownership ${collected.ownershipVerified ? 'PROVEN' : 'NOT proven'}`);
  for (const w of collected.warnings) console.log(`   ⚠️  ${w}`);

  const llm = new DeepSeekClient({
    apiKey: DEEPSEEK_API_KEY,
    baseUrl: process.env.LLM_BASE_URL,
    model: process.env.LLM_MODEL,
  });

  // Map the role's requirements to the verified ledger. Degrade gracefully: if it fails, the
  // page still renders (ledger + answers) without the fit map rather than crashing.
  console.log(`   matching against role: ${ROLE.title}`);
  let fit: ReturnType<typeof buildCoverage> | undefined;
  let draftingLedger = ledger;
  const relevanceWarnings: string[] = [];
  try {
    const relevance = await new RelevanceAgent(llm).run({ jobDescription, ledger });
    fit = buildCoverage(relevance, ledger);
    draftingLedger = orderByRelevance(ledger, relevance);
    console.log(`   fit: ${fit.coveredCount}/${fit.totalCount} requirements backed by verified evidence`);
  } catch (e) {
    relevanceWarnings.push(`Role fit map unavailable (relevance step failed): ${(e as Error).message}`);
    console.log(`   ⚠️  ${relevanceWarnings[0]}`);
  }

  const orch = new Orchestrator({
    drafter: new DrafterAgent(llm),
    judge: makeJudge(llm),
    repair: makeRepair(llm),
  });

  const answers: AnswerOutcome[] = [];
  for (const q of QUESTIONS) {
    console.log(`   answering: ${q}`);
    answers.push(await orch.answerQuestion(q, draftingLedger));
  }

  // Deterministic trust numbers — free, no network — for the "why trust this" banner.
  const gate = runGateEval();
  const gaming = runGamingEval();
  const trust: TrustSummary = {
    gateCases: gate.metrics.total,
    fabricationPassRate: gate.metrics.fabricationPassRate,
    falseBlockRate: gate.metrics.falseBlockRate,
    gamedProvenLeaks: gaming.metrics.gamedProvenLeaks,
  };

  const html = renderProofPage({
    candidate: { login: GITHUB_LOGIN, profileUrl: `https://github.com/${GITHUB_LOGIN}` },
    generatedAt: new Date().toISOString().slice(0, 10),
    ownershipVerified: collected.ownershipVerified,
    warnings: [...collected.warnings, ...relevanceWarnings],
    ledger,
    answers,
    trust,
    role: ROLE,
    fit,
  });

  const outDir = resolve('proof');
  mkdirSync(outDir, { recursive: true });
  const outFile = resolve(outDir, 'index.html');
  writeFileSync(outFile, html, 'utf8');

  const answered = answers.filter((a) => a.status === 'answered').length;
  const abstained = answers.length - answered;
  console.log(`\n✅ Proof page written: ${outFile}`);
  console.log(`   ${ledger.length} claims · ${answered} answered · ${abstained} abstained`);
}

main().catch((err) => {
  console.error('PROOF FAILED:', err?.message ?? err);
  process.exit(1);
});
