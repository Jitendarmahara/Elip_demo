// Shared, env-driven construction of the LLM-backed agents so the pipeline and proof page
// agree on config. Defaults match the measured eval; richer modes are one env var away:
//   JUDGE_SAMPLES (default 1) — self-consistency; N>1 samples the judge N times.
//   JUDGE_VOTE    (default "majority") — or "unanimous" for the conservative rule.
//   REPAIR        (default "abstain") — "revise" opts into the LLM reviser (still re-checked).

import type { LlmClient } from '../src/llm/client';
import { JudgeAgent, type JudgeVote } from '../src/agents/JudgeAgent';
import { AbstainRepairAgent, RevisionRepairAgent } from '../src/agents/RepairAgent';
import type { JudgeAgent as JudgeContract, RepairAgent } from '../src/agents/contracts';

export function makeJudge(llm: LlmClient): JudgeContract {
  const samples = Number(process.env.JUDGE_SAMPLES ?? 1);
  const temperature = Number(process.env.JUDGE_TEMPERATURE ?? 0.4);
  const vote: JudgeVote = process.env.JUDGE_VOTE === 'unanimous' ? 'unanimous' : 'majority';
  return new JudgeAgent(llm, {
    samples: Number.isFinite(samples) ? samples : 1,
    temperature: Number.isFinite(temperature) ? temperature : 0.4,
    vote,
  });
}

export function makeRepair(llm: LlmClient): RepairAgent {
  return process.env.REPAIR === 'revise'
    ? new RevisionRepairAgent(llm)
    : new AbstainRepairAgent();
}

export function configSummary(): string {
  const samples = Number(process.env.JUDGE_SAMPLES ?? 1);
  const vote = process.env.JUDGE_VOTE === 'unanimous' ? 'unanimous' : 'majority';
  const repair = process.env.REPAIR === 'revise' ? 'revise' : 'abstain';
  return `judge: ${samples > 1 ? `self-consistency ×${samples} (${vote})` : 'single'} · repair: ${repair}`;
}
