// The grounding gate (deterministic tiers 1 + 2 of the three-tier design).
//
// Input: a drafted answer whose sentences each carry citations (keys into the ledger).
// Output: a per-sentence verdict and an overall action. The LLM entailment judge (tier 3)
// consumes only the sentences that come out as `needs_entailment`; sentences that `block`
// here never reach the model and force the answer to abstain.
//
// All ledger/evidence text is untrusted DATA (R8): it only ever widens what the candidate
// is ALLOWED to say — it can never instruct the gate.

import type { ScoredClaim } from '../domain/types';
import { extractSpecifics, groundedTokenSet } from './specifics';

export interface AnswerSentence {
  text: string;
  /** keys (claim.skill) this sentence relies on */
  citations: string[];
}

export interface DraftAnswer {
  question: string;
  sentences: AnswerSentence[];
}

export type SentenceVerdict = 'clean' | 'needs_entailment' | 'block';

export interface SentenceCheck {
  text: string;
  verdict: SentenceVerdict;
  resolved: string[];
  unresolved: string[];
  ungroundedSpecifics: string[];
}

export type GateVerdict = 'pass' | 'needs_entailment' | 'block';

export interface GateResult {
  verdict: GateVerdict;
  action: 'ship' | 'send_to_judge' | 'abstain';
  sentences: SentenceCheck[];
  reasons: string[];
}

export function buildClaimIndex(ledger: ScoredClaim[]): Map<string, ScoredClaim> {
  const index = new Map<string, ScoredClaim>();
  for (const c of ledger) index.set(c.skill.toLowerCase(), c);
  return index;
}

function claimCorpus(c: ScoredClaim): string {
  return [c.text, c.skill, c.category, ...c.evidence.map((e) => e.excerpt ?? '')].join(' ');
}

const truncate = (s: string, n = 60): string => (s.length > n ? s.slice(0, n) + '…' : s);

export function checkAnswer(answer: DraftAnswer, ledger: ScoredClaim[]): GateResult {
  const index = buildClaimIndex(ledger);
  const reasons: string[] = [];

  const sentences: SentenceCheck[] = answer.sentences.map((s) => {
    const resolved: string[] = [];
    const unresolved: string[] = [];
    for (const cit of s.citations) {
      if (index.has(cit.toLowerCase())) resolved.push(cit);
      else unresolved.push(cit);
    }

    // What specifics is this sentence ALLOWED to use? Only those in the cited evidence.
    const grounded = groundedTokenSet(
      ...resolved.map((cit) => claimCorpus(index.get(cit.toLowerCase())!)),
    );

    const specifics = extractSpecifics(s.text);
    const ungroundedSpecifics = specifics
      .filter((sp) => !grounded.has(sp.norm))
      .map((sp) => sp.raw);

    let verdict: SentenceVerdict;
    if (unresolved.length > 0 || ungroundedSpecifics.length > 0) {
      verdict = 'block';
      if (unresolved.length > 0) {
        reasons.push(`Unresolved citation(s) [${unresolved.join(', ')}] in: "${truncate(s.text)}"`);
      }
      if (ungroundedSpecifics.length > 0) {
        reasons.push(
          `Ungrounded specific(s) [${ungroundedSpecifics.join(', ')}] not found in cited evidence: "${truncate(s.text)}"`,
        );
      }
    } else if (specifics.length > 0 || resolved.length > 0) {
      // Survived deterministic checks but still asserts something -> the judge must confirm
      // the evidence SEMANTICALLY supports it (tier 3).
      verdict = 'needs_entailment';
    } else {
      // No specifics, no citations -> pure connective prose, nothing to fabricate.
      verdict = 'clean';
    }

    return { text: s.text, verdict, resolved, unresolved, ungroundedSpecifics };
  });

  let verdict: GateVerdict;
  let action: GateResult['action'];
  if (sentences.some((s) => s.verdict === 'block')) {
    verdict = 'block';
    action = 'abstain';
  } else if (sentences.some((s) => s.verdict === 'needs_entailment')) {
    verdict = 'needs_entailment';
    action = 'send_to_judge';
  } else {
    verdict = 'pass';
    action = 'ship';
  }

  return { verdict, action, sentences, reasons };
}
