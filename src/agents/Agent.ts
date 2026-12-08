// The single-responsibility agent contract. Every agent has ONE job: one typed input,
// one typed output. The orchestrator composes them; a deterministic checkpoint validates
// each handoff. An agent never calls another agent.

import type { LlmClient, LlmRequest } from '../llm/client';
import { parseJson } from '../llm/client';

export interface Agent<I, O> {
  readonly name: string;
  run(input: I): Promise<O>;
}

/**
 * Base class for LLM-backed agents. A subclass supplies exactly three things:
 *   - its single-purpose system prompt (its "job description")
 *   - how to turn its typed input into a user message
 *   - how to parse + validate the model's JSON back into its typed output
 * Everything else (temperature 0, JSON mode, parsing) is shared.
 */
export abstract class LlmAgent<I, O> implements Agent<I, O> {
  abstract readonly name: string;
  protected abstract readonly systemPrompt: string;

  constructor(protected readonly llm: LlmClient) {}

  protected abstract buildUserMessage(input: I): string;
  /** Parse + VALIDATE. Throw if the model returned something off-contract. */
  protected abstract parse(raw: string, input: I): O;

  protected requestOverrides(): Partial<LlmRequest> {
    return {};
  }

  async run(input: I): Promise<O> {
    const raw = await this.llm.complete({
      system: this.systemPrompt,
      messages: [{ role: 'user', content: this.buildUserMessage(input) }],
      temperature: 0,
      json: true,
      ...this.requestOverrides(),
    });
    return this.parse(raw, input);
  }

  protected json<T>(raw: string): T {
    return parseJson<T>(raw);
  }
}
