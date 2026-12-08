// Provider-agnostic LLM client. DeepSeek is OpenAI-compatible, but nothing above this
// file knows that — agents depend on the LlmClient interface, so the provider is swappable
// and agents are unit-testable with a fake (no network, deterministic, free).

export type LlmRole = 'system' | 'user' | 'assistant';

export interface LlmMessage {
  role: LlmRole;
  content: string;
}

export interface LlmRequest {
  system?: string;
  messages: LlmMessage[];
  temperature?: number; // default 0 — we want reproducible outputs for a trust product
  maxTokens?: number;
  json?: boolean; // ask the provider for a JSON object back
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
      max_tokens: req.maxTokens ?? 1024,
      ...(req.json ? { response_format: { type: 'json_object' } } : {}),
    };

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });

    if (!res.ok) {
      throw new Error(`LLM request failed: ${res.status} ${await res.text().catch(() => '')}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content ?? '';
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
