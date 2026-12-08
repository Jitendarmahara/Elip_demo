// Core domain types for the evidence ledger. Existence, competence and authorship are
// tracked separately; a claim only reaches `proven` when all three thresholds are cleared.

export type EvidenceKind =
  | 'repo'
  | 'language'
  | 'manifest'
  | 'commit'
  | 'external_pr'
  | 'star'
  | 'contributor'
  | 'deploy'
  | 'resume_line';

// signed > attributed > email_only (forgeable) > none.
export type AuthorshipStrength = 'signed' | 'attributed' | 'email_only' | 'none';

export type Corroboration = 'self' | 'third_party';

export interface EvidenceSignals {
  stars?: number;
  externalContributors?: number;
  ageDays?: number;
  historySpreadDays?: number;
  hasTests?: boolean;
  hasCI?: boolean;
  liveReachable?: boolean;
}

export interface Evidence {
  kind: EvidenceKind;
  sourceUrl?: string; // the deep link an employer can re-check themselves
  excerpt?: string;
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
  authorshipScore: number;
  competenceScore: number;
  corroborationScore: number;
  displayStatus: DisplayStatus;
  reasons: string[];
}
