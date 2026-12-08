import { describe, it, expect } from 'vitest';
import { toLanguageEvidence } from '../signals';
import { scoreClaim } from '../../domain/scoring';
import type { Evidence } from '../../domain/types';

const projectEvidence: Evidence[] = [
  { kind: 'repo', authorship: 'signed', corroboration: 'third_party',
    signals: { stars: 50, externalContributors: 5, ageDays: 800, historySpreadDays: 600, hasTests: true, hasCI: true, liveReachable: true } },
  { kind: 'manifest', authorship: 'signed', corroboration: 'self', signals: { stars: 50, externalContributors: 5 } },
  { kind: 'star', authorship: 'none', corroboration: 'third_party', signals: { stars: 50 } },
  { kind: 'contributor', authorship: 'none', corroboration: 'third_party', signals: { externalContributors: 5 } },
  { kind: 'deploy', authorship: 'none', corroboration: 'self' },
];

describe('toLanguageEvidence (language != project corroboration)', () => {
  it('drops star/contributor/deploy evidence and zeroes project corroboration signals', () => {
    const out = toLanguageEvidence(projectEvidence);
    expect(out.map((e) => e.kind).sort()).toEqual(['manifest', 'repo']);
    for (const e of out) {
      expect(e.corroboration).toBe('self');
      expect(e.signals?.stars).toBe(0);
      expect(e.signals?.externalContributors).toBe(0);
    }
  });

  it('a language can NO LONGER reach `proven` on the back of a project’s contributors', () => {
    // The raw project reaches proven; the language rollup must not.
    const asProject = scoreClaim({ text: 'x', skill: 'proj', category: 'project', verifiable: true, evidence: projectEvidence });
    const asLanguage = scoreClaim({ text: 'x', skill: 'Python', category: 'language', verifiable: true, evidence: toLanguageEvidence(projectEvidence) });
    expect(asProject.displayStatus).toBe('proven');
    expect(asLanguage.displayStatus).not.toBe('proven');
  });
});
