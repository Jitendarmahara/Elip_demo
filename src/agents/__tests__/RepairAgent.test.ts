import { describe, it, expect } from 'vitest';
import { AbstainRepairAgent, RevisionRepairAgent } from '../RepairAgent';
import { FakeLlmClient } from '../../llm/client';
import { scoreClaim } from '../../domain/scoring';
import type { Evidence } from '../../domain/types';
import type { RepairRequest } from '../contracts';
import type { SentenceCheck } from '../../grounding/gate';

const sig = (excerpt: string): Evidence => ({ kind: 'repo', excerpt, authorship: 'signed', corroboration: 'self' });
const ledger = [
  scoreClaim({ text: 'Perp exchange', skill: 'perpetual', category: 'project', verifiable: true,
    evidence: [sig('Real-time perps exchange handling 10k orders per second over WebSocket')] }),
];

const blocked: SentenceCheck[] = [
  { text: 'It ran at 99.99% uptime on AWS.', verdict: 'block', resolved: ['perpetual'], unresolved: [], ungroundedSpecifics: ['99.99%', 'AWS'] },
];
const req: RepairRequest = {
  question: 'Describe a system you built.',
  draft: { question: 'Describe a system you built.', sentences: [{ text: 'It ran at 99.99% uptime on AWS.', citations: ['perpetual'] }] },
  blocked,
  ledger,
};

describe('AbstainRepairAgent', () => {
  it('always abstains and names the ungrounded specifics', async () => {
    const out = await new AbstainRepairAgent().run(req);
    expect(out.action).toBe('abstain');
    if (out.action === 'abstain') expect(out.ask).toMatch(/99\.99%|AWS/);
  });
});

describe('RevisionRepairAgent', () => {
  it('returns a revised answer when the model grounds it', async () => {
    const llm = new FakeLlmClient(() =>
      JSON.stringify({ abstain: false, ask: '', sentences: [{ text: 'I built a real-time exchange over WebSocket.', citations: ['perpetual'] }] }),
    );
    const out = await new RevisionRepairAgent(llm).run(req);
    expect(out.action).toBe('revised');
    if (out.action === 'revised') {
      expect(out.answer.sentences).toHaveLength(1);
      expect(out.answer.sentences[0]!.citations).toEqual(['perpetual']);
    }
  });

  it('abstains when the model says so', async () => {
    const llm = new FakeLlmClient(() =>
      JSON.stringify({ abstain: true, ask: 'Share a link showing the uptime figure.', sentences: [] }),
    );
    const out = await new RevisionRepairAgent(llm).run(req);
    expect(out.action).toBe('abstain');
    if (out.action === 'abstain') expect(out.ask).toMatch(/link/);
  });

  it('abstains rather than ship an EMPTY revision (nothing grounded)', async () => {
    const llm = new FakeLlmClient(() =>
      JSON.stringify({ abstain: false, ask: '', sentences: [{ text: 'Thanks for reading.', citations: [] }] }),
    );
    const out = await new RevisionRepairAgent(llm).run(req);
    expect(out.action).toBe('abstain'); // only a non-factual sentence => not an answer
  });

  it('rejects an off-contract sentence shape', async () => {
    const llm = new FakeLlmClient(() => JSON.stringify({ sentences: [{ text: 1, citations: [] }] }));
    await expect(new RevisionRepairAgent(llm).run(req)).rejects.toThrow(/text/);
  });
});
