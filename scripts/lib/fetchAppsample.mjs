const PRIMARY = 'https://game-data.lemonapi.com/gim/markers_all.v5.json';
const BACKUP = 'https://game-data.b-cdn.net/gim/markers_all.v5.json';

/**
 * Fetch and decode appsample's compact marker dataset (all maps in one file).
 * @returns {Promise<Array<{id:number,type:string,mid:number,level:number,lng:number,lat:number,meta:string|undefined}>>}
 */
export async function fetchAppsampleMarkers() {
  let payload;
  try {
    payload = await fetchJson(PRIMARY);
  } catch (primaryErr) {
    try {
      payload = await fetchJson(BACKUP);
    } catch (backupErr) {
      throw new Error(
        `Appsample fetch failed: both primary (${primaryErr.message}) and backup (${backupErr.message}) failed`,
        { cause: backupErr }
      );
    }
  }
  return decode(payload);
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

function decode(payload) {
  const headers = payload.headers ?? ['id', 'type', 'mid', 'level', 'lng', 'lat', 'meta'];
  return (payload.data ?? []).map((row) => {
    const obj = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = row[i];
    }
    return obj;
  });
}
