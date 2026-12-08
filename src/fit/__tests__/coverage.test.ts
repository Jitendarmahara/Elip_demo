import { describe, it, expect } from 'vitest';
import { buildCoverage, relevanceWeights, orderByRelevance } from '../coverage';
import { scoreClaim } from '../../domain/scoring';
import type { ScoredClaim } from '../../domain/types';
import type { RelevanceResult } from '../../agents/contracts';

function claim(skill: string, proven: boolean): ScoredClaim {
  return scoreClaim({
    text: `${skill} work`,
    skill,
    category: 'project',
    verifiable: true,
    evidence: proven
      ? [{ kind: 'repo', authorship: 'signed', corroboration: 'third_party', signals: { ageDays: 800, historySpreadDays: 600, hasTests: true, hasCI: true, liveReachable: true, stars: 20, externalContributors: 3 } }]
      : [{ kind: 'repo', authorship: 'signed', corroboration: 'self', signals: { ageDays: 800 } }],
  });
}

const ledger: ScoredClaim[] = [claim('llm-agents', false), claim('semantic-search', true), claim('rust', false)];

const result: RelevanceResult = {
  requirements: [
    { id: 'r1', text: 'Build LLM agents with tool use' },
    { id: 'r2', text: 'Semantic search over job postings' },
    { id: 'r3', text: 'Docker / cloud deploys' },
  ],
  rankedClaims: [
    { skill: 'llm-agents', requirementIds: ['r1'] },
    { skill: 'semantic-search', requirementIds: ['r1', 'r2'] },
    { skill: 'rust', requirementIds: [] },
    { skill: 'ghost-skill', requirementIds: ['r1'] }, // not in ledger — must be ignored
  ],
};

describe('fit coverage', () => {
  it('maps each requirement to its supporting claims', () => {
    const cov = buildCoverage(result, ledger);
    const r1 = cov.requirements.find((r) => r.id === 'r1')!;
    expect(r1.supportingClaims.map((c) => c.skill).sort()).toEqual(['llm-agents', 'semantic-search']);
    const r2 = cov.requirements.find((r) => r.id === 'r2')!;
    expect(r2.supportingClaims.map((c) => c.skill)).toEqual(['semantic-search']);
  });

  it('reports requirements with no evidence as honest gaps', () => {
    const cov = buildCoverage(result, ledger);
    expect(cov.gaps.map((g) => g.id)).toEqual(['r3']);
    expect(cov.coveredCount).toBe(2);
    expect(cov.totalCount).toBe(3);
  });

  it('ignores ranked claims whose skill is not in the real ledger', () => {
    const cov = buildCoverage(result, ledger);
    const all = cov.requirements.flatMap((r) => r.supportingClaims.map((c) => c.skill));
    expect(all).not.toContain('ghost-skill');
  });

  it('orders supporting claims with proven verdicts first', () => {
    const cov = buildCoverage(result, ledger);
    const r1 = cov.requirements.find((r) => r.id === 'r1')!;
    // semantic-search is proven, llm-agents is not -> proven leads
    expect(r1.supportingClaims[0]!.skill).toBe('semantic-search');
    expect(r1.supportingClaims[0]!.displayStatus).toBe('proven');
  });

  it('weights a claim by how many requirements it supports', () => {
    const w = relevanceWeights(result);
    expect(w.get('semantic-search')).toBe(2);
    expect(w.get('llm-agents')).toBe(1);
    expect(w.get('rust')).toBe(0);
  });

  it('orders the ledger by relevance without mutating the input', () => {
    const before = ledger.map((c) => c.skill);
    const ordered = orderByRelevance(ledger, result);
    expect(ordered.map((c) => c.skill)).toEqual(['semantic-search', 'llm-agents', 'rust']);
    expect(ledger.map((c) => c.skill)).toEqual(before); // unchanged
  });
});
