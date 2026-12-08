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
import { JudgeAgent } from '../src/agents/JudgeAgent';
import { AbstainRepairAgent } from '../src/agents/RepairAgent';
import { RelevanceAgent } from '../src/agents/RelevanceAgent';
import { Orchestrator, type AnswerOutcome } from '../src/orchestrator/Orchestrator';
import { runGateEval, runGamingEval } from '../src/eval/harness';
import { buildCoverage, orderByRelevance } from '../src/fit/coverage';
import { renderProofPage } from '../src/proof/render';
import type { TrustSummary } from '../src/proof/types';

const ROLE = {
  title: 'Software Engineer Intern (6 months, PPO opportunity) — Elip AI',
  sourceUrl:
    'https://www.ycombinator.com/companies/elip-ai/jobs/Z3IDeCh-software-engineer-intern-6-months-ppo-opportunity',
};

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

  const jdPath = resolve('data/elip-jd.md');
  let jobDescription: string;
  try {
    jobDescription = readFileSync(jdPath, 'utf8');
  } catch {
    console.error(`Missing job description at ${jdPath}`);
    process.exit(1);
  }

  console.log(`\n⏳ Building live ledger for @${GITHUB_LOGIN} …`);
  const collected = await new GithubSource(GITHUB_TOKEN).collect(GITHUB_LOGIN);
  const ledger = buildLedger(claimsFromCollected(collected));
  console.log(`   ledger: ${ledger.length} claims`);

  const llm = new DeepSeekClient({
    apiKey: DEEPSEEK_API_KEY,
    baseUrl: process.env.LLM_BASE_URL,
    model: process.env.LLM_MODEL,
  });

  // Relevance: map the real role's requirements to the verified ledger (live DeepSeek).
  console.log(`   matching against role: ${ROLE.title}`);
  const relevance = await new RelevanceAgent(llm).run({ jobDescription, ledger });
  const fit = buildCoverage(relevance, ledger);
  console.log(`   fit: ${fit.coveredCount}/${fit.totalCount} requirements backed by verified evidence`);

  // Lead with role-relevant evidence when drafting (pure emphasis; cites are unchanged).
  const draftingLedger = orderByRelevance(ledger, relevance);

  const orch = new Orchestrator({
    drafter: new DrafterAgent(llm),
    judge: new JudgeAgent(llm),
    repair: new AbstainRepairAgent(),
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
