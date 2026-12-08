import { describe, it, expect } from 'vitest';
import { renderProofPage, escapeHtml } from '../render';
import type { ProofInput } from '../types';
import { scoreClaim } from '../../domain/scoring';
import type { ScoredClaim } from '../../domain/types';
import type { AnswerOutcome } from '../../orchestrator/Orchestrator';

// A genuinely-corroborated claim -> should score `proven`, with a re-checkable link.
const provenClaim: ScoredClaim = scoreClaim({
  text: 'Real-time exchange over WebSocket',
  skill: 'websocket',
  category: 'project',
  verifiable: true,
  evidence: [
    {
      kind: 'repo',
      authorship: 'signed',
      corroboration: 'third_party',
      excerpt: 'Real-time perps exchange over WebSocket',
      sourceUrl: 'https://github.com/example/perps',
      signals: { ageDays: 800, historySpreadDays: 600, hasTests: true, hasCI: true, liveReachable: true, stars: 20, externalContributors: 3 },
    },
  ],
});

const ledger: ScoredClaim[] = [provenClaim];

const answered: AnswerOutcome = {
  question: 'Describe your real-time systems experience.',
  status: 'answered',
  answer: {
    question: 'Describe your real-time systems experience.',
    sentences: [{ text: 'I built a real-time exchange over WebSocket.', citations: ['websocket'] }],
  },
  events: ['drafter: 1 sentence(s)', 'gate: pass'],
};

const abstained: AnswerOutcome = {
  question: 'Tell us about achieving 99.99% uptime at massive scale.',
  status: 'abstained',
  ask: 'What measured uptime did you achieve, and where is it recorded?',
  events: ['gate: block', 'repair: abstain'],
};

const base: ProofInput = {
  candidate: { login: 'octocat', profileUrl: 'https://github.com/octocat' },
  generatedAt: '2026-12-08',
  ownershipVerified: true,
  ledger,
  answers: [answered, abstained],
};

describe('proof page renderer', () => {
  it('escapes HTML so untrusted repo text cannot inject markup', () => {
    expect(escapeHtml('<script>alert(1)</script>')).toBe(
      '&lt;script&gt;alert(1)&lt;/script&gt;',
    );
  });

  it('never emits raw markup from candidate-controlled fields', () => {
    const evil = scoreClaim({
      text: '<img src=x onerror=alert(1)>',
      skill: 'xss',
      category: 'project',
      verifiable: true,
      evidence: [{ kind: 'repo', authorship: 'none', corroboration: 'self', excerpt: '</style><script>evil()</script>' }],
    });
    const html = renderProofPage({ ...base, ledger: [evil], answers: [] });
    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).not.toContain('<script>evil()</script>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('shows the Proven badge for a corroborated claim', () => {
    const html = renderProofPage(base);
    expect(html).toContain('badge-proven');
    expect(html).toContain('Proven');
  });

  it('renders a re-check link to the real source for each evidence item', () => {
    const html = renderProofPage(base);
    expect(html).toContain('href="https://github.com/example/perps"');
    expect(html).toContain('re-check');
  });

  it('shows an answered question with its sentence grounded in a citation', () => {
    const html = renderProofPage(base);
    expect(html).toContain('I built a real-time exchange over WebSocket.');
    expect(html).toContain('Answered');
    expect(html).toContain('grounded in:');
  });

  it('shows an abstention with the question asked back, and no fabricated answer', () => {
    const html = renderProofPage(base);
    expect(html).toContain('Abstained');
    expect(html).toContain('What measured uptime did you achieve');
  });

  it('renders the measured trust banner when trust numbers are supplied', () => {
    const html = renderProofPage({
      ...base,
      trust: { gateCases: 10, fabricationPassRate: 0, falseBlockRate: 0, gamedProvenLeaks: 0 },
    });
    expect(html).toContain('Why you can trust this page');
    expect(html).toContain('0.0%');
    expect(html).toContain('10 gate cases');
  });

  it('omits the trust banner when no trust numbers are supplied', () => {
    const html = renderProofPage(base);
    expect(html).not.toContain('Why you can trust this page');
  });

  it('produces a complete standalone HTML document', () => {
    const html = renderProofPage(base);
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('</html>');
  });

  it('renders the role fit map: covered requirements and honest gaps', () => {
    const html = renderProofPage({
      ...base,
      role: { title: 'SWE Intern — Elip', sourceUrl: 'https://ycombinator.com/jobs/x' },
      fit: {
        totalCount: 2,
        coveredCount: 1,
        requirements: [
          { id: 'r1', text: 'Build real-time systems', supportingClaims: [provenClaim] },
          { id: 'r2', text: 'Kubernetes at scale', supportingClaims: [] },
        ],
        gaps: [{ id: 'r2', text: 'Kubernetes at scale', supportingClaims: [] }],
      },
    });
    expect(html).toContain('Applying for');
    expect(html).toContain('SWE Intern — Elip');
    expect(html).toContain('1 of 2');
    expect(html).toContain('Build real-time systems');
    expect(html).toContain('href="#claim-websocket"'); // covered req links to the claim card
    expect(html).toContain('Kubernetes at scale');
    expect(html).toContain('honest gap'); // the uncovered requirement is shown, not hidden
  });

  it('omits the fit section when no fit map is supplied', () => {
    const html = renderProofPage(base);
    expect(html).not.toContain('class="fit"');
    expect(html).not.toContain('Applying for');
  });

  it('surfaces unproven ownership and collection warnings instead of faking completeness', () => {
    const html = renderProofPage({
      ...base,
      ownershipVerified: false,
      warnings: ['Could not fully scan "flaky-repo": API timeout'],
    });
    expect(html).toContain('class="integrity"');
    expect(html).toContain('Account ownership not proven');
    expect(html).toContain('Could not fully scan');
  });

  it('hides the integrity banner when ownership is proven and nothing failed', () => {
    const html = renderProofPage({ ...base, ownershipVerified: true, warnings: [] });
    expect(html).not.toContain('class="integrity"');
  });
});
