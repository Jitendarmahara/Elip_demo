// Provider-agnostic LLM client. DeepSeek is OpenAI-compatible, but nothing above this file
// knows that — agents depend on the LlmClient interface, so the provider is swappable and
// agents are unit-testable with a fake.

export type LlmRole = 'system' | 'user' | 'assistant';

export interface LlmMessage {
  role: LlmRole;
  content: string;
}

export interface LlmRequest {
  system?: string;
  messages: LlmMessage[];
  temperature?: number; // default 0 — reproducible outputs for a trust product
  maxTokens?: number;
  json?: boolean;
}

export interface LlmClient {
  readonly model: string;
  complete(req: LlmRequest): Promise<string>;
}

export interface DeepSeekConfig {
  apiKey: string;
  baseUrl?: string;
  model?: string;
}

function backoff(attempt: number): Promise<void> {
  return new Promise((r) => setTimeout(r, 400 * 2 ** (attempt - 1)));
}

export class DeepSeekClient implements LlmClient {
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(cfg: DeepSeekConfig) {
    if (!cfg.apiKey) throw new Error('DeepSeekClient: missing apiKey');
    this.apiKey = cfg.apiKey;
    this.baseUrl = (cfg.baseUrl ?? 'https://api.deepseek.com').replace(/\/$/, '');
    this.model = cfg.model ?? 'deepseek-chat';
  }

  async complete(req: LlmRequest): Promise<string> {
    const messages: LlmMessage[] = [
      ...(req.system ? [{ role: 'system' as const, content: req.system }] : []),
      ...req.messages,
    ];
    const body = {
      model: this.model,
      messages,
      temperature: req.temperature ?? 0,
      max_tokens: req.maxTokens ?? 2048,
      ...(req.json ? { response_format: { type: 'json_object' } } : {}),
    };

    // Bounded retry: only transient failures (429/5xx, retryable network errors) are retried.
    // A non-transient status (401/403/400) and a request timeout fail fast.
    const maxAttempts = 3;
    let lastErr: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let res: Response | undefined;
      try {
        res = await fetch(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(60_000),
        });
      } catch (e) {
        lastErr = e;
        const isTimeout = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
        if (isTimeout || attempt === maxAttempts) throw e;
        await backoff(attempt);
        continue;
      }

      if (res.ok) {
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        return data.choices?.[0]?.message?.content ?? '';
      }

      const transient = res.status === 429 || res.status >= 500;
      const detail = await res.text().catch(() => '');
      lastErr = new Error(`LLM request failed: ${res.status} ${detail}`);
      if (!transient || attempt === maxAttempts) throw lastErr;
      await backoff(attempt);
    }
    throw lastErr instanceof Error ? lastErr : new Error('LLM request failed');
  }
}

/** Deterministic test double — scripts the response from the request. */
export class FakeLlmClient implements LlmClient {
  readonly model = 'fake';
  constructor(private readonly script: (req: LlmRequest) => string) {}
  async complete(req: LlmRequest): Promise<string> {
    return this.script(req);
  }
}

/** Tolerant JSON extraction: handles ```json fences and surrounding prose. */
export function parseJson<T>(raw: string): T {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced?.[1] ?? raw).trim();
  const start = candidate.search(/[[{]/);
  const slice = start >= 0 ? candidate.slice(start) : candidate;
  return JSON.parse(slice) as T;
}
