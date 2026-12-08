// The orchestrator: a state machine that runs single-purpose agents and forces every handoff
// through the deterministic gate + judge, which are the trust between agents.
//
//   draft ─► EVALUATE ─┬─ pass ────────────────────────► ANSWERED
//                      ├─ needs_entailment ─► JUDGE ─┬─ all supported ─► ANSWERED
//                      │                             └─ any rejected ──► REPAIR
//                      └─ block ─────────────────────► REPAIR
//   REPAIR ─┬─ revised ─► EVALUATE (once more) ─► ANSWERED | ABSTAIN
//           └─ abstain ─────────────────────────────► ABSTAIN (with a question for you)
//
// A revision is re-run through the SAME evaluate step (gate AND judge). Repair runs at most
// once; a revision that still fails abstains rather than looping.

import type { ScoredClaim } from '../domain/types';
import type { DrafterAgent, JudgeAgent, RepairAgent } from '../agents/contracts';
import { checkAnswer, buildClaimIndex, claimCorpus, type DraftAnswer, type GateResult } from '../grounding/gate';

export interface AnswerOutcome {
  question: string;
  status: 'answered' | 'abstained';
  answer?: DraftAnswer;
  /** present when abstained: the targeted question to put to the candidate */
  ask?: string;
  events: string[];
}

const truncate = (s: string, n = 48): string => (s.length > n ? s.slice(0, n) + '…' : s);

// The evidence the judge sees = the cited claims' corpus, the same corpus the gate grounded
// specifics against, so tier-2 and tier-3 can't disagree about what "the evidence" is.
function evidenceFor(resolved: string[], ledger: ScoredClaim[]): string[] {
  const index = buildClaimIndex(ledger);
  const out = new Set<string>();
  for (const cit of resolved) {
    const claim = index.get(cit.toLowerCase());
    if (claim) out.add(claimCorpus(claim));
  }
  return [...out];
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

    // Fail safe: if the drafter errors, abstain — never crash, never ship ungrounded.
    let draft: DraftAnswer;
    try {
      draft = await this.deps.drafter.run({ question, ledger });
    } catch (e) {
      events.push(`drafter: ERROR -> abstain (${(e as Error).message})`);
      return {
        question,
        status: 'abstained',
        ask: 'I could not draft a grounded answer for this just now — please try again.',
        events,
      };
    }
    events.push(`drafter: ${draft.sentences.length} sentence(s)`);

    const first = await this.evaluate(draft, ledger, events);
    if (first.ok) return { question, status: 'answered', answer: first.answer, events };

    // Failed — hand to repair exactly once.
    const blocked = first.gate.sentences.filter((s) => s.verdict === 'block');
    const outcome = await this.deps.repair.run({ question, draft, blocked, ledger });

    if (outcome.action === 'abstain') {
      events.push('repair: abstain');
      return { question, status: 'abstained', ask: outcome.ask, events };
    }

    // Revised — re-run the same evaluate (gate AND judge); no further repair after this.
    events.push('repair: revised');
    const second = await this.evaluate(outcome.answer, ledger, events);
    if (second.ok) return { question, status: 'answered', answer: second.answer, events };

    return {
      question,
      status: 'abstained',
      ask: 'I could not ground an answer to this from your verified evidence — please add detail.',
      events,
    };
  }

  // The single trust checkpoint: gate, then judge every needs_entailment sentence. Both the
  // first draft and any revision go through it, so nothing reaches ANSWERED unjudged.
  private async evaluate(
    draft: DraftAnswer,
    ledger: ScoredClaim[],
    events: string[],
  ): Promise<{ ok: true; answer: DraftAnswer } | { ok: false; gate: GateResult }> {
    const gate = checkAnswer(draft, ledger);
    events.push(`gate: ${gate.verdict}`);

    if (gate.verdict === 'pass') return { ok: true, answer: draft };
    if (gate.verdict === 'block') return { ok: false, gate };

    // needs_entailment: every such sentence must be judged supported.
    for (const s of gate.sentences.filter((x) => x.verdict === 'needs_entailment')) {
      let supported: boolean;
      try {
        const verdict = await this.deps.judge.run({
          sentence: s.text,
          evidence: evidenceFor(s.resolved, ledger),
        });
        supported = verdict.supported;
        events.push(`judge("${truncate(s.text)}"): ${supported ? 'supported' : 'REJECTED'}`);
      } catch (e) {
        // Fail safe: a misbehaving judge is treated as REJECTION, never tacit approval.
        events.push(`judge("${truncate(s.text)}"): ERROR -> treated unsupported (${(e as Error).message})`);
        supported = false;
      }
      if (!supported) return { ok: false, gate };
    }
    return { ok: true, answer: draft };
  }
}
