// Shared agent contracts. Each agent codes against the interface here, never a forked shape.

import type { Agent } from './Agent';
import type { ScoredClaim } from '../domain/types';
import type { DraftAnswer, SentenceCheck } from '../grounding/gate';

// Relevance agent: read a job description, extract requirements, rank ledger claims.
export interface JobRequirement {
  id: string;
  text: string;
}
export interface RelevanceRequest {
  jobDescription: string;
  ledger: ScoredClaim[];
}
export interface RelevanceResult {
  requirements: JobRequirement[];
  /** claim.skill -> requirement ids it supports, best first */
  rankedClaims: Array<{ skill: string; requirementIds: string[] }>;
}
export type RelevanceAgent = Agent<RelevanceRequest, RelevanceResult>;

// Drafter agent: answer ONE question grounded only in the ledger; output is the gate's input.
export interface DraftRequest {
  question: string;
  ledger: ScoredClaim[];
}
export type DrafterAgent = Agent<DraftRequest, DraftAnswer>;

// Entailment judge: for ONE sentence + its cited evidence, decide whether the evidence
// genuinely supports it (tier 3 — catches semantic fabrication the gate defers).
export interface JudgeRequest {
  sentence: string;
  evidence: string[];
}
export interface JudgeVerdict {
  supported: boolean;
  reason: string;
}
export type JudgeAgent = Agent<JudgeRequest, JudgeVerdict>;

// Repair / abstain agent: on a blocked/rejected answer, either revise using only grounded
// material, or abstain and ask the candidate one targeted question. Never invents.
export interface RepairRequest {
  question: string;
  /** The full draft that failed the gate/judge (so a reviser can keep grounded parts). */
  draft: DraftAnswer;
  /** The sentences the gate blocked outright (carry the ungrounded specifics to drop). */
  blocked: SentenceCheck[];
  ledger: ScoredClaim[];
}
export type RepairOutcome =
  | { action: 'revised'; answer: DraftAnswer }
  | { action: 'abstain'; ask: string };
export type RepairAgent = Agent<RepairRequest, RepairOutcome>;
