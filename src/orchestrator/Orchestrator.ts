// The orchestrator: a state machine that runs single-purpose agents and forces every
// handoff through the deterministic grounding gate. No agent trusts another agent — the
// gate (and the judge) are the trust between them.
//
//   draft ─► GATE ─┬─ pass ──────────────────────────► ANSWERED
//                  ├─ needs_entailment ─► JUDGE ─┬─ all supported ─► ANSWERED
//                  │                             └─ any rejected ──► REPAIR
//                  └─ block ─────────────────────────► REPAIR
//   REPAIR ─┬─ revised ─► GATE (once) ─► ANSWERED | ABSTAIN
//           └─ abstain ─────────────────────────────► ABSTAIN (with a question for you)

import type { ScoredClaim } from '../domain/types';
import type { DrafterAgent, JudgeAgent, RepairAgent } from '../agents/contracts';
import { checkAnswer, buildClaimIndex, type DraftAnswer, type GateResult } from '../grounding/gate';

export interface AnswerOutcome {
  question: string;
  status: 'answered' | 'abstained';
  answer?: DraftAnswer;
  /** present when abstained: the targeted question to put to the candidate */
  ask?: string;
  events: string[];
}

const truncate = (s: string, n = 48): string => (s.length > n ? s.slice(0, n) + '…' : s);

/** Evidence excerpts a judge may rely on for a sentence = the cited claims' corpus. */
function evidenceFor(resolved: string[], ledger: ScoredClaim[]): string[] {
  const index = buildClaimIndex(ledger);
  const out: string[] = [];
  for (const cit of resolved) {
    const claim = index.get(cit.toLowerCase());
    if (!claim) continue;
    out.push(claim.text);
    for (const e of claim.evidence) if (e.excerpt) out.push(e.excerpt);
  }
  return out;
}

export class Orchestrator {
  constructor(
    private readonly deps: {
      drafter: DrafterAgent;
      judge: JudgeAgent;
      repair: RepairAgent;
    },
  ) {}

  async answerQuestion(question: string, ledger: ScoredClaim[]): Promise<AnswerOutcome> {
    const events: string[] = [];

    const draft = await this.deps.drafter.run({ question, ledger });
    events.push(`drafter: ${draft.sentences.length} sentence(s)`);

    const gate = checkAnswer(draft, ledger);
    events.push(`gate: ${gate.verdict}`);

    if (gate.verdict === 'pass') {
      return { question, status: 'answered', answer: draft, events };
    }

    if (gate.verdict === 'needs_entailment') {
      for (const s of gate.sentences.filter((x) => x.verdict === 'needs_entailment')) {
        const verdict = await this.deps.judge.run({
          sentence: s.text,
          evidence: evidenceFor(s.resolved, ledger),
        });
        events.push(`judge("${truncate(s.text)}"): ${verdict.supported ? 'supported' : 'REJECTED'}`);
        if (!verdict.supported) {
          return this.repairOrAbstain(question, gate, ledger, events);
        }
      }
      return { question, status: 'answered', answer: draft, events };
    }

    // gate.verdict === 'block'
    return this.repairOrAbstain(question, gate, ledger, events);
  }

  private async repairOrAbstain(
    question: string,
    gate: GateResult,
    ledger: ScoredClaim[],
    events: string[],
  ): Promise<AnswerOutcome> {
    const blocked = gate.sentences.filter((s) => s.verdict === 'block');
    const outcome = await this.deps.repair.run({ question, blocked, ledger });

    if (outcome.action === 'abstain') {
      events.push('repair: abstain');
      return { question, status: 'abstained', ask: outcome.ask, events };
    }

    // Revised — re-gate exactly once. If it still doesn't ground, we abstain rather than loop.
    const regate = checkAnswer(outcome.answer, ledger);
    events.push(`repair: revised -> gate: ${regate.verdict}`);
    if (regate.verdict === 'block') {
      return {
        question,
        status: 'abstained',
        ask: 'I could not ground an answer to this from your verified evidence — please add detail.',
        events,
      };
    }
    return { question, status: 'answered', answer: outcome.answer, events };
  }
}
