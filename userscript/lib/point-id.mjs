/**
 * Extract a HoYoLab point id from a request URL.
 *
 * HoYoLab's interactive map fires `GET .../v<N>/map/point/info?point_id=N&...`
 * exactly once when a marker is clicked, just before the popup renders. Hooking
 * XMLHttpRequest.open and feeding every URL through this function is the most
 * stable way to learn which point is opening — `.map-popup` carries no inline
 * id (verified live 2026-05-10).
 *
 * The path matcher allows v1/v2/v3 etc. in case hoyo bumps the API version.
 * Other endpoints that may also carry a `point_id` query parameter (notably
 * `/point/list`) are explicitly excluded — only `/point/info` corresponds to
 * a popup opening.
 *
 * @param {string|null|undefined} url
 * @returns {number|null}
 */
export function extractPointIdFromUrl(url) {
  if (typeof url !== 'string' || !url) return null;
  if (!/\/map_user\/ys_obc\/v\d+\/map\/point\/info(?:\?|$)/.test(url)) return null;
  const m = url.match(/[?&]point_id=(\d+)(?:&|$)/);
  return m ? Number(m[1]) : null;
}
