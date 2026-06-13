const COMMENTS_HOST = 'https://cache-v2.lemonapi.com';

/**
 * Fetch a page of comments for an appsample marker.
 *
 * Endpoint: `https://cache-v2.lemonapi.com/comments/v2?app=gim&collection=<type>&docId=<id>&...`
 * No auth required; CORS-permissive. Single retry on failure to ride out blips,
 * with a 1s backoff. Returns an empty array if the response shape is unexpected
 * — caller renders the empty state.
 *
 * @param {{type:string, appsampleId:number, page?:number, pageSize?:number}} args
 * @returns {Promise<Array<{aname:string,content:string,vote:number,time:string,image?:string,trans?:object,lang?:string}>>}
 */
export async function fetchComments({ type, appsampleId, page = 1, pageSize = 50 }) {
  const url = `${COMMENTS_HOST}/comments/v2?app=gim&collection=${encodeURIComponent(type)}&docId=${appsampleId}&page=${page}&pageSize=${pageSize}&ttl=300&sort=`;
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const body = await res.json();
      return body?.data?.comments ?? [];
    } catch (err) {
      lastErr = err;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }
  throw lastErr;
}
