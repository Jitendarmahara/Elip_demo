import { describe, it, expect } from 'vitest';
import { Orchestrator } from '../Orchestrator';
import { scoreClaim } from '../../domain/scoring';
import type { Evidence } from '../../domain/types';
import type { DraftAnswer } from '../../grounding/gate';
import type { DrafterAgent, JudgeAgent, RepairAgent, JudgeVerdict, RepairOutcome } from '../../agents/contracts';

const sig = (excerpt: string): Evidence => ({ kind: 'repo', excerpt, authorship: 'signed', corroboration: 'self' });

const ledger = [
  scoreClaim({
    text: 'Perp exchange', skill: 'perpetual', category: 'project', verifiable: true,
    evidence: [sig('Real-time perps exchange handling 10k orders per second over WebSocket')],
  }),
];

// Deterministic fake agents — no network. Each implements exactly one job.
const drafterReturning = (answer: DraftAnswer): DrafterAgent => ({
  name: 'fake-drafter',
  run: async () => answer,
});
const judgeReturning = (v: JudgeVerdict): JudgeAgent => ({ name: 'fake-judge', run: async () => v });
const repairReturning = (o: RepairOutcome): RepairAgent => ({ name: 'fake-repair', run: async () => o });

const neverCalled = <T>(label: string): T =>
  (new Proxy({ name: `never-${label}` }, {
    get(target, prop) {
      if (prop === 'name') return target.name;
      return () => { throw new Error(`${label} should not have been called`); };
    },
  }) as unknown) as T;

describe('Orchestrator', () => {
  it('ships a clean (pass) draft without invoking judge or repair', async () => {
    const draft: DraftAnswer = { question: 'q', sentences: [{ text: 'I would love to join your team.', citations: [] }] };
    const orch = new Orchestrator({
      drafter: drafterReturning(draft),
      judge: neverCalled<JudgeAgent>('judge'),
      repair: neverCalled<RepairAgent>('repair'),
    });
    const r = await orch.answerQuestion('q', ledger);
    expect(r.status).toBe('answered');
    expect(r.answer).toBe(draft);
  });

  it('routes a grounded claim to the judge and ships it when supported', async () => {
    const draft: DraftAnswer = {
      question: 'q',
      sentences: [{ text: 'I built a system handling 10k orders per second over WebSocket.', citations: ['perpetual'] }],
    };
    const orch = new Orchestrator({
      drafter: drafterReturning(draft),
      judge: judgeReturning({ supported: true, reason: 'ok' }),
      repair: neverCalled<RepairAgent>('repair'),
    });
    const r = await orch.answerQuestion('q', ledger);
    expect(r.status).toBe('answered');
    expect(r.events.join(' ')).toMatch(/judge.*supported/);
  });

  it('abstains when the judge REJECTS and repair chooses to abstain', async () => {
    const draft: DraftAnswer = {
      question: 'q',
      sentences: [{ text: 'I built it over WebSocket.', citations: ['perpetual'] }],
    };
    const orch = new Orchestrator({
      drafter: drafterReturning(draft),
      judge: judgeReturning({ supported: false, reason: 'evidence does not support this' }),
      repair: repairReturning({ action: 'abstain', ask: 'Can you share a link showing this?' }),
    });
    const r = await orch.answerQuestion('q', ledger);
    expect(r.status).toBe('abstained');
    expect(r.ask).toMatch(/link/);
  });

  it('on a BLOCKED draft, repair revises and the revision ships if it now grounds', async () => {
    const blockedDraft: DraftAnswer = {
      question: 'q',
      sentences: [{ text: 'It ran at 99.99% uptime.', citations: ['perpetual'] }], // fabricated number -> block
    };
    const revised: DraftAnswer = {
      question: 'q',
      sentences: [{ text: 'I would be glad to bring this experience to your team.', citations: [] }],
    };
    const orch = new Orchestrator({
      drafter: drafterReturning(blockedDraft),
      judge: neverCalled<JudgeAgent>('judge'),
      repair: repairReturning({ action: 'revised', answer: revised }),
    });
    const r = await orch.answerQuestion('q', ledger);
    expect(r.status).toBe('answered');
    expect(r.answer).toBe(revised);
  });

  it('on a BLOCKED draft, abstains if repair revises into something STILL ungrounded', async () => {
    const blockedDraft: DraftAnswer = {
      question: 'q',
      sentences: [{ text: 'It ran at 99.99% uptime.', citations: ['perpetual'] }],
    };
    const stillBad: DraftAnswer = {
      question: 'q',
      sentences: [{ text: 'It also served 5000 users.', citations: ['perpetual'] }], // still a fabricated number
    };
    const orch = new Orchestrator({
      drafter: drafterReturning(blockedDraft),
      judge: neverCalled<JudgeAgent>('judge'),
      repair: repairReturning({ action: 'revised', answer: stillBad }),
    });
    const r = await orch.answerQuestion('q', ledger);
    expect(r.status).toBe('abstained');
  });
});
