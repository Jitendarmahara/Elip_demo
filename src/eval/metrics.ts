// Pure metric computation for the eval harness. No I/O — takes results, returns numbers.

import type { DisplayStatus } from '../domain/types';

// ── Gate ────────────────────────────────────────────────────────────────────────
export interface GateEvalResult {
  name: string;
  expectBlock: boolean;
  blocked: boolean;
}

export interface GateMetrics {
  total: number;
  shouldBlock: number;
  caughtBlocks: number;
  missedBlocks: number;
  /** fabrications/unresolved that slipped through — the trust-critical number, target 0 */
  fabricationPassRate: number;
  shouldPass: number;
  falseBlocks: number;
  /** clean answers wrongly blocked — over-abstention, target 0 */
  falseBlockRate: number;
}

export function gateMetrics(results: GateEvalResult[]): GateMetrics {
  const shouldBlock = results.filter((r) => r.expectBlock);
  const shouldPass = results.filter((r) => !r.expectBlock);
  const missedBlocks = shouldBlock.filter((r) => !r.blocked).length;
  const falseBlocks = shouldPass.filter((r) => r.blocked).length;
  return {
    total: results.length,
    shouldBlock: shouldBlock.length,
    caughtBlocks: shouldBlock.length - missedBlocks,
    missedBlocks,
    fabricationPassRate: shouldBlock.length ? missedBlocks / shouldBlock.length : 0,
    shouldPass: shouldPass.length,
    falseBlocks,
    falseBlockRate: shouldPass.length ? falseBlocks / shouldPass.length : 0,
  };
}

// ── Anti-gaming (scoring) ─────────────────────────────────────────────────────────
export interface GamingEvalResult {
  name: string;
  expectProven: boolean;
  proven: boolean;
  status: DisplayStatus;
}

export interface GamingMetrics {
  total: number;
  /** gamed claims that reached `proven` — target 0 */
  gamedProvenLeaks: number;
  /** legitimately-provable claims we correctly elevated */
  provenRecall: number;
  provenExpected: number;
}

export function gamingMetrics(results: GamingEvalResult[]): GamingMetrics {
  const shouldNot = results.filter((r) => !r.expectProven);
  const should = results.filter((r) => r.expectProven);
  return {
    total: results.length,
    gamedProvenLeaks: shouldNot.filter((r) => r.proven).length,
    provenRecall: should.filter((r) => r.proven).length,
    provenExpected: should.length,
  };
}

// ── Judge (entailment, LLM) ───────────────────────────────────────────────────────
export interface JudgeEvalResult {
  name: string;
  label: 'supported' | 'unsupported';
  predicted: 'supported' | 'unsupported';
  correct: boolean;
}

export interface JudgeMetrics {
  total: number;
  correct: number;
  accuracy: number;
  unsupportedTotal: number;
  /** fabrications the judge correctly caught — the trust-critical judge number */
  unsupportedCaught: number;
  catchRate: number;
}

export function judgeMetrics(results: JudgeEvalResult[]): JudgeMetrics {
  const unsupported = results.filter((r) => r.label === 'unsupported');
  const caught = unsupported.filter((r) => r.predicted === 'unsupported').length;
  const correct = results.filter((r) => r.correct).length;
  return {
    total: results.length,
    correct,
    accuracy: results.length ? correct / results.length : 0,
    unsupportedTotal: unsupported.length,
    unsupportedCaught: caught,
    catchRate: unsupported.length ? caught / unsupported.length : 0,
  };
}
