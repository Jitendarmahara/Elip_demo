import { describe, it, expect } from 'vitest';
import { claimsFromCollected, capAuthorship, dedupeSkills } from '../claims';
import type { ClaimInput } from '../../domain/types';
import { buildLedger } from '../../domain/scoring';
import type { CollectedEvidence } from '../../sources/EvidenceSource';
import type { Evidence } from '../../domain/types';

// A genuinely-corroborated, signed project — the ONLY shape that normally reaches `proven`.
const provableEvidence: Evidence[] = [
  {
    kind: 'repo',
    sourceUrl: 'https://github.com/someone/proj',
    excerpt: 'A real project',
    authorship: 'signed',
    corroboration: 'third_party',
    signals: { ageDays: 800, historySpreadDays: 600, hasTests: true, hasCI: true, liveReachable: true, stars: 20, externalContributors: 3 },
  },
  { kind: 'manifest', authorship: 'signed', corroboration: 'self' },
];

const collected = (ownershipVerified: boolean): CollectedEvidence => ({
  sourceId: 'github',
  ownershipVerified,
  warnings: [],
  skills: [{ skill: 'proj', category: 'project', evidence: provableEvidence }],
});

describe('capAuthorship (ownership gate)', () => {
  it('leaves authorship untouched when ownership is proven', () => {
    expect(capAuthorship('signed', true)).toBe('signed');
    expect(capAuthorship('attributed', true)).toBe('attributed');
  });

  it('caps strong authorship at forgeable email_only when ownership is NOT proven', () => {
    expect(capAuthorship('signed', false)).toBe('email_only');
    expect(capAuthorship('attributed', false)).toBe('email_only');
    expect(capAuthorship('email_only', false)).toBe('email_only');
    expect(capAuthorship('none', false)).toBe('none');
  });
});

describe('dedupeSkills (no case-insensitive skill-key collisions)', () => {
  const ci = (skill: string, category: string): ClaimInput => ({
    text: 't', skill, category, verifiable: true, evidence: [],
  });

  it('keeps the first occurrence clean and disambiguates later collisions', () => {
    const out = dedupeSkills([ci('Python', 'project'), ci('Python', 'language')]);
    expect(out.map((c) => c.skill)).toEqual(['Python', 'Python (language)']);
    // all keys are now unique case-insensitively
    const keys = out.map((c) => c.skill.toLowerCase());
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('handles triple collisions', () => {
    const out = dedupeSkills([ci('go', 'project'), ci('Go', 'language'), ci('GO', 'language')]);
    const keys = out.map((c) => c.skill.toLowerCase());
    expect(new Set(keys).size).toBe(3);
  });

  it('claimsFromCollected yields a conflict-free claim index (gate can’t shadow)', () => {
    const claims = claimsFromCollected({
      sourceId: 'github', ownershipVerified: true, warnings: [],
      skills: [
        { skill: 'Python', category: 'project', evidence: [{ kind: 'repo', authorship: 'signed', corroboration: 'self' }] },
        { skill: 'Python', category: 'language', evidence: [{ kind: 'repo', authorship: 'signed', corroboration: 'self' }] },
      ],
    });
    const keys = claims.map((c) => c.skill.toLowerCase());
    expect(new Set(keys).size).toBe(2); // both survive, both distinct
  });
});

describe('claimsFromCollected + ownership gate (end to end through scoring)', () => {
  it('a corroborated signed project reaches `proven` WHEN ownership is proven', () => {
    const [scored] = buildLedger(claimsFromCollected(collected(true)));
    expect(scored!.displayStatus).toBe('proven');
    expect(scored!.authorshipScore).toBe(1);
  });

  it('the SAME project can NOT reach `proven` when ownership is NOT proven', () => {
    // Anti-impersonation: building a ledger for a login you can't prove you control must
    // never mint a "proven" verdict off someone else's public work.
    const [scored] = buildLedger(claimsFromCollected(collected(false)));
    expect(scored!.displayStatus).not.toBe('proven');
    expect(scored!.authorshipScore).toBeLessThan(0.7); // below the proven threshold
  });
});
