import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchAppsampleMarkers } from '../scripts/lib/fetchAppsample.mjs';

describe('fetchAppsampleMarkers', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const compactPayload = {
    code: 0,
    headers: ['id', 'type', 'mid', 'level', 'lng', 'lat', 'meta'],
    data: [
      [2702, 'o6', 2, 6, 0.41704, 0.03911],
      [2847, 'o32', 2, 3, 0.41807, 0.14253, 'i'],
    ],
  };

  it('fetches and decodes the compact-array format into objects', async () => {
    globalThis.fetch.mockResolvedValueOnce({ ok: true, json: async () => compactPayload });
    const markers = await fetchAppsampleMarkers();
    expect(markers).toEqual([
      { id: 2702, type: 'o6', mid: 2, level: 6, lng: 0.41704, lat: 0.03911, meta: undefined },
      { id: 2847, type: 'o32', mid: 2, level: 3, lng: 0.41807, lat: 0.14253, meta: 'i' },
    ]);
  });

  it('falls back to b-cdn on primary failure', async () => {
    globalThis.fetch
      .mockRejectedValueOnce(new Error('primary down'))
      .mockResolvedValueOnce({ ok: true, json: async () => compactPayload });
    const markers = await fetchAppsampleMarkers();
    expect(markers.length).toBe(2);
    expect(globalThis.fetch.mock.calls[0][0]).toContain('game-data.lemonapi.com');
    expect(globalThis.fetch.mock.calls[1][0]).toContain('game-data.b-cdn.net');
  });

  it('throws if both primary and backup fail', async () => {
    globalThis.fetch
      .mockRejectedValueOnce(new Error('primary'))
      .mockRejectedValueOnce(new Error('backup'));
    await expect(fetchAppsampleMarkers()).rejects.toThrow(/both/i);
  });
});
