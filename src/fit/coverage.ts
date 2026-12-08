// Turns the Relevance agent's output into a role FIT MAP: for each requirement of the role,
// which of the candidate's verified claims support it — and, just as important, which
// requirements have NO support (the honest gaps). Pure and deterministic: it only resolves
// and orders what the Relevance agent returned; it never invents a match.

import type { RelevanceResult } from '../agents/contracts';
import type { ScoredClaim, DisplayStatus } from '../domain/types';

export interface RequirementCoverage {
  id: string;
  text: string;
  /** Supporting claims, strongest verdict first. Empty => this requirement is a gap. */
  supportingClaims: ScoredClaim[];
}

export interface FitCoverage {
  requirements: RequirementCoverage[];
  gaps: RequirementCoverage[];
  coveredCount: number;
  totalCount: number;
}

// Proven evidence should lead; unverifiable self-claims come last.
const STATUS_RANK: Record<DisplayStatus, number> = {
  proven: 0,
  supported: 1,
  claimed_only: 2,
  unverifiable: 3,
};

export function buildCoverage(result: RelevanceResult, ledger: ScoredClaim[]): FitCoverage {
  const bySkill = new Map(ledger.map((c) => [c.skill.toLowerCase(), c]));

  const claimsByReq = new Map<string, ScoredClaim[]>();
  for (const req of result.requirements) claimsByReq.set(req.id, []);

  for (const rc of result.rankedClaims) {
    const claim = bySkill.get(rc.skill.toLowerCase());
    if (!claim) continue; // skill not in the real ledger — ignore
    for (const id of rc.requirementIds) {
      const arr = claimsByReq.get(id);
      if (arr && !arr.includes(claim)) arr.push(claim); // unknown req ids ignored
    }
  }

  const requirements: RequirementCoverage[] = result.requirements.map((req) => ({
    id: req.id,
    text: req.text,
    supportingClaims: (claimsByReq.get(req.id) ?? [])
      .slice()
      .sort((a, b) => STATUS_RANK[a.displayStatus] - STATUS_RANK[b.displayStatus]),
  }));

  const gaps = requirements.filter((r) => r.supportingClaims.length === 0);

  return {
    requirements,
    gaps,
    coveredCount: requirements.length - gaps.length,
    totalCount: requirements.length,
  };
}

/**
 * A relevance weight per claim skill = how many of the role's requirements it supports.
 * Used to order the ledger so the drafter leads with role-relevant evidence. Pure emphasis:
 * it reorders, it never changes what the drafter is allowed to cite.
 */
export function relevanceWeights(result: RelevanceResult): Map<string, number> {
  const w = new Map<string, number>();
  for (const rc of result.rankedClaims) {
    w.set(rc.skill.toLowerCase(), (w.get(rc.skill.toLowerCase()) ?? 0) + rc.requirementIds.length);
  }
  return w;
}

/** Stable sort of the ledger, most role-relevant claims first. Does not mutate the input. */
export function orderByRelevance(ledger: ScoredClaim[], result: RelevanceResult): ScoredClaim[] {
  const w = relevanceWeights(result);
  return ledger
    .map((c, i) => ({ c, i, score: w.get(c.skill.toLowerCase()) ?? 0 }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.c);
}
