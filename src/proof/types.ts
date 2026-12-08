// Input to the employer-facing proof page. Everything here is produced from LIVE data
// (the real ledger + the real pipeline run); the renderer invents nothing. The whole
// point of this page is that an employer can RE-CHECK every claim themselves, so every
// evidence row must carry the real GitHub deep link it came from.

import type { ScoredClaim } from '../domain/types';
import type { AnswerOutcome } from '../orchestrator/Orchestrator';
import type { FitCoverage } from '../fit/coverage';

/**
 * The measured trust numbers, passed in from the deterministic eval harness
 * (runGateEval / runGamingEval). Optional: the page renders without them, but when
 * present they are what tells the employer *why* this page can be trusted.
 */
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
  /** ISO timestamp of when this page was generated from live data. */
  generatedAt: string;
  /** The candidate's full scored ledger (real GitHub evidence). */
  ledger: ScoredClaim[];
  /** The answered / abstained application questions from a live pipeline run. */
  answers: AnswerOutcome[];
  /** Optional measured trust numbers for the methodology banner. */
  trust?: TrustSummary;
  /** The specific role this application targets. */
  role?: {
    title: string;
    sourceUrl: string;
  };
  /** Role fit map from the Relevance agent: requirement -> verified support + gaps. */
  fit?: FitCoverage;
}
