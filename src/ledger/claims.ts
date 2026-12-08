// Turn collected evidence into scorable claims. Claim text is derived ONLY from real
// repository data (names, descriptions, languages) — never invented. If a project has no
// description, we say so plainly rather than fabricate one.

import type { CollectedEvidence, SkillEvidence } from '../sources/EvidenceSource';
import type { ClaimInput } from '../domain/types';

function claimText(s: SkillEvidence): string {
  if (s.category === 'project') {
    const repoEv = s.evidence.find((e) => e.kind === 'repo');
    const desc = repoEv?.excerpt?.trim();
    return desc && desc !== s.skill
      ? `Built ${s.skill}: ${desc}`
      : `Built the public project "${s.skill}"`;
  }
  return `Works in ${s.skill} (evidenced in public repositories)`;
}

export function claimsFromCollected(collected: CollectedEvidence): ClaimInput[] {
  return collected.skills.map((s) => ({
    text: claimText(s),
    skill: s.skill,
    category: s.category,
    verifiable: true, // everything here is code-backed; inherently-unprovable claims come from the resume source later
    evidence: s.evidence,
  }));
}
