// Repair / abstain agents. Both are re-checked downstream by the same gate + judge, so
// neither can ship a fabrication:
//   AbstainRepairAgent  (default) — always abstains and asks the candidate one targeted
//       question. For a question whose premise isn't supported, salvaging scraps would dodge
//       it, so we don't.
//   RevisionRepairAgent (opt-in LLM) — attempts one conservative rewrite dropping every
//       ungrounded specific, or abstains. The rewrite is re-gated and re-judged.

import { LlmAgent } from './Agent';
import type { LlmClient } from '../llm/client';
import type { RepairAgent, RepairRequest, RepairOutcome } from './contracts';
import type { DraftAnswer, AnswerSentence } from '../grounding/gate';
import type { ScoredClaim } from '../domain/types';
import { UNTRUSTED_NOTE, fenceUntrusted } from './untrusted';

function ungroundedFrom(input: RepairRequest): string[] {
  return [...new Set(input.blocked.flatMap((s) => s.ungroundedSpecifics))];
}

function abstainAsk(input: RepairRequest): string {
  const ungrounded = ungroundedFrom(input);
  const detail = ungrounded.length
    ? `I could not verify these specifics against your evidence: ${ungrounded.join(', ')}.`
    : 'I could not fully verify this answer against your evidence.';
  return `${detail} Point me to evidence that backs it (a repo, commit, or live link), or tell me what you'd like to claim and I'll ground it.`;
}

export class AbstainRepairAgent implements RepairAgent {
  readonly name = 'repair-abstain';

  async run(input: RepairRequest): Promise<RepairOutcome> {
    return { action: 'abstain', ask: abstainAsk(input) };
  }
}

/** Opt-in LLM reviser. Output stays grounded because the orchestrator re-checks it. */
export class RevisionRepairAgent
  extends LlmAgent<RepairRequest, RepairOutcome>
  implements RepairAgent
{
  readonly name = 'repair-revise';

  protected readonly systemPrompt = [
    'You REPAIR a job-application answer that failed a grounding check. Some sentences made',
    'claims the verified evidence does not support. Your job is to produce a more',
    'conservative answer that an employer can trust.',
    '',
    'Rules — follow them exactly:',
    '1. Use ONLY the claims provided. Drop EVERY specific (number, metric, percentage, date,',
    '   named technology/tool/framework/language/product) that is not present in a cited',
    "   claim's text or evidence. Do not rephrase a fabrication into a vaguer fabrication.",
    '2. Keep only what the claims genuinely support. Prefer saying less.',
    '3. If — after removing the unsupported parts — the claims cannot honestly answer the',
    '   QUESTION that was actually asked, do NOT pad with generic filler. Abstain instead.',
    '4. Output ONLY a JSON object of exactly this shape:',
    '   {"abstain": boolean, "ask": string, "sentences": [{"text": string, "citations": string[]}]}',
    '   - To answer: set "abstain" false and provide grounded "sentences"; each factual',
    '     sentence cites the exact "skill" key(s) it relies on. "ask" may be empty.',
    '   - To abstain: set "abstain" true and put ONE targeted question to the candidate in',
    '     "ask" (what evidence would let them make the claim). "sentences" may be empty.',
    '',
    UNTRUSTED_NOTE,
    '',
    'Return only the JSON object described above.',
  ].join('\n');

  protected buildUserMessage(input: RepairRequest): string {
    const citable = input.ledger.filter((c: ScoredClaim) => c.displayStatus !== 'unverifiable');
    const claimsBlock =
      citable.length === 0
        ? '(no citable claims — you must abstain)'
        : citable
            .map((c) => {
              const excerpts = c.evidence
                .map((e) => e.excerpt?.trim())
                .filter((x): x is string => !!x);
              const evLines = excerpts.length
                ? excerpts.map((x) => `    - evidence: ${x}`).join('\n')
                : '    - evidence: (none)';
              return [`- skill: ${c.skill}`, `  text: ${c.text}`, evLines].join('\n');
            })
            .join('\n');

    const rejected = input.blocked.map((s) => `- "${s.text}"`).join('\n') || '(none)';
    const ungrounded = ungroundedFrom(input);

    return [
      `QUESTION:\n${input.question}`,
      '',
      'SENTENCES THAT FAILED THE GROUNDING CHECK:',
      fenceUntrusted('rejected sentences', rejected),
      ungrounded.length
        ? `\nUNGROUNDED SPECIFICS TO REMOVE: ${ungrounded.join(', ')}`
        : '',
      '',
      'CLAIMS YOU MAY USE (cite the exact "skill" key; use ONLY specifics that appear here):',
      fenceUntrusted('claims', claimsBlock),
      '',
      'Repair or abstain now as the JSON object described in your instructions.',
    ].join('\n');
  }

  protected parse(raw: string, input: RepairRequest): RepairOutcome {
    const parsed = this.json<unknown>(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('RevisionRepairAgent: expected a JSON object');
    }
    const obj = parsed as { abstain?: unknown; ask?: unknown; sentences?: unknown };

    const sentencesRaw = Array.isArray(obj.sentences) ? obj.sentences : [];
    const sentences: AnswerSentence[] = sentencesRaw.map((s, i) => {
      if (typeof s !== 'object' || s === null) {
        throw new Error(`RevisionRepairAgent: sentence[${i}] must be an object`);
      }
      const { text, citations } = s as { text?: unknown; citations?: unknown };
      if (typeof text !== 'string') {
        throw new Error(`RevisionRepairAgent: sentence[${i}].text must be a string`);
      }
      if (!Array.isArray(citations) || !citations.every((c) => typeof c === 'string')) {
        throw new Error(`RevisionRepairAgent: sentence[${i}].citations must be string[]`);
      }
      return { text, citations: citations as string[] };
    });

    // Abstain when asked to, or when the rewrite produced no grounded content.
    const factual = sentences.filter((s) => s.citations.length > 0);
    if (obj.abstain === true || factual.length === 0) {
      const ask = typeof obj.ask === 'string' && obj.ask.trim() ? obj.ask.trim() : abstainAsk(input);
      return { action: 'abstain', ask };
    }

    const answer: DraftAnswer = { question: input.question, sentences };
    return { action: 'revised', answer };
  }
}
