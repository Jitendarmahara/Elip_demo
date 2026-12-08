// Core domain types for the evidence ledger.
//
// Design rule (from the plan, R1 + P1-3): we never conflate "this exists" with
// "this person is skilled at it". Every claim carries an EXISTENCE verdict and a
// separate, confidence-scored COMPETENCE + AUTHORSHIP signal. A claim can only be
// shown as `proven` when existence is present AND authorship is strong AND there is
// independent third-party corroboration — which is what stops a freshly-gamed repo
// from ever reaching `proven`.

export type EvidenceKind =
  | 'repo'
  | 'language'
  | 'manifest'
  | 'commit'
  | 'external_pr'   // PR merged into a repo the candidate does NOT own (strong, hard to fake)
  | 'star'
  | 'contributor'   // other real people contributed
  | 'deploy'        // a live, reachable deployment
  | 'resume_line';  // self-asserted, from the resume

/**
 * How strongly we can tie the work to THIS candidate.
 * - signed:     GPG/SSH-verified commit (GitHub `verification.verified`) — cryptographic.
 * - attributed: linked to the authenticated account's contribution graph.
 * - email_only: commit author email matches a string — FORGEABLE, weak.
 * - none:       no authorship signal.
 */
export type AuthorshipStrength = 'signed' | 'attributed' | 'email_only' | 'none';

export type Corroboration = 'self' | 'third_party';

export interface EvidenceSignals {
  stars?: number;
  externalContributors?: number;
  ageDays?: number;            // age of the repo/account in days
  historySpreadDays?: number;  // span between first and last commit
  hasTests?: boolean;
  hasCI?: boolean;
  liveReachable?: boolean;
}

export interface Evidence {
  kind: EvidenceKind;
  sourceUrl?: string;   // the deep link an employer re-checks THEMSELVES (R3)
  excerpt?: string;     // the exact snippet that backs the claim
  authorship: AuthorshipStrength;
  corroboration: Corroboration;
  signals?: EvidenceSignals;
}

export type ExistenceStatus = 'present' | 'absent';
export type DisplayStatus = 'proven' | 'supported' | 'claimed_only' | 'unverifiable';

export interface ClaimInput {
  text: string;
  skill: string;
  category: string;
  /** false => inherently not provable by code evidence (e.g. "led a team") */
  verifiable: boolean;
  evidence: Evidence[];
}

export interface ScoredClaim extends ClaimInput {
  existenceStatus: ExistenceStatus;
  authorshipScore: number;    // 0..1
  competenceScore: number;    // 0..1
  corroborationScore: number; // 0..1
  displayStatus: DisplayStatus;
  reasons: string[];          // human-readable "why" — powers the honesty section of the proof page
}
