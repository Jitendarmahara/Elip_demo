import { describe, it, expect } from 'vitest';
import { DrafterAgent } from '../DrafterAgent';
import type { DraftRequest } from '../contracts';
import { FakeLlmClient } from '../../llm/client';
import { scoreClaim } from '../../domain/scoring';
import type { Evidence } from '../../domain/types';

const sig = (excerpt: string): Evidence => ({
  kind: 'repo',
  excerpt,
  authorship: 'signed',
  corroboration: 'third_party',
});

const ledger = [
  scoreClaim({
    text: 'Built a perpetual futures exchange',
    skill: 'perpetual',
    category: 'project',
    verifiable: true,
    evidence: [sig('Real-time perps exchange handling 10k orders per second over WebSocket')],
  }),
  scoreClaim({
    text: 'Backend data layer',
    skill: 'postgresql',
    category: 'language',
    verifiable: true,
    evidence: [sig('Backend on PostgreSQL and Redis')],
  }),
];

const request: DraftRequest = {
  question: 'Tell us about a system you built.',
  ledger,
};

describe('DrafterAgent', () => {
  it('parses a valid scripted JSON response into a DraftAnswer', async () => {
    const llm = new FakeLlmClient(() =>
      JSON.stringify({
        sentences: [
          { text: 'I built a perps exchange over WebSocket.', citations: ['perpetual'] },
          { text: 'I would welcome the chance to discuss it.', citations: [] },
        ],
      }),
    );
    const agent = new DrafterAgent(llm);
    const answer = await agent.run(request);

    expect(agent.name).toBe('drafter');
    expect(answer.question).toBe(request.question);
    expect(answer.sentences).toHaveLength(2);
    expect(answer.sentences[0]).toEqual({
      text: 'I built a perps exchange over WebSocket.',
      citations: ['perpetual'],
    });
    expect(answer.sentences[1]!.citations).toEqual([]);
  });

  it('tolerates a fenced ```json code block', async () => {
    const llm = new FakeLlmClient(
      () => '```json\n{"sentences":[{"text":"Hi.","citations":[]}]}\n```',
    );
    const answer = await new DrafterAgent(llm).run(request);
    expect(answer.sentences[0]!.text).toBe('Hi.');
  });

  it('throws when "sentences" is missing', async () => {
    const llm = new FakeLlmClient(() => JSON.stringify({ answer: 'nope' }));
    await expect(new DrafterAgent(llm).run(request)).rejects.toThrow(/sentences/);
  });

  it('throws when a sentence is missing its text field', async () => {
    const llm = new FakeLlmClient(() =>
      JSON.stringify({ sentences: [{ citations: ['perpetual'] }] }),
    );
    await expect(new DrafterAgent(llm).run(request)).rejects.toThrow(/text/);
  });

  it('throws when citations is not an array of strings', async () => {
    const llm = new FakeLlmClient(() =>
      JSON.stringify({ sentences: [{ text: 'x', citations: [1, 2] }] }),
    );
    await expect(new DrafterAgent(llm).run(request)).rejects.toThrow(/citations/);
  });

  it('renders each citable claim skill + evidence excerpt into the user message and skips unverifiable', async () => {
    let captured = '';
    const unverifiable = scoreClaim({
      text: 'Led a team of engineers',
      skill: 'leadership',
      category: 'soft',
      verifiable: false,
      evidence: [],
    });
    const llm = new FakeLlmClient((req) => {
      captured = req.messages[0]!.content;
      return JSON.stringify({ sentences: [] });
    });
    await new DrafterAgent(llm).run({
      question: request.question,
      ledger: [...ledger, unverifiable],
    });

    expect(captured).toContain('perpetual');
    expect(captured).toContain('10k orders per second over WebSocket');
    expect(captured).toContain('postgresql');
    expect(captured).toContain('Backend on PostgreSQL and Redis');
    // unverifiable claims are withheld entirely
    expect(captured).not.toContain('leadership');
  });
});
