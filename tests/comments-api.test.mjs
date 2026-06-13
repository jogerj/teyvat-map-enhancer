import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchComments } from '../userscript/lib/comments-api.mjs';

describe('fetchComments', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('builds the right URL and returns the comments array', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: { comments: [{ aname: 'P.', content: 'hi', vote: 5 }] } }),
    });
    const comments = await fetchComments({ type: 'o3', appsampleId: 2597, page: 1, pageSize: 50 });
    expect(comments).toEqual([{ aname: 'P.', content: 'hi', vote: 5 }]);
    const url = globalThis.fetch.mock.calls[0][0];
    expect(url).toBe(
      'https://cache-v2.lemonapi.com/comments/v2?app=gim&collection=o3&docId=2597&page=1&pageSize=50&ttl=300&sort='
    );
  });

  it('retries once on transient error', async () => {
    globalThis.fetch
      .mockRejectedValueOnce(new Error('blip'))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { comments: [] } }) });
    const comments = await fetchComments({ type: 'o3', appsampleId: 1, page: 1, pageSize: 5 });
    expect(comments).toEqual([]);
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  it('throws after second failure', async () => {
    globalThis.fetch.mockRejectedValue(new Error('down'));
    await expect(
      fetchComments({ type: 'o3', appsampleId: 1, page: 1, pageSize: 5 })
    ).rejects.toThrow(/down/);
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });
});
