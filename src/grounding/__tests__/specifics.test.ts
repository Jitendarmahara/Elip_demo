import { describe, it, expect } from 'vitest';
import { assertsExperience } from '../specifics';

describe('assertsExperience', () => {
  it.each([
    'I have deep experience building distributed systems.',
    'I led the backend architecture for a large team.',
    'I built a real-time trading engine.',
    'I am an expert in scalable backend architecture.',
    'I designed and shipped the payments service.',
    'Years of hands-on work with high-throughput systems.',
  ])('flags factual/experience claim: %s', (s) => expect(assertsExperience(s)).toBe(true));

  it.each([
    "I'd be glad to bring this to your team.",
    'I would love to join your team.',
    'I am excited about this opportunity.',
    'Thank you for considering my application.',
    'I look forward to discussing this further.',
    'I ran into some interesting problems along the way.', // ambiguous "ran" must not trip
    'I used to think scaling was simple.', // ambiguous "used" idiom
  ])('treats courteous/forward-looking prose as non-claim: %s', (s) =>
    expect(assertsExperience(s)).toBe(false),
  );
});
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
