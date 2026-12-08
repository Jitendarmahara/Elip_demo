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
});
