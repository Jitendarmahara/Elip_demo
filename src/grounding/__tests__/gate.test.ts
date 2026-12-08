import { describe, it, expect } from 'vitest';
import { checkAnswer, type DraftAnswer } from '../gate';
import { scoreClaim } from '../../domain/scoring';
import type { Evidence } from '../../domain/types';

const sig = (excerpt: string): Evidence => ({
  kind: 'repo',
  excerpt,
  authorship: 'signed',
  corroboration: 'self',
});

// Ledger built from (realistically shaped) evidence excerpts. The gate only lets the
// answer use specifics that appear here.
const ledger = [
  scoreClaim({
    text: 'Built a perpetual futures exchange',
    skill: 'perpetual',
    category: 'project',
    verifiable: true,
    evidence: [sig('Real-time perps exchange handling 10k orders per second over WebSocket with sub-second matching')],
  }),
  scoreClaim({
    text: 'Backend data layer',
    skill: 'postgresql',
    category: 'language',
    verifiable: true,
    evidence: [sig('Backend on PostgreSQL and Redis')],
  }),
];

const answer = (sentences: DraftAnswer['sentences']): DraftAnswer => ({ question: 'q', sentences });

describe('grounding gate', () => {
  it('passes a grounded numeric + tech claim through to the entailment judge', () => {
    const r = checkAnswer(
      answer([{ text: 'I built a system handling 10k orders per second over WebSocket.', citations: ['perpetual'] }]),
      ledger,
    );
    expect(r.sentences[0]!.ungroundedSpecifics).toEqual([]);
    expect(r.sentences[0]!.verdict).toBe('needs_entailment');
    expect(r.verdict).toBe('needs_entailment');
    expect(r.action).toBe('send_to_judge');
  });

  it('BLOCKS a fabricated number not present in the evidence', () => {
    const r = checkAnswer(
      answer([{ text: 'It sustained 99.9% uptime across 5 regions.', citations: ['perpetual'] }]),
      ledger,
    );
    expect(r.verdict).toBe('block');
    expect(r.action).toBe('abstain');
    expect(r.sentences[0]!.ungroundedSpecifics).toEqual(expect.arrayContaining(['99.9%', '5']));
  });

  it('BLOCKS a fabricated ALL-CAPS technology', () => {
    const r = checkAnswer(
      answer([{ text: 'I deployed the whole thing on AWS.', citations: ['perpetual'] }]),
      ledger,
    );
    expect(r.verdict).toBe('block');
    expect(r.sentences[0]!.ungroundedSpecifics).toContain('AWS');
  });

  it('grounds a CamelCase technology that IS in the cited evidence', () => {
    const r = checkAnswer(
      answer([{ text: 'I stored data in PostgreSQL.', citations: ['postgresql'] }]),
      ledger,
    );
    expect(r.sentences[0]!.ungroundedSpecifics).toEqual([]);
    expect(r.sentences[0]!.verdict).toBe('needs_entailment');
  });

  it('BLOCKS when a citation does not resolve to any ledger claim', () => {
    const r = checkAnswer(
      answer([{ text: 'I wrote the core in Haskell.', citations: ['haskell'] }]),
      ledger,
    );
    expect(r.verdict).toBe('block');
    expect(r.sentences[0]!.unresolved).toEqual(['haskell']);
  });

  it('BLOCKS a specific that is asserted with NO citation at all', () => {
    const r = checkAnswer(
      answer([{ text: 'It handled 10k requests.', citations: [] }]),
      ledger,
    );
    expect(r.verdict).toBe('block');
    expect(r.sentences[0]!.ungroundedSpecifics).toContain('10k');
  });

  it('allows pure connective prose (no specifics, no citations) to pass', () => {
    const r = checkAnswer(
      answer([{ text: "I'd be genuinely glad to bring this experience to your team.", citations: [] }]),
      ledger,
    );
    expect(r.sentences[0]!.verdict).toBe('clean');
    expect(r.verdict).toBe('pass');
    expect(r.action).toBe('ship');
  });

  it('documents the honest limit: a bare proper-noun fabrication (Kafka) is NOT caught deterministically; it is deferred to the judge', () => {
    const r = checkAnswer(
      answer([{ text: 'I used WebSocket and Kafka together.', citations: ['perpetual'] }]),
      ledger,
    );
    // WebSocket is grounded; Kafka is not a deterministic specific, so no block here —
    // the sentence is routed to the entailment judge, which must catch the Kafka claim.
    expect(r.sentences[0]!.ungroundedSpecifics).toEqual([]);
    expect(r.verdict).toBe('needs_entailment');
  });

  it('a single blocking sentence blocks the whole answer, even if other sentences are fine', () => {
    const r = checkAnswer(
      answer([
        { text: 'I built it over WebSocket.', citations: ['perpetual'] },
        { text: 'It ran at 99.99% uptime.', citations: ['perpetual'] },
      ]),
      ledger,
    );
    expect(r.verdict).toBe('block');
    expect(r.sentences[0]!.verdict).toBe('needs_entailment');
    expect(r.sentences[1]!.verdict).toBe('block');
  });

  it('unions grounding across multiple citations on one sentence', () => {
    const r = checkAnswer(
      answer([{ text: 'I paired WebSocket with PostgreSQL.', citations: ['perpetual', 'postgresql'] }]),
      ledger,
    );
    // WebSocket comes from `perpetual`, PostgreSQL from `postgresql`; together they ground it.
    expect(r.sentences[0]!.ungroundedSpecifics).toEqual([]);
    expect(r.verdict).toBe('needs_entailment');
  });

  it('resolves citations case-insensitively', () => {
    const r = checkAnswer(
      answer([{ text: 'Handled 10k orders per second.', citations: ['PERPETUAL'] }]),
      ledger,
    );
    expect(r.sentences[0]!.unresolved).toEqual([]);
    expect(r.sentences[0]!.ungroundedSpecifics).toEqual([]);
  });

  it('isolation: a specific grounded in a DIFFERENT claim is still blocked if that claim is not cited', () => {
    // "PostgreSQL" lives in the `postgresql` claim, but this sentence only cites `perpetual`.
    const r = checkAnswer(
      answer([{ text: 'I stored everything in PostgreSQL.', citations: ['perpetual'] }]),
      ledger,
    );
    expect(r.verdict).toBe('block');
    expect(r.sentences[0]!.ungroundedSpecifics).toContain('PostgreSQL');
  });

  it('an empty answer (no sentences) passes vacuously', () => {
    const r = checkAnswer(answer([]), ledger);
    expect(r.verdict).toBe('pass');
  });

  it('BLOCKS an uncited, token-free experience claim (tier-1 hole closed)', () => {
    const r = checkAnswer(
      answer([{ text: 'I have deep experience building distributed systems.', citations: [] }]),
      ledger,
    );
    expect(r.verdict).toBe('block');
    expect(r.sentences[0]!.verdict).toBe('block');
  });

  it('still SHIPS a genuine uncited pleasantry as clean', () => {
    const r = checkAnswer(
      answer([{ text: 'I would be glad to bring this to your team.', citations: [] }]),
      ledger,
    );
    expect(r.verdict).toBe('pass');
    expect(r.sentences[0]!.verdict).toBe('clean');
  });
});
