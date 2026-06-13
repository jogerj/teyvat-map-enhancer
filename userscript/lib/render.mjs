const APPSAMPLE_CDN = 'https://game-cdn.appsample.com';
const APPSAMPLE_MAP = 'https://genshin-impact-map.appsample.com';

/**
 * Render the full overlay into `host`. The header is a clickable link to the
 * marker's appsample page; below it are the comments (or an empty / error pill).
 *
 * @param {Element} host
 * @param {{ comments?: Array, error?: boolean, onRetry?: () => void,
 *           appsampleId?: number, type?: string, mid?: number }} state
 */
export function renderPanel(host, state) {
  const { comments, error, onRetry, appsampleId, type, mid } = state;
  host.innerHTML = '';
  const count = comments?.length ?? 0;
  if (appsampleId != null && type) {
    host.appendChild(headingLinkEl({ appsampleId, type, mid: mid ?? 2, count }));
  }
  if (error) {
    host.appendChild(errorPill(onRetry));
  } else if (!comments || comments.length === 0) {
    host.appendChild(emptyPill());
  } else {
    const sorted = [...comments].sort((a, b) => (b.vote ?? 0) - (a.vote ?? 0));
    for (const c of sorted) {
      host.appendChild(commentEl(c));
    }
  }
}

function headingLinkEl({ appsampleId, type, mid, count }) {
  const a = document.createElement('a');
  a.className = 'appsample-heading';
  a.setAttribute(
    'href',
    `${APPSAMPLE_MAP}/?type=${encodeURIComponent(type)}&id=${appsampleId}&mid=${mid}`
  );
  a.setAttribute('target', '_blank');
  a.setAttribute('rel', 'noopener noreferrer');
  a.textContent = `Community notes (${count}) ↗`;
  return a;
}

function commentEl(c) {
  const el = document.createElement('article');
  el.className = 'appsample-comment';

  const meta = document.createElement('div');
  meta.className = 'appsample-comment__meta';
  meta.textContent = `${c.aname ?? '?'} · ${c.vote ?? 0}↑ · ${formatTime(c.time)}`;
  el.appendChild(meta);

  const body = document.createElement('p');
  body.className = 'appsample-comment__content';
  body.textContent = c.content ?? '';
  el.appendChild(body);

  if (c.image) {
    const img = document.createElement('img');
    img.setAttribute('src', `${APPSAMPLE_CDN}${c.image}`);
    img.setAttribute('loading', 'lazy');
    img.setAttribute('decoding', 'async');
    img.addEventListener('error', () => {
      img.style.display = 'none';
    });
    el.appendChild(img);
  }
  return el;
}

function formatTime(iso) {
  if (!iso) {
    return '';
  }
  try {
    return new Date(iso).toLocaleDateString();
  } catch {
    return iso;
  }
}

function emptyPill() {
  const p = document.createElement('div');
  p.className = 'appsample-pill';
  p.textContent = 'No community notes for this point';
  return p;
}

function errorPill(onRetry) {
  const pill = document.createElement('div');
  pill.className = 'appsample-pill appsample-pill--error';
  pill.textContent = 'Could not load community notes. ';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Retry';
  btn.addEventListener('click', () => onRetry?.());
  pill.appendChild(btn);
  return pill;
}

// ---- Granular helpers retained for unit tests / backwards compat ---------

/**
 * Render only the comments list (no heading link).
 * @param {Element} host
 * @param {Array} comments
 */
export function renderComments(host, comments) {
  host.innerHTML = '';
  const wrap = document.createElement('section');
  wrap.className = 'appsample-comments';
  const heading = document.createElement('h4');
  heading.textContent = `Community notes (${comments.length})`;
  wrap.appendChild(heading);
  const sorted = [...comments].sort((a, b) => (b.vote ?? 0) - (a.vote ?? 0));
  for (const c of sorted) {
    wrap.appendChild(commentEl(c));
  }
  host.appendChild(wrap);
}

export function renderEmptyState(host) {
  host.innerHTML = '';
  host.appendChild(emptyPill());
}

export function renderError(host, onRetry) {
  host.innerHTML = '';
  host.appendChild(errorPill(onRetry));
}
