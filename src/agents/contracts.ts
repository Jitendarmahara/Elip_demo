// LOCKED CONTRACTS. These interfaces are the law each worktree agent codes against.
// Change them here (deliberately) — never fork a divergent shape inside an agent.

import type { Agent } from './Agent';
import type { ScoredClaim } from '../domain/types';
import type { DraftAnswer, SentenceCheck } from '../grounding/gate';

// ── Relevance agent ────────────────────────────────────────────────────────────
// Job: read a job description, extract its requirements, rank the candidate's ledger
// claims against them. (R2)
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

// ── Drafter agent ──────────────────────────────────────────────────────────────
// Job: answer ONE application question, grounded ONLY in the ledger, emitting sentences
// each tagged with the claim skills it relies on. It must prefer to say less than to
// invent. Output is a DraftAnswer (the gate's input type).
export interface DraftRequest {
  question: string;
  ledger: ScoredClaim[];
}
export type DrafterAgent = Agent<DraftRequest, DraftAnswer>;

// ── Entailment judge agent ───────────────────────────────────────────────────────
// Job: for ONE sentence + the evidence excerpts it cites, decide whether the evidence
// genuinely SUPPORTS the sentence (tier 3 — catches semantic/entity fabrication the
// deterministic gate defers, e.g. a bare "Kafka").
export interface JudgeRequest {
  sentence: string;
  evidence: string[];
}
export interface JudgeVerdict {
  supported: boolean;
  reason: string;
}
export type JudgeAgent = Agent<JudgeRequest, JudgeVerdict>;

// ── Repair / abstain agent ───────────────────────────────────────────────────────
// Job: when the gate blocks or the judge rejects, either revise using only grounded
// material, or abstain and produce ONE targeted question for the candidate that would
// create the missing evidence. Never invents. (R6)
export interface RepairRequest {
  question: string;
  blocked: SentenceCheck[];
  ledger: ScoredClaim[];
}
export type RepairOutcome =
  | { action: 'revised'; answer: DraftAnswer }
  | { action: 'abstain'; ask: string };
export type RepairAgent = Agent<RepairRequest, RepairOutcome>;
