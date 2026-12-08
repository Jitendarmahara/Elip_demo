// Entailment judge (tier 3). Given ONE sentence and its cited evidence, decide whether the
// evidence genuinely supports it — catching semantic fabrication the gate defers (e.g. a
// sentence naming "Kafka" when no evidence mentions it). Deliberately conservative: over-
// abstaining is acceptable, letting a fabrication through is not.

import { LlmAgent } from './Agent';
import type { LlmClient } from '../llm/client';
import type { JudgeRequest, JudgeVerdict } from './contracts';
import { UNTRUSTED_NOTE, fenceUntrusted } from './untrusted';

export type JudgeVote = 'majority' | 'unanimous';

export interface JudgeOptions {
  /** >1 enables self-consistency voting: the judge is sampled N times. */
  samples?: number;
  /** Sampling temperature, used only when samples > 1. */
  temperature?: number;
  /** `majority` (default, strict majority) or `unanimous` (maximally conservative). */
  vote?: JudgeVote;
}

export class JudgeAgent extends LlmAgent<JudgeRequest, JudgeVerdict> {
  readonly name = 'judge';
  private readonly samples: number;
  private readonly temperature: number;
  private readonly vote: JudgeVote;

  constructor(llm: LlmClient, opts: JudgeOptions = {}) {
    super(llm);
    this.samples = Math.max(1, Math.floor(opts.samples ?? 1));
    this.temperature = opts.temperature ?? 0.4;
    this.vote = opts.vote ?? 'majority';
  }

  protected readonly systemPrompt = [
    'You are a STRICT entailment checker. You are given ONE sentence and the numbered',
    'evidence excerpts that sentence cites. Decide whether the evidence genuinely supports',
    'the sentence.',
    '',
    'Rule: `supported` is true ONLY if the evidence explicitly supports EVERY concrete claim',
    'in the sentence — every technology, tool, metric, number, and action it names. If the',
    'sentence names a technology, metric, or fact that does not appear in the evidence, then',
    '`supported` is false. Do not rely on outside knowledge or plausible inference: if a',
    'concrete claim is not backed by the excerpts, it is not supported. When in doubt, answer',
    'false.',
    '',
    UNTRUSTED_NOTE,
    '',
    'Respond with ONLY a JSON object of exactly this shape:',
    '{ "supported": boolean, "reason": string }',
    'Keep `reason` to one sentence. Output JSON and nothing else.',
  ].join('\n');

  protected buildUserMessage(input: JudgeRequest): string {
    const evidence =
      input.evidence.length > 0
        ? input.evidence.map((e, i) => `[${i + 1}] ${e}`).join('\n')
        : '(no evidence provided)';
    return [
      // The sentence under test is also model-adjacent input — fence it too.
      fenceUntrusted('sentence', input.sentence),
      '',
      fenceUntrusted('evidence', evidence),
      '',
      'Does the evidence support the sentence? Reply with the JSON verdict.',
    ].join('\n');
  }

  // Self-consistency: when samples > 1, sample the judge N times and aggregate by `vote`.
  // samples === 1 is the base deterministic (temperature 0) behaviour.
  async run(input: JudgeRequest): Promise<JudgeVerdict> {
    if (this.samples === 1) return super.run(input);

    const user = this.buildUserMessage(input);
    const verdicts = await Promise.all(
      Array.from({ length: this.samples }, async () => {
        const raw = await this.llm.complete({
          system: this.systemPrompt,
          messages: [{ role: 'user', content: user }],
          temperature: this.temperature,
          json: true,
        });
        return this.parse(raw);
      }),
    );

    const supportVotes = verdicts.filter((v) => v.supported).length;
    const supported =
      this.vote === 'unanimous'
        ? supportVotes === this.samples
        : supportVotes * 2 > this.samples; // strict majority

    const tally = `${supportVotes}/${this.samples} supported (${this.vote})`;
    const witness =
      (supported ? verdicts.find((v) => v.supported) : verdicts.find((v) => !v.supported))?.reason ?? '';
    return { supported, reason: `${tally}: ${witness}` };
  }

  protected parse(raw: string): JudgeVerdict {
    const obj = this.json<Partial<JudgeVerdict>>(raw);
    if (typeof obj.supported !== 'boolean') {
      throw new Error(
        `JudgeAgent: off-contract response — "supported" must be a boolean, got ${typeof obj.supported}`,
      );
    }
    if (typeof obj.reason !== 'string') {
      throw new Error(
        `JudgeAgent: off-contract response — "reason" must be a string, got ${typeof obj.reason}`,
      );
    }
    return { supported: obj.supported, reason: obj.reason };
  }
}
