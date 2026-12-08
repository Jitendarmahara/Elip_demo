// Reduce a project's evidence to what legitimately backs a *language* skill. A repo's stars
// and contributors vouch for the project, not for language fluency, so when building language
// evidence we keep existence/non-triviality (repo, manifest) and strip project-level
// corroboration — otherwise one repo's contributors could elevate "Python" to `proven`.

import type { Evidence } from '../domain/types';

const LANGUAGE_RELEVANT = new Set(['repo', 'manifest', 'commit', 'language']);

export function toLanguageEvidence(ev: Evidence[]): Evidence[] {
  return ev
    .filter((e) => LANGUAGE_RELEVANT.has(e.kind))
    .map((e) => ({
      ...e,
      corroboration: 'self' as const,
      signals: e.signals ? { ...e.signals, stars: 0, externalContributors: 0 } : e.signals,
    }));
}
