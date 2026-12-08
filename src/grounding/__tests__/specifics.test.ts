import { describe, it, expect } from 'vitest';
import { extractSpecifics } from '../specifics';

const norms = (t: string) => extractSpecifics(t).map((s) => s.norm);

describe('extractSpecifics', () => {
  it('extracts numbers (incl. decimals, percentages, k-suffix) with trailing punctuation stripped', () => {
    expect(norms('It served 10k requests at 99.9% uptime over 3 years.')).toEqual(
      expect.arrayContaining(['10k', '99.9', '3']),
    );
  });

  it('extracts ALL-CAPS acronyms even with a trailing period', () => {
    expect(norms('Deployed on AWS. Exposed an API.')).toEqual(expect.arrayContaining(['aws', 'api']));
  });

  it('extracts CamelCase technologies', () => {
    expect(norms('Used WebSocket, PostgreSQL and TypeScript.')).toEqual(
      expect.arrayContaining(['websocket', 'postgresql', 'typescript']),
    );
  });

  it('does NOT flag contractions or sentence-initial capitals (no false positives)', () => {
    // "I'm", "I'd", and leading "Built" must not be treated as specifics.
    expect(extractSpecifics("I'm proud of what I'd built here.")).toEqual([]);
  });

  it('does NOT flag hyphenated adjectives without digits (real-time, sub-second)', () => {
    expect(extractSpecifics('A real-time, sub-second pipeline.')).toEqual([]);
  });

  it('does NOT flag bare Capitalized proper nouns (deferred to the judge)', () => {
    // Kafka, Redis, Elip are not deterministic specifics by design.
    expect(extractSpecifics('I like Kafka, Redis and Elip.')).toEqual([]);
  });

  it('documents normalization limit: "10,000" and "10k" are different tokens', () => {
    expect(norms('10,000')).toEqual(['10000']);
    expect(norms('10k')).toEqual(['10k']);
  });
});
