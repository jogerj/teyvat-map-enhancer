// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import {
  renderComments,
  renderEmptyState,
  renderError,
  renderPanel,
} from '../userscript/lib/render.mjs';

const sampleComments = [
  {
    aname: 'P.',
    content: 'Have you heard?',
    vote: 325,
    time: '2022-09-30T13:12:49.523Z',
    image: '/gim/comments/o3/2597/foo.jpeg',
    trans: { ru: 'A?', es: 'B?', pt: 'C?' },
    lang: 'en',
  },
  { aname: 'Y.', content: 'ad astra', vote: 80, time: '2022-10-02T08:50:35.558Z' },
];

describe('renderComments', () => {
  let host;
  beforeEach(() => {
    document.body.innerHTML = '<div id="host"></div>';
    host = document.getElementById('host');
  });

  it('renders one block per comment with author, vote, content', () => {
    renderComments(host, sampleComments);
    const items = host.querySelectorAll('.appsample-comment');
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain('P.');
    expect(items[0].textContent).toContain('325');
    expect(items[0].textContent).toContain('Have you heard?');
  });

  it('renders an image with the appsample CDN prefix when image is present', () => {
    renderComments(host, sampleComments);
    const img = host.querySelector('.appsample-comment img');
    expect(img.getAttribute('src')).toBe(
      'https://game-cdn.appsample.com/gim/comments/o3/2597/foo.jpeg'
    );
    expect(img.getAttribute('loading')).toBe('lazy');
  });

  it('omits image element when comment has no image', () => {
    renderComments(host, sampleComments);
    const items = host.querySelectorAll('.appsample-comment');
    expect(items[1].querySelector('img')).toBeNull();
  });

  it('sorts by vote descending', () => {
    renderComments(host, [
      { aname: 'A', content: 'low', vote: 1 },
      { aname: 'B', content: 'high', vote: 99 },
    ]);
    const items = [...host.querySelectorAll('.appsample-comment')];
    expect(items[0].textContent).toContain('high');
    expect(items[1].textContent).toContain('low');
  });
});

describe('renderEmptyState', () => {
  it('renders a no-notes pill', () => {
    document.body.innerHTML = '<div id="h"></div>';
    const host = document.getElementById('h');
    renderEmptyState(host);
    expect(host.textContent).toMatch(/no community notes/i);
  });
});

describe('renderError', () => {
  it('renders a retryable error pill with provided handler', () => {
    document.body.innerHTML = '<div id="h"></div>';
    const host = document.getElementById('h');
    let retried = 0;
    renderError(host, () => {
      retried++;
    });
    host.querySelector('button').click();
    expect(retried).toBe(1);
  });
});

describe('renderPanel', () => {
  let host;
  beforeEach(() => {
    document.body.innerHTML = '<div id="host"></div>';
    host = document.getElementById('host');
  });

  it('renders the heading as a clickable link to appsample, with count', () => {
    renderPanel(host, {
      comments: [{ aname: 'A', content: 'x', vote: 1 }],
      appsampleId: 50847,
      type: 'o44',
      mid: 2,
    });
    const heading = host.firstElementChild;
    expect(heading.tagName).toBe('A');
    expect(heading.classList.contains('appsample-heading')).toBe(true);
    expect(heading.getAttribute('href')).toBe(
      'https://genshin-impact-map.appsample.com/?type=o44&id=50847&mid=2'
    );
    expect(heading.getAttribute('target')).toBe('_blank');
    expect(heading.textContent).toMatch(/Community notes \(1\)/);
  });

  it('shows count=0 in the heading when comments is empty', () => {
    renderPanel(host, { comments: [], appsampleId: 1, type: 'o3' });
    const heading = host.firstElementChild;
    expect(heading.tagName).toBe('A');
    expect(heading.textContent).toMatch(/Community notes \(0\)/);
    // Empty pill is shown below the heading
    expect(host.children[1].classList.contains('appsample-pill')).toBe(true);
  });

  it('omits the heading when appsampleId is missing (no match-table entry)', () => {
    renderPanel(host, { comments: [] });
    expect(host.querySelector('.appsample-heading')).toBeNull();
    expect(host.firstElementChild.classList.contains('appsample-pill')).toBe(true);
  });

  it('renders comment articles directly below the heading', () => {
    renderPanel(host, {
      comments: [
        { aname: 'A', content: 'x', vote: 1 },
        { aname: 'B', content: 'y', vote: 2 },
      ],
      appsampleId: 1,
      type: 'o3',
    });
    expect(host.children[0].classList.contains('appsample-heading')).toBe(true);
    expect(host.children[1].classList.contains('appsample-comment')).toBe(true);
    expect(host.children[2].classList.contains('appsample-comment')).toBe(true);
  });

  it('renders the error pill with retry below the heading when error=true', () => {
    let retried = 0;
    renderPanel(host, { error: true, onRetry: () => retried++, appsampleId: 1, type: 'o3' });
    expect(host.firstElementChild.classList.contains('appsample-heading')).toBe(true);
    host.querySelector('button').click();
    expect(retried).toBe(1);
  });
});
