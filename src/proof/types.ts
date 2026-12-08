// Input to the employer-facing proof page, produced from live data (the real ledger + the
// real pipeline run). The renderer invents nothing: every evidence row carries the real
// GitHub deep link so an employer can re-check it.

import type { ScoredClaim } from '../domain/types';
import type { AnswerOutcome } from '../orchestrator/Orchestrator';
import type { FitCoverage } from '../fit/coverage';

// Measured trust numbers from the deterministic eval harness. Optional: the page renders
// without them, but they are what tell the employer why it can be trusted.
export interface TrustSummary {
  gateCases: number;
  fabricationPassRate: number; // 0..1, target 0
  falseBlockRate: number;      // 0..1, target 0
  gamedProvenLeaks: number;    // count, target 0
}

export interface ProofInput {
  candidate: {
    login: string;
    profileUrl: string;
  };
  generatedAt: string;
  /**
   * Whether the candidate proved they control this GitHub identity. Required, not optional:
   * a missing value must not fail-open to the reassuring "verified" state.
   */
  ownershipVerified: boolean;
  /** Non-fatal collection problems to surface honestly. */
  warnings?: string[];
  ledger: ScoredClaim[];
  answers: AnswerOutcome[];
  trust?: TrustSummary;
  role?: {
    title: string;
    sourceUrl: string;
  };
  fit?: FitCoverage;
}
