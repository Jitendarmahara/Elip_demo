import { describe, it, expect } from 'vitest';
import { decideAuthorship, isBotLogin, type CommitAuthorSignal } from '../authorship';

const signed = (n: number): CommitAuthorSignal[] =>
  Array.from({ length: n }, () => ({ verified: true, attributed: true, emailOnly: true }));
const attributed = (n: number): CommitAuthorSignal[] =>
  Array.from({ length: n }, () => ({ verified: false, attributed: true, emailOnly: true }));
const emailOnly = (n: number): CommitAuthorSignal[] =>
  Array.from({ length: n }, () => ({ verified: false, attributed: false, emailOnly: true }));

describe('decideAuthorship (anti-gaming)', () => {
  it('returns none for no commits', () => {
    expect(decideAuthorship([])).toBe('none');
  });

  it('a MAJORITY of signed commits => signed', () => {
    expect(decideAuthorship([...signed(8), ...attributed(2)])).toBe('signed');
  });

  it('a single signed commit among many can NOT mint `signed` (the gaming fix)', () => {
    // Old rule: ANY verified commit => signed. New rule: must be a majority.
    expect(decideAuthorship([...signed(1), ...attributed(14)])).toBe('attributed');
  });

  it('exactly half signed still clears the majority threshold', () => {
    expect(decideAuthorship([...signed(5), ...attributed(5)])).toBe('signed');
  });

  it('falls back to attributed when linked but mostly unsigned', () => {
    expect(decideAuthorship(attributed(10))).toBe('attributed');
  });

  it('falls back to email_only when neither signed nor attributed', () => {
    expect(decideAuthorship(emailOnly(3))).toBe('email_only');
  });
});

describe('isBotLogin', () => {
  it.each(['dependabot[bot]', 'github-actions[bot]', 'renovate[bot]', 'dependabot', 'github-actions', 'some-bot'])(
    'treats %s as a bot (not human corroboration)',
    (login) => expect(isBotLogin(login)).toBe(true),
  );

  it.each(['jitendarmahara', 'octocat', 'a-real-person', null, undefined, ''])(
    'treats %s as a real contributor',
    (login) => expect(isBotLogin(login)).toBe(false),
  );
});
