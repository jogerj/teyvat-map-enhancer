import { describe, it, expect } from 'vitest';
import { extractPointIdFromUrl } from '../userscript/lib/point-id.mjs';

describe('extractPointIdFromUrl', () => {
  it('returns null for non-string / empty input', () => {
    expect(extractPointIdFromUrl(null)).toBeNull();
    expect(extractPointIdFromUrl('')).toBeNull();
    expect(extractPointIdFromUrl(undefined)).toBeNull();
  });

  it('returns null for unrelated URLs', () => {
    expect(extractPointIdFromUrl('https://example.com/foo?point_id=1')).toBeNull();
    expect(extractPointIdFromUrl('/v1/map/label/tree?map_id=2')).toBeNull();
  });

  it('extracts point_id from the v1 point/info endpoint (relative URL)', () => {
    expect(
      extractPointIdFromUrl(
        '/common/map_user/ys_obc/v1/map/point/info?map_id=2&point_id=98170&app_sn=ys_obc&lang=en-us'
      )
    ).toBe(98170);
  });

  it('extracts point_id from the v1 point/info endpoint (absolute URL)', () => {
    expect(
      extractPointIdFromUrl(
        'https://sg-public-api-static.hoyolab.com/common/map_user/ys_obc/v1/map/point/info?map_id=2&point_id=58&app_sn=ys_obc'
      )
    ).toBe(58);
  });

  it('also matches the v2/v3 point/info endpoints if hoyo bumps versions', () => {
    expect(extractPointIdFromUrl('/common/map_user/ys_obc/v2/map/point/info?point_id=42')).toBe(42);
    expect(extractPointIdFromUrl('/common/map_user/ys_obc/v3/map/point/info?point_id=42')).toBe(42);
  });

  it('returns null when point_id is missing or non-numeric', () => {
    expect(extractPointIdFromUrl('/common/map_user/ys_obc/v1/map/point/info?map_id=2')).toBeNull();
    expect(
      extractPointIdFromUrl('/common/map_user/ys_obc/v1/map/point/info?point_id=abc')
    ).toBeNull();
  });

  it('ignores other endpoints that happen to mention point_id', () => {
    // /point/list (the bulk fetch) should NOT match; only /point/info opens a popup
    expect(extractPointIdFromUrl('/common/map_user/ys_obc/v1/map/point/list?map_id=2')).toBeNull();
  });
});
