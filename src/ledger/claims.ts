// Turn collected evidence into scorable claims. Claim text is derived ONLY from real
// repository data (names, descriptions, languages) — never invented.

import type { CollectedEvidence, SkillEvidence } from '../sources/EvidenceSource';
import type { ClaimInput, Evidence, AuthorshipStrength } from '../domain/types';

function claimText(s: SkillEvidence): string {
  if (s.category === 'project') {
    const repoEv = s.evidence.find((e) => e.kind === 'repo');
    const desc = repoEv?.excerpt?.trim();
    return desc && desc !== s.skill ? `Built ${s.skill}: ${desc}` : `Built the public project "${s.skill}"`;
  }
  if (s.category === 'skill') {
    return `Uses ${s.skill} (evidenced by dependency manifests in public repositories)`;
  }
  return `Works in ${s.skill} (evidenced in public repositories)`;
}

const AUTH_RANK: Record<AuthorshipStrength, number> = { none: 0, email_only: 1, attributed: 2, signed: 3 };

/**
 * Account-ownership gate. Unless the API token provably belongs to the login being scanned,
 * cap authorship at the forgeable `email_only` tier — otherwise anyone could mint a "proven"
 * ledger for a login they don't control (e.g. a famous dev's public work).
 */
export function capAuthorship(a: AuthorshipStrength, ownershipVerified: boolean): AuthorshipStrength {
  if (ownershipVerified) return a;
  return AUTH_RANK[a] > AUTH_RANK.email_only ? 'email_only' : a;
}

/**
 * Guarantee case-insensitively unique skill keys. The skill is the citation key and the key
 * every lookup uses (gate index, fit map, proof-page id) via `toLowerCase()`; a repo named
 * `Python` would collide with the `Python` language and shadow it in a last-wins Map, so a
 * citation could ground against the wrong claim. Later collisions get a `(category)` suffix.
 */
export function dedupeSkills(claims: ClaimInput[]): ClaimInput[] {
  const seen = new Set<string>();
  return claims.map((c) => {
    if (!seen.has(c.skill.toLowerCase())) {
      seen.add(c.skill.toLowerCase());
      return c;
    }
    let skill = `${c.skill} (${c.category})`;
    let n = 2;
    while (seen.has(skill.toLowerCase())) skill = `${c.skill} (${c.category} ${n++})`;
    seen.add(skill.toLowerCase());
    return { ...c, skill };
  });
}

export function claimsFromCollected(collected: CollectedEvidence): ClaimInput[] {
  const gate = (ev: Evidence[]): Evidence[] =>
    collected.ownershipVerified
      ? ev
      : ev.map((e) => ({ ...e, authorship: capAuthorship(e.authorship, false) }));

  return dedupeSkills(
    collected.skills.map((s) => ({
      text: claimText(s),
      skill: s.skill,
      category: s.category,
      verifiable: true,
      evidence: gate(s.evidence),
    })),
  );
}
