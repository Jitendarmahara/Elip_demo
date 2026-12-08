// The grounding gate: deterministic tiers 1 + 2. Each sentence carries citations (ledger
// keys); the gate blocks ungrounded specifics and uncited factual claims, and defers the
// remaining semantic cases to the LLM entailment judge (tier 3). All ledger text is treated
// as untrusted data: it can widen what the candidate may say, never instruct the gate.

import type { ScoredClaim } from '../domain/types';
import { extractSpecifics, groundedTokenSet, assertsExperience } from './specifics';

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

// The text a specific is grounded against — and the exact corpus handed to the judge, so
// the two tiers agree on what "the evidence" is.
export function claimCorpus(c: ScoredClaim): string {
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

    // Only specifics present in the cited evidence are allowed.
    const grounded = groundedTokenSet(
      ...resolved.map((cit) => claimCorpus(index.get(cit.toLowerCase())!)),
    );

    const specifics = extractSpecifics(s.text);
    const ungroundedSpecifics = specifics.filter((sp) => !grounded.has(sp.norm)).map((sp) => sp.raw);

    // A factual experience claim with no citation has nothing grounding it — block it rather
    // than ship a token-free brag unjudged.
    const uncitedFactual = resolved.length === 0 && specifics.length === 0 && assertsExperience(s.text);

    let verdict: SentenceVerdict;
    if (unresolved.length > 0 || ungroundedSpecifics.length > 0 || uncitedFactual) {
      verdict = 'block';
      if (unresolved.length > 0) {
        reasons.push(`Unresolved citation(s) [${unresolved.join(', ')}] in: "${truncate(s.text)}"`);
      }
      if (ungroundedSpecifics.length > 0) {
        reasons.push(
          `Ungrounded specific(s) [${ungroundedSpecifics.join(', ')}] not found in cited evidence: "${truncate(s.text)}"`,
        );
      }
      if (uncitedFactual) {
        reasons.push(`Factual/experience claim with no citation to ground it: "${truncate(s.text)}"`);
      }
    } else if (specifics.length > 0 || resolved.length > 0) {
      verdict = 'needs_entailment';
    } else {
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
