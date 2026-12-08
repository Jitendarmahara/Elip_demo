// Pure, deterministic scoring for the evidence ledger — no network, no LLM, no randomness.
// The LLM only drafts prose later; it never decides what counts as `proven`.

import type {
  ClaimInput,
  ScoredClaim,
  DisplayStatus,
  ExistenceStatus,
  AuthorshipStrength,
} from './types';

const AUTHORSHIP_WEIGHT: Record<AuthorshipStrength, number> = {
  signed: 1,
  attributed: 0.7,
  email_only: 0.3,
  none: 0,
};

const EXISTENCE_KINDS = new Set(['repo', 'language', 'manifest', 'commit', 'deploy']);

// A claim must clear all three to be shown as `proven`.
export const PROVEN_THRESHOLDS = {
  competence: 0.6,
  authorship: 0.7,
  corroboration: 0.4,
} as const;

const FRESH_SELF_ONLY_CAP_DAYS = 45;
const GAMED_COMPETENCE_CAP = 0.3;

const maxSignal = (nums: Array<number | undefined>): number =>
  nums.reduce<number>((m, n) => Math.max(m, n ?? 0), 0);

export function scoreClaim(claim: ClaimInput): ScoredClaim {
  const reasons: string[] = [];

  if (!claim.verifiable) {
    return {
      ...claim,
      existenceStatus: 'absent',
      authorshipScore: 0,
      competenceScore: 0,
      corroborationScore: 0,
      displayStatus: 'unverifiable',
      reasons: ['Not the kind of claim code evidence can prove; shown as self-reported.'],
    };
  }

  const ev = claim.evidence;

  const existenceStatus: ExistenceStatus = ev.some((e) => EXISTENCE_KINDS.has(e.kind))
    ? 'present'
    : 'absent';

  const authorshipScore = ev.reduce((m, e) => Math.max(m, AUTHORSHIP_WEIGHT[e.authorship]), 0);

  // Corroboration must come from other people. A lone (self-)star is near-worthless;
  // external contributors are the strong, hard-to-fake signal.
  const stars = maxSignal(ev.map((e) => e.signals?.stars));
  const extContributors = maxSignal(ev.map((e) => e.signals?.externalContributors));
  let corroborationScore = 0;
  if (extContributors >= 1) corroborationScore += 0.5;
  if (stars >= 10) corroborationScore += 0.4;
  else if (stars >= 3) corroborationScore += 0.3;
  else if (stars >= 1) corroborationScore += 0.1;
  corroborationScore = Math.min(1, corroborationScore);

  let competenceScore = 0;
  if (existenceStatus === 'present') competenceScore += 0.3;
  if (ev.some((e) => e.kind === 'manifest')) competenceScore += 0.2;
  if (ev.some((e) => e.signals?.hasTests)) competenceScore += 0.15;
  if (ev.some((e) => e.signals?.hasCI)) competenceScore += 0.1;
  if (ev.some((e) => e.signals?.liveReachable)) competenceScore += 0.25;
  if (maxSignal(ev.map((e) => e.signals?.historySpreadDays)) >= 60) competenceScore += 0.1;
  competenceScore = Math.min(1, competenceScore);

  // Anti-gaming: a recently-created, single-author project with no EXTERNAL corroboration
  // has its competence capped, so `git init` + paste + push can't look like deep work.
  // (A single self-star must not disable this — hence external contributors or >=3 stars.)
  const ages = ev.map((e) => e.signals?.ageDays).filter((a): a is number => typeof a === 'number');
  const ageKnown = ages.length > 0;
  const maxAgeDays = ageKnown ? Math.max(...ages) : Infinity;
  const hasExternalCorroboration = extContributors >= 1 || stars >= 3;
  if (!hasExternalCorroboration && ageKnown && maxAgeDays < FRESH_SELF_ONLY_CAP_DAYS) {
    if (competenceScore > GAMED_COMPETENCE_CAP) {
      competenceScore = GAMED_COMPETENCE_CAP;
      reasons.push(
        `Recently-created (${maxAgeDays}d), single-author work with no third-party ` +
          `corroboration — competence capped to guard against gamed repos.`,
      );
    }
  }

  let displayStatus: DisplayStatus;
  if (existenceStatus === 'absent') {
    displayStatus = 'claimed_only';
    reasons.push('No verifiable evidence found; relying on the self-reported resume claim.');
  } else if (
    competenceScore >= PROVEN_THRESHOLDS.competence &&
    authorshipScore >= PROVEN_THRESHOLDS.authorship &&
    corroborationScore >= PROVEN_THRESHOLDS.corroboration
  ) {
    displayStatus = 'proven';
    reasons.push('Strong existence, verified authorship, and independent corroboration.');
  } else {
    displayStatus = 'supported';
    if (authorshipScore < PROVEN_THRESHOLDS.authorship) {
      reasons.push('Authorship not cryptographically verified (attribution/email only).');
    }
    if (corroborationScore < PROVEN_THRESHOLDS.corroboration) {
      reasons.push('No independent third-party corroboration — not elevated to proven.');
    }
  }

  return {
    ...claim,
    existenceStatus,
    authorshipScore,
    competenceScore,
    corroborationScore,
    displayStatus,
    reasons,
  };
}

export function buildLedger(claims: ClaimInput[]): ScoredClaim[] {
  return claims.map(scoreClaim);
}
