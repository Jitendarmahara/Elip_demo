// Pure authorship + bot heuristics, extracted so they can be unit tested without the
// network. These are anti-gaming decisions, so they must be deterministic and provable.

import type { AuthorshipStrength } from '../domain/types';

export interface CommitAuthorSignal {
  verified: boolean;
  attributed: boolean;
  emailOnly: boolean;
}

export const SIGNED_MAJORITY = 0.5;

/**
 * Decide a repo's authorship strength from its recent commits. A repo is credited as
 * `signed` only when a MAJORITY of inspected commits are verified, so signing one trivial
 * commit among many can't mint a `signed` verdict; a minority falls back to `attributed`.
 */
export function decideAuthorship(samples: CommitAuthorSignal[]): AuthorshipStrength {
  if (samples.length === 0) return 'none';
  const signed = samples.filter((s) => s.verified).length;
  const attributed = samples.filter((s) => s.attributed).length;
  const email = samples.filter((s) => s.emailOnly).length;

  if (signed / samples.length >= SIGNED_MAJORITY) return 'signed';
  if (attributed > 0 || signed > 0) return 'attributed';
  if (email > 0) return 'email_only';
  return 'none';
}

// Bots (dependabot, github-actions, renovate, …) are not independent human corroboration and
// must never count toward elevating a claim to `proven`.
export function isBotLogin(login?: string | null): boolean {
  if (!login) return false;
  const l = login.toLowerCase();
  return (
    /\[bot\]$/.test(l) ||
    l === 'dependabot' ||
    l === 'dependabot-preview' ||
    l === 'renovate' ||
    l === 'github-actions' ||
    l === 'mergify' ||
    l.endsWith('-bot')
  );
}
