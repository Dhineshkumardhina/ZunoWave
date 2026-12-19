import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, postJson } from './apiClient';

describe('apiClient.postJson', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns parsed JSON for successful responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true, reply: 'Done' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const res = await postJson<{ prompt: string }, { ok: boolean; reply: string }>(
      '/api/ai/research',
      { prompt: 'hooks' }
    );
    expect(res).toEqual({ ok: true, reply: 'Done' });
  });

  it('throws typed ApiError with sanitized message for HTTP JSON errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'Please provide a research prompt.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    await expect(postJson('/api/ai/research', { prompt: '' })).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      code: 'HTTP_ERROR',
      message: 'Please provide a research prompt.',
    });
  });

  it('redacts sensitive internal server details in error payloads', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ error: 'ECONNREFUSED postgres://admin:secret@localhost:5432' }),
        { status: 502, headers: { 'Content-Type': 'application/json' } }
      )
    );

    await expect(postJson('/api/ai/research', { prompt: 'x' })).rejects.toMatchObject({
      status: 502,
      code: 'HTTP_ERROR',
      message: 'Service temporarily unavailable (502). Please try again.',
    });
  });

  it('handles non-JSON HTTP error responses (e.g. HTML 502 gateway page)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<html><body>502 Bad Gateway</body></html>', {
        status: 502,
        headers: { 'Content-Type': 'text/html' },
      })
    );

    await expect(postJson('/api/ai/research', { prompt: 'x' })).rejects.toMatchObject({
      status: 502,
      code: 'HTTP_ERROR',
      message: 'Service temporarily unavailable (502). Please try again.',
    });
  });

  it('throws INVALID_JSON when a 200 OK response contains non-JSON text', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<html>not json</html>', { status: 200 })
    );

    await expect(postJson('/api/ai/research', { prompt: 'x' })).rejects.toMatchObject({
      status: 200,
      code: 'INVALID_JSON',
    });
  });

  it('throws EMPTY_RESPONSE when a 200 OK response has an empty body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 200 }));

    await expect(postJson('/api/ai/research', { prompt: 'x' })).rejects.toMatchObject({
      status: 200,
      code: 'EMPTY_RESPONSE',
    });
  });

  it('throws NETWORK_ERROR when fetch rejects', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    try {
      await postJson('/api/ai/research', { prompt: 'x' });
      expect.unreachable('Expected postJson to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).code).toBe('NETWORK_ERROR');
      expect((err as ApiError).isNetworkError).toBe(true);
      expect((err as ApiError).status).toBe(0);
    }
  });
});
