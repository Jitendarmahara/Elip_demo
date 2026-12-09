// Evidence sources are pluggable. GitHub is the first adapter; writing, portfolio, verified
// employment and certs can be added later without touching the scoring engine.

import type { Evidence } from '../domain/types';

export interface SkillEvidence {
  skill: string;
  // 'skill' = inferred from a dependency manifest (e.g. PostgreSQL from a `pg` dependency).
  category: 'project' | 'language' | 'skill';
  evidence: Evidence[];
}

export interface CollectedEvidence {
  sourceId: string;
  /** whether the candidate PROVED they control this identity */
  ownershipVerified: boolean;
  skills: SkillEvidence[];
  /** Non-fatal problems hit while collecting — surfaced, never silently dropped. */
  warnings: string[];
}

export interface EvidenceSource {
  readonly id: string;
  /** Collect evidence for an identity handle. All fetched content is untrusted data. */
  collect(handle: string): Promise<CollectedEvidence>;
}
