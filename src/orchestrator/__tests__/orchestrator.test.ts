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
// A judge that returns a scripted sequence across successive calls (last value sticks).
const judgeSequence = (vs: JudgeVerdict[]): JudgeAgent => {
  let i = 0;
  return { name: 'seq-judge', run: async () => vs[Math.min(i++, vs.length - 1)]! };
};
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

  it('RE-JUDGES a revision: a revised sentence that needs entailment is not shipped on faith', async () => {
    // First draft is judged UNSUPPORTED -> repair revises -> the revision ALSO needs
    // entailment and must be judged again (2nd call) before it can ship.
    const draft: DraftAnswer = {
      question: 'q',
      sentences: [{ text: 'I built it over WebSocket.', citations: ['perpetual'] }],
    };
    const revised: DraftAnswer = {
      question: 'q',
      sentences: [{ text: 'I built a real-time exchange over WebSocket.', citations: ['perpetual'] }],
    };
    const orch = new Orchestrator({
      drafter: drafterReturning(draft),
      judge: judgeSequence([
        { supported: false, reason: 'too vague' }, // first draft rejected
        { supported: true, reason: 'ok' }, // revision judged and accepted
      ]),
      repair: repairReturning({ action: 'revised', answer: revised }),
    });
    const r = await orch.answerQuestion('q', ledger);
    expect(r.status).toBe('answered');
    expect(r.answer).toBe(revised);
    // The revision WAS re-judged (two judge events), closing the "shipped unjudged" hole.
    expect(r.events.filter((e) => e.startsWith('judge(')).length).toBe(2);
  });

  it('abstains when a re-judged revision is STILL unsupported (no infinite repair loop)', async () => {
    const draft: DraftAnswer = {
      question: 'q',
      sentences: [{ text: 'I built it over WebSocket.', citations: ['perpetual'] }],
    };
    const revised: DraftAnswer = {
      question: 'q',
      sentences: [{ text: 'I also used WebSocket heavily.', citations: ['perpetual'] }],
    };
    const orch = new Orchestrator({
      drafter: drafterReturning(draft),
      judge: judgeSequence([{ supported: false, reason: 'no' }]), // every judgment rejects
      repair: repairReturning({ action: 'revised', answer: revised }),
    });
    const r = await orch.answerQuestion('q', ledger);
    expect(r.status).toBe('abstained');
  });

  it('hands the judge the SAME corpus the gate grounded against (incl. skill + category)', async () => {
    const draft: DraftAnswer = {
      question: 'q',
      sentences: [{ text: 'I built a system handling 10k orders per second over WebSocket.', citations: ['perpetual'] }],
    };
    let seenEvidence: string[] = [];
    const capturingJudge: JudgeAgent = {
      name: 'capture-judge',
      run: async (req) => { seenEvidence = req.evidence; return { supported: true, reason: 'ok' }; },
    };
    const orch = new Orchestrator({
      drafter: drafterReturning(draft),
      judge: capturingJudge,
      repair: neverCalled<RepairAgent>('repair'),
    });
    await orch.answerQuestion('q', ledger);
    const joined = seenEvidence.join(' ');
    // skill ("perpetual") and category ("project") are part of the grounding corpus and must
    // be visible to the judge — not just claim.text + excerpts.
    expect(joined).toContain('perpetual');
    expect(joined).toContain('project');
  });

  it('FAIL-SAFE: a drafter error abstains instead of crashing', async () => {
    const throwingDrafter: DrafterAgent = {
      name: 'boom-drafter',
      run: async () => { throw new Error('bad JSON from model'); },
    };
    const orch = new Orchestrator({
      drafter: throwingDrafter,
      judge: neverCalled<JudgeAgent>('judge'),
      repair: neverCalled<RepairAgent>('repair'),
    });
    const r = await orch.answerQuestion('q', ledger);
    expect(r.status).toBe('abstained');
    expect(r.events.join(' ')).toMatch(/drafter: ERROR/);
  });

  it('FAIL-SAFE: a judge error is treated as UNSUPPORTED (never ships on an error)', async () => {
    const draft: DraftAnswer = {
      question: 'q',
      sentences: [{ text: 'I built a system handling 10k orders per second over WebSocket.', citations: ['perpetual'] }],
    };
    const throwingJudge: JudgeAgent = {
      name: 'boom-judge',
      run: async () => { throw new Error('judge API down'); },
    };
    const orch = new Orchestrator({
      drafter: drafterReturning(draft),
      judge: throwingJudge,
      repair: repairReturning({ action: 'abstain', ask: 'please add detail' }),
    });
    const r = await orch.answerQuestion('q', ledger);
    expect(r.status).toBe('abstained'); // error -> unsupported -> repair -> abstain
    expect(r.events.join(' ')).toMatch(/judge.*ERROR -> treated unsupported/);
  });
});
