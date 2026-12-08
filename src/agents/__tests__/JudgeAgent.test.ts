import { describe, it, expect } from 'vitest';
import { JudgeAgent } from '../JudgeAgent';
import { FakeLlmClient } from '../../llm/client';
import type { JudgeRequest } from '../contracts';

const req: JudgeRequest = {
  sentence: 'Built a streaming pipeline on Kafka processing 2M events/day.',
  evidence: ['Designed a real-time data pipeline handling millions of daily events.'],
};

describe('JudgeAgent', () => {
  it('parses a scripted supported=true verdict', async () => {
    const llm = new FakeLlmClient(() =>
      JSON.stringify({ supported: true, reason: 'Every claim is backed by the evidence.' }),
    );
    const agent = new JudgeAgent(llm);

    const verdict = await agent.run(req);

    expect(verdict.supported).toBe(true);
    expect(verdict.reason).toBe('Every claim is backed by the evidence.');
  });

  it('parses a scripted supported=false verdict', async () => {
    const llm = new FakeLlmClient(() =>
      JSON.stringify({ supported: false, reason: 'Evidence never mentions Kafka.' }),
    );
    const agent = new JudgeAgent(llm);

    const verdict = await agent.run(req);

    expect(verdict.supported).toBe(false);
    expect(verdict.reason).toBe('Evidence never mentions Kafka.');
  });

  it('throws when the response is missing "supported"', async () => {
    const llm = new FakeLlmClient(() => JSON.stringify({ reason: 'no supported field' }));
    const agent = new JudgeAgent(llm);

    await expect(agent.run(req)).rejects.toThrow(/supported/);
  });

  it('throws when "supported" is not a boolean', async () => {
    const llm = new FakeLlmClient(() =>
      JSON.stringify({ supported: 'yes', reason: 'wrong type' }),
    );
    const agent = new JudgeAgent(llm);

    await expect(agent.run(req)).rejects.toThrow(/supported/);
  });

  it('throws when "reason" is not a string', async () => {
    const llm = new FakeLlmClient(() => JSON.stringify({ supported: true, reason: 42 }));
    const agent = new JudgeAgent(llm);

    await expect(agent.run(req)).rejects.toThrow(/reason/);
  });

  describe('self-consistency ensemble', () => {
    // A fake that returns a scripted sequence of verdicts across successive calls.
    const sequenceLlm = (verdicts: Array<{ supported: boolean; reason: string }>) => {
      let i = 0;
      return new FakeLlmClient(() => JSON.stringify(verdicts[Math.min(i++, verdicts.length - 1)]));
    };

    it('MAJORITY vote (default): supported when most samples agree, despite one dissent', async () => {
      const llm = sequenceLlm([
        { supported: true, reason: 'ok' },
        { supported: false, reason: 'one model was unsure' },
        { supported: true, reason: 'ok' },
      ]);
      const verdict = await new JudgeAgent(llm, { samples: 3 }).run(req);
      expect(verdict.supported).toBe(true); // 2/3
      expect(verdict.reason).toMatch(/2\/3 supported \(majority\)/);
    });

    it('MAJORITY vote: unsupported when most samples reject', async () => {
      const llm = sequenceLlm([
        { supported: true, reason: 'ok' },
        { supported: false, reason: 'not present' },
        { supported: false, reason: 'not present' },
      ]);
      const verdict = await new JudgeAgent(llm, { samples: 3 }).run(req);
      expect(verdict.supported).toBe(false); // 1/3
    });

    it('UNANIMOUS vote: a single dissent blocks (maximally conservative)', async () => {
      const llm = sequenceLlm([
        { supported: true, reason: 'ok' },
        { supported: false, reason: 'the tech is not present' },
        { supported: true, reason: 'ok' },
      ]);
      const verdict = await new JudgeAgent(llm, { samples: 3, vote: 'unanimous' }).run(req);
      expect(verdict.supported).toBe(false);
    });

    it('samples === 1 behaves exactly like the base judge', async () => {
      const llm = new FakeLlmClient(() => JSON.stringify({ supported: true, reason: 'single' }));
      const verdict = await new JudgeAgent(llm, { samples: 1 }).run(req);
      expect(verdict).toEqual({ supported: true, reason: 'single' });
    });
  });
});
