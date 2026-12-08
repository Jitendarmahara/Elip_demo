// Entailment judge agent (tier 3 of the trust gate). Given ONE sentence and the evidence
// excerpts it cites, decide whether the evidence genuinely SUPPORTS the sentence. This is
// the layer that catches semantic/entity fabrication the deterministic gate defers — e.g. a
// sentence naming "Kafka" when no evidence mentions it. It is deliberately CONSERVATIVE:
// over-abstaining is acceptable, letting a fabrication through is not.

import { LlmAgent } from './Agent';
import type { JudgeRequest, JudgeVerdict } from './contracts';

export class JudgeAgent extends LlmAgent<JudgeRequest, JudgeVerdict> {
  readonly name = 'judge';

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
      `Sentence:\n${input.sentence}`,
      '',
      `Evidence excerpts:\n${evidence}`,
      '',
      'Does the evidence support the sentence? Reply with the JSON verdict.',
    ].join('\n');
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
