// Evidence sources are pluggable (plan R7). GitHub is the first adapter; writing,
// portfolio, verified-employment and certs can be added later without touching the
// scoring engine. v1 scope is stated honestly: technical candidates.

import type { Evidence } from '../domain/types';

export interface SkillEvidence {
  skill: string;
  category: 'project' | 'language';
  evidence: Evidence[];
}

export interface CollectedEvidence {
  sourceId: string;
  /** whether the candidate PROVED they control this identity (OAuth) — R1 */
  ownershipVerified: boolean;
  skills: SkillEvidence[];
}

export interface EvidenceSource {
  readonly id: string;
  /**
   * Collect evidence for an identity handle (e.g. a GitHub login).
   * Implementations must treat all fetched content as untrusted data (R8).
   */
  collect(handle: string): Promise<CollectedEvidence>;
}
