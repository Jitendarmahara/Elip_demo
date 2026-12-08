import { describe, it, expect, vi, afterEach } from 'vitest';
import { DeepSeekClient } from '../client';

const ok = (content: string) => ({
  ok: true,
  status: 200,
  json: async () => ({ choices: [{ message: { content } }] }),
});
const fail = (status: number, body = '') => ({ ok: false, status, text: async () => body });

const client = () => new DeepSeekClient({ apiKey: 'k', baseUrl: 'https://example.test' });
const req = { messages: [{ role: 'user' as const, content: 'hi' }] };

afterEach(() => vi.restoreAllMocks());

describe('DeepSeekClient retry policy', () => {
  it('returns content on success (single call)', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(ok('pong'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(client().complete(req)).resolves.toBe('pong');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('FAILS FAST on a non-transient status (401) — no retry', async () => {
    const fetchMock = vi.fn().mockResolvedValue(fail(401, 'bad key'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(client().complete(req)).rejects.toThrow(/401/);
    expect(fetchMock).toHaveBeenCalledTimes(1); // the bug being guarded: must NOT be 3
  });

  it('RETRIES a transient 503 then succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(fail(503, 'busy'))
      .mockResolvedValueOnce(ok('recovered'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(client().complete(req)).resolves.toBe('recovered');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries 429 up to the cap then throws', async () => {
    const fetchMock = vi.fn().mockResolvedValue(fail(429, 'slow down'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(client().complete(req)).rejects.toThrow(/429/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does NOT retry a request timeout (hung endpoint)', async () => {
    const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    const fetchMock = vi.fn().mockRejectedValue(timeout);
    vi.stubGlobal('fetch', fetchMock);
    await expect(client().complete(req)).rejects.toThrow(/timed out/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
