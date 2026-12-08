import { describe, it, expect } from 'vitest';
import { RelevanceAgent } from '../RelevanceAgent';
import { FakeLlmClient } from '../../llm/client';
import { scoreClaim } from '../../domain/scoring';
import type { Evidence } from '../../domain/types';
import type { RelevanceRequest } from '../contracts';

const sig = (excerpt: string): Evidence => ({
  kind: 'repo',
  excerpt,
  authorship: 'signed',
  corroboration: 'self',
});

const ledger = [
  scoreClaim({
    text: 'Built a real-time perps exchange over WebSocket',
    skill: 'websocket',
    category: 'project',
    verifiable: true,
    evidence: [sig('Real-time perps exchange handling 10k orders per second over WebSocket')],
  }),
  scoreClaim({
    text: 'Backend data layer on PostgreSQL',
    skill: 'postgresql',
    category: 'language',
    verifiable: true,
    evidence: [sig('Backend on PostgreSQL and Redis')],
  }),
];

const request: RelevanceRequest = {
  jobDescription: 'We need a backend engineer strong in PostgreSQL and real-time WebSocket systems.',
  ledger,
};

describe('RelevanceAgent', () => {
  it('parses a scripted valid response into a correct RelevanceResult', async () => {
    const agent = new RelevanceAgent(
      new FakeLlmClient(() =>
        JSON.stringify({
          requirements: [
            { id: 'r1', text: 'Strong in PostgreSQL' },
            { id: 'r2', text: 'Real-time WebSocket systems' },
          ],
          rankedClaims: [
            { skill: 'websocket', requirementIds: ['r2'] },
            { skill: 'postgresql', requirementIds: ['r1'] },
          ],
        }),
      ),
    );

    const result = await agent.run(request);

    expect(result.requirements).toEqual([
      { id: 'r1', text: 'Strong in PostgreSQL' },
      { id: 'r2', text: 'Real-time WebSocket systems' },
    ]);
    expect(result.rankedClaims).toEqual([
      { skill: 'websocket', requirementIds: ['r2'] },
      { skill: 'postgresql', requirementIds: ['r1'] },
    ]);
  });

  it('allows an empty requirementIds list (no forced match)', async () => {
    const agent = new RelevanceAgent(
      new FakeLlmClient(() =>
        JSON.stringify({
          requirements: [{ id: 'r1', text: 'Strong in PostgreSQL' }],
          rankedClaims: [
            { skill: 'postgresql', requirementIds: ['r1'] },
            { skill: 'websocket', requirementIds: [] },
          ],
        }),
      ),
    );

    const result = await agent.run(request);
    const ws = result.rankedClaims.find((c) => c.skill === 'websocket');
    expect(ws?.requirementIds).toEqual([]);
  });

  it('throws when the model returns malformed / off-contract output', async () => {
    const agent = new RelevanceAgent(new FakeLlmClient(() => 'not json at all'));
    await expect(agent.run(request)).rejects.toThrow();

    const badShape = new RelevanceAgent(
      new FakeLlmClient(() => JSON.stringify({ requirements: 'nope', rankedClaims: [] })),
    );
    await expect(badShape.run(request)).rejects.toThrow(/requirements/);
  });

  it('drops rankedClaims entries for skills not in the input ledger', async () => {
    const agent = new RelevanceAgent(
      new FakeLlmClient(() =>
        JSON.stringify({
          requirements: [{ id: 'r1', text: 'Strong in PostgreSQL' }],
          rankedClaims: [
            { skill: 'postgresql', requirementIds: ['r1'] },
            { skill: 'kubernetes', requirementIds: ['r1'] }, // not in ledger
          ],
        }),
      ),
    );

    const result = await agent.run(request);
    expect(result.rankedClaims.map((c) => c.skill)).toEqual(['postgresql']);
  });

  it('drops requirement ids the model invented that have no matching requirement', async () => {
    const agent = new RelevanceAgent(
      new FakeLlmClient(() =>
        JSON.stringify({
          requirements: [{ id: 'r1', text: 'Strong in PostgreSQL' }],
          rankedClaims: [{ skill: 'postgresql', requirementIds: ['r1', 'r9'] }],
        }),
      ),
    );

    const result = await agent.run(request);
    expect(result.rankedClaims[0]!.requirementIds).toEqual(['r1']);
  });

  it('is lenient: a single malformed entry (requirementIds: null) does NOT nuke the fit map', async () => {
    const agent = new RelevanceAgent(
      new FakeLlmClient(() =>
        JSON.stringify({
          requirements: [{ id: 'r1', text: 'Strong in PostgreSQL' }, { id: 'r2', text: 'Real-time systems' }],
          rankedClaims: [
            { skill: 'postgresql', requirementIds: ['r1'] },
            { skill: 'websocket', requirementIds: null }, // model emitted null instead of []
          ],
        }),
      ),
    );
    const result = await agent.run(request);
    // The good entry survives; the malformed one is coerced to an empty mapping, not thrown.
    expect(result.rankedClaims.find((c) => c.skill === 'postgresql')?.requirementIds).toEqual(['r1']);
    expect(result.rankedClaims.find((c) => c.skill === 'websocket')?.requirementIds).toEqual([]);
  });
});
