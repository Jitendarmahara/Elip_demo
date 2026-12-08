import { describe, it, expect } from 'vitest';
import { scoreClaim, buildLedger } from '../scoring';
import type { ClaimInput, Evidence } from '../types';

const ev = (e: Partial<Evidence>): Evidence => ({
  kind: 'repo',
  authorship: 'none',
  corroboration: 'self',
  ...e,
});

const claim = (text: string, evidence: Evidence[], extra: Partial<ClaimInput> = {}): ClaimInput => ({
  text,
  skill: 'typescript',
  category: 'language',
  verifiable: true,
  evidence,
  ...extra,
});

describe('scoreClaim', () => {
  it('marks a well-corroborated, signed, non-trivial project as PROVEN', () => {
    const c = claim('Built a real-time service in TypeScript', [
      ev({ kind: 'repo', authorship: 'signed', corroboration: 'self',
           signals: { ageDays: 540, historySpreadDays: 400, hasTests: true, hasCI: true, liveReachable: true } }),
      ev({ kind: 'manifest', authorship: 'signed', corroboration: 'self' }),
      ev({ kind: 'star', authorship: 'none', corroboration: 'third_party', signals: { stars: 24 } }),
      ev({ kind: 'contributor', authorship: 'none', corroboration: 'third_party', signals: { externalContributors: 3 } }),
    ]);
    const s = scoreClaim(c);
    expect(s.existenceStatus).toBe('present');
    expect(s.authorshipScore).toBe(1);
    expect(s.corroborationScore).toBeGreaterThanOrEqual(0.4);
    expect(s.competenceScore).toBeGreaterThanOrEqual(0.6);
    expect(s.displayStatus).toBe('proven');
  });

  it('REFUSES to mark a freshly-gamed, single-author repo as proven (anti-gaming)', () => {
    // The "git init, paste LLM code, push for 30 days" attack.
    const c = claim('10x engineer, expert in everything', [
      ev({ kind: 'repo', authorship: 'email_only', corroboration: 'self',
           signals: { ageDays: 12, historySpreadDays: 12 } }),
      ev({ kind: 'manifest', authorship: 'email_only', corroboration: 'self' }),
    ]);
    const s = scoreClaim(c);
    expect(s.displayStatus).not.toBe('proven');
    expect(s.competenceScore).toBeLessThanOrEqual(0.3);
    expect(s.corroborationScore).toBe(0);
    expect(s.reasons.join(' ')).toMatch(/gamed|corroboration/i);
  });

  it('caps authorship so email-only commits can never reach proven even if corroborated', () => {
    const c = claim('Contributed heavily', [
      ev({ kind: 'repo', authorship: 'email_only', corroboration: 'self',
           signals: { ageDays: 800, historySpreadDays: 600, hasTests: true, hasCI: true, liveReachable: true } }),
      ev({ kind: 'manifest', authorship: 'email_only', corroboration: 'self' }),
      ev({ kind: 'star', authorship: 'none', corroboration: 'third_party', signals: { stars: 50 } }),
      ev({ kind: 'contributor', authorship: 'none', corroboration: 'third_party', signals: { externalContributors: 5 } }),
    ]);
    const s = scoreClaim(c);
    expect(s.authorshipScore).toBe(0.3);
    expect(s.displayStatus).toBe('supported'); // existence present, but authorship too weak for proven
  });

  it('labels a resume-only claim with no evidence as claimed_only', () => {
    const c = claim('Managed a $2M budget', [
      ev({ kind: 'resume_line', authorship: 'none', corroboration: 'self' }),
    ]);
    const s = scoreClaim(c);
    expect(s.existenceStatus).toBe('absent');
    expect(s.displayStatus).toBe('claimed_only');
  });

  it('labels inherently unprovable claims as unverifiable, honestly', () => {
    const c = claim('Led a team of 8 engineers', [], { verifiable: false, category: 'leadership' });
    const s = scoreClaim(c);
    expect(s.displayStatus).toBe('unverifiable');
    expect(s.reasons[0]).toMatch(/self-reported/i);
  });

  it('BUG-FIX: a single self-star is not enough corroboration to reach proven', () => {
    // You can star your own repo — so 1 star must not game the verdict.
    const c = claim('Solo repo with one (self) star', [
      ev({ kind: 'repo', authorship: 'signed', corroboration: 'self',
           signals: { ageDays: 800, historySpreadDays: 600, hasTests: true, hasCI: true, liveReachable: true, stars: 1 } }),
      ev({ kind: 'manifest', authorship: 'signed', corroboration: 'self' }),
    ]);
    const s = scoreClaim(c);
    expect(s.corroborationScore).toBeLessThan(0.4);
    expect(s.displayStatus).toBe('supported');
  });

  it('BUG-FIX: genuine popularity (10+ stars) can corroborate toward proven', () => {
    const c = claim('Popular open-source project', [
      ev({ kind: 'repo', authorship: 'signed', corroboration: 'third_party',
           signals: { ageDays: 800, historySpreadDays: 600, hasTests: true, hasCI: true, liveReachable: true, stars: 40 } }),
      ev({ kind: 'manifest', authorship: 'signed', corroboration: 'self' }),
    ]);
    const s = scoreClaim(c);
    expect(s.corroborationScore).toBeGreaterThanOrEqual(0.4);
    expect(s.displayStatus).toBe('proven');
  });

  it('BUG-FIX: a repo created TODAY (ageDays 0) is still caught by the anti-gaming cap', () => {
    const c = claim('Brand-new lone repo', [
      ev({ kind: 'repo', authorship: 'signed', corroboration: 'self',
           signals: { ageDays: 0, historySpreadDays: 0, hasTests: true, hasCI: true, liveReachable: true } }),
      ev({ kind: 'manifest', authorship: 'signed', corroboration: 'self' }),
    ]);
    const s = scoreClaim(c);
    expect(s.competenceScore).toBeLessThanOrEqual(0.3);
    expect(s.displayStatus).not.toBe('proven');
    expect(s.reasons.join(' ')).toMatch(/0d|gamed/i);
  });

  it('elevates authorship but holds at supported without third-party corroboration', () => {
    const c = claim('Solo project, signed commits, no stars', [
      ev({ kind: 'repo', authorship: 'signed', corroboration: 'self',
           signals: { ageDays: 400, historySpreadDays: 300, hasTests: true, liveReachable: true } }),
      ev({ kind: 'manifest', authorship: 'signed', corroboration: 'self' }),
    ]);
    const s = scoreClaim(c);
    expect(s.authorshipScore).toBe(1);
    expect(s.corroborationScore).toBe(0);
    expect(s.displayStatus).toBe('supported');
  });
});

describe('anti-gaming: fresh self-only competence cap', () => {
  const freshRepo = (stars: number, extContributors = 0): Evidence[] => [
    ev({ kind: 'repo', authorship: 'signed', corroboration: extContributors > 0 ? 'third_party' : 'self',
      signals: { ageDays: 5, historySpreadDays: 5, hasTests: true, hasCI: true, liveReachable: true, stars, externalContributors: extContributors } }),
    ev({ kind: 'manifest', authorship: 'signed' }),
  ];

  it('caps a fresh lone repo with NO stars', () => {
    const s = scoreClaim(claim('x', freshRepo(0)));
    expect(s.competenceScore).toBe(0.3);
    expect(s.reasons.some((r) => /capped/.test(r))).toBe(true);
  });

  it('a single SELF-star does NOT lift the cap (the bypass fix)', () => {
    const s = scoreClaim(claim('x', freshRepo(1)));
    expect(s.competenceScore).toBe(0.3);
    expect(s.reasons.some((r) => /capped/.test(r))).toBe(true);
  });

  it('does NOT cap when there is real external corroboration (3+ stars)', () => {
    const s = scoreClaim(claim('x', freshRepo(3)));
    expect(s.competenceScore).toBeGreaterThan(0.3);
  });

  it('does NOT cap when there are external contributors', () => {
    const s = scoreClaim(claim('x', freshRepo(0, 2)));
    expect(s.competenceScore).toBeGreaterThan(0.3);
  });
});

describe('buildLedger', () => {
  it('scores a batch of claims', () => {
    const ledger = buildLedger([
      claim('a', [ev({ kind: 'resume_line' })]),
      claim('b', [], { verifiable: false }),
    ]);
    expect(ledger).toHaveLength(2);
    expect(ledger[0]!.displayStatus).toBe('claimed_only');
    expect(ledger[1]!.displayStatus).toBe('unverifiable');
  });
});
