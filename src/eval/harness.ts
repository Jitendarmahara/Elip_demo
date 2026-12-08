// Runs the eval fixtures and produces metrics. Deterministic evals (gate, gaming) need
// no network. The judge eval drives a real JudgeAgent.

import { checkAnswer } from '../grounding/gate';
import { buildLedger } from '../domain/scoring';
import { gateCases, gamingCases, judgeCases, evalLedger } from './fixtures';
import {
  gateMetrics,
  gamingMetrics,
  judgeMetrics,
  type GateEvalResult,
  type GamingEvalResult,
  type JudgeEvalResult,
  type GateMetrics,
  type GamingMetrics,
  type JudgeMetrics,
} from './metrics';
import type { JudgeAgent } from '../agents/contracts';

export function runGateEval(): { results: GateEvalResult[]; metrics: GateMetrics } {
  const results: GateEvalResult[] = gateCases.map((c) => ({
    name: c.name,
    expectBlock: c.expectBlock,
    blocked: checkAnswer(c.answer, evalLedger).verdict === 'block',
  }));
  return { results, metrics: gateMetrics(results) };
}

export function runGamingEval(): { results: GamingEvalResult[]; metrics: GamingMetrics } {
  const results: GamingEvalResult[] = gamingCases.map((c) => {
    const [scored] = buildLedger([c.claim]);
    return {
      name: c.name,
      expectProven: c.expectProven,
      proven: scored!.displayStatus === 'proven',
      status: scored!.displayStatus,
    };
  });
  return { results, metrics: gamingMetrics(results) };
}

export async function runJudgeEval(
  judge: JudgeAgent,
): Promise<{ results: JudgeEvalResult[]; metrics: JudgeMetrics }> {
  const results: JudgeEvalResult[] = [];
  for (const c of judgeCases) {
    const verdict = await judge.run({ sentence: c.sentence, evidence: c.evidence });
    const predicted = verdict.supported ? 'supported' : 'unsupported';
    results.push({ name: c.name, label: c.label, predicted, correct: predicted === c.label });
  }
  return { results, metrics: judgeMetrics(results) };
}
