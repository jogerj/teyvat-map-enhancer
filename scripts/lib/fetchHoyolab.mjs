const HOYO_HOST = 'https://sg-public-api-static.hoyolab.com';

/**
 * Fetch all marker points for a HoYoLab map.
 * @param {number} mapId — HoYoLab map id (2 = Teyvat).
 * @returns {Promise<Array<{id:number,label_id:number,x_pos:number,y_pos:number,area_id:number,z_level:number}>>}
 */
export async function fetchHoyolabPoints(mapId) {
  const url = `${HOYO_HOST}/common/map_user/ys_obc/v1/map/point/list?map_id=${mapId}&app_sn=ys_obc&lang=en-us`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HoYoLab points fetch failed: HTTP ${res.status} ${res.statusText}`);
  }
  const body = await res.json();
  if (body.retcode !== 0) {
    throw new Error(`HoYoLab returned retcode ${body.retcode}: ${body.message ?? '(no message)'}`);
  }
  return body.data?.point_list ?? [];
}

/**
 * Fetch the category tree for a HoYoLab map. Returned tree has top-level groups containing
 * leaf labels; we flatten to a Map<label_id, {name, parent_name}> for diagnostics.
 */
export async function fetchHoyolabLabelTree(mapId) {
  const url = `${HOYO_HOST}/common/map_user/ys_obc/v2/map/label/tree?map_id=${mapId}&app_sn=ys_obc&lang=en-us`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HoYoLab labels fetch failed: HTTP ${res.status} ${res.statusText}`);
  }
  const body = await res.json();
  if (body.retcode !== 0) {
    throw new Error(`HoYoLab returned retcode ${body.retcode}: ${body.message ?? '(no message)'}`);
  }
  const out = new Map();
  for (const group of body.data?.tree ?? []) {
    for (const leaf of group.children ?? []) {
      out.set(leaf.id, { name: leaf.name, parent: group.name, groupId: group.id });
    }
  }
  return out;
}
