import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchHoyolabPoints } from '../scripts/lib/fetchHoyolab.mjs';

describe('fetchHoyolabPoints', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('fetches from sg-public-api-static for the given map_id and returns point_list', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        retcode: 0,
        data: { point_list: [{ id: 1, label_id: 2, x_pos: 0, y_pos: 0 }] },
      }),
    });
    const points = await fetchHoyolabPoints(2);
    expect(points).toEqual([{ id: 1, label_id: 2, x_pos: 0, y_pos: 0 }]);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://sg-public-api-static.hoyolab.com/common/map_user/ys_obc/v1/map/point/list?map_id=2&app_sn=ys_obc&lang=en-us'
    );
  });

  it('throws on non-2xx', async () => {
    globalThis.fetch.mockResolvedValueOnce({ ok: false, status: 503, statusText: 'unavail' });
    await expect(fetchHoyolabPoints(2)).rejects.toThrow(/503/);
  });

  it('throws on retcode != 0', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ retcode: 1001, message: 'bad' }),
    });
    await expect(fetchHoyolabPoints(2)).rejects.toThrow(/retcode 1001/);
  });
});
