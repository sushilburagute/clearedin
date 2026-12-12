import { createHash } from 'node:crypto';
import { parseHTML } from 'linkedom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExtractedPostSchema } from '@clearedin/contracts';
import type {
  ExtractedPost,
  ExtractionCallbacks,
  PostIdentity,
  VisibilityDecision,
} from '@clearedin/contracts';
import {
  SYNTHETIC_FEED_HTML,
  SYNTHETIC_REPOST_HTML,
} from '@clearedin/test-fixtures/dom';
import {
  createLinkedInAdapter,
  extractPostContent,
  supportsFeedRoute,
} from '../src';
import type { AdapterOptions, ObserverPorts } from '../src';

const hide: VisibilityDecision = {
  action: 'collapse',
  reason: 'category_hidden',
  matchedCategories: ['product_launch'],
};
const localHide: VisibilityDecision = {
  ...hide,
  matchedCategories: ['sponsored'],
};

function harness(
  html = SYNTHETIC_FEED_HTML,
  extra: AdapterOptions = {},
  disclosuresOnly = false,
) {
  vi.useFakeTimers();
  const { document, window } = parseHTML(html);
  const root = document.querySelector('[role="feed"]')! as HTMLElement;
  const post = root.querySelector('article')! as HTMLElement;
  const original = root.innerHTML;
  let mutationCallback: MutationCallback;
  let intersectionCallback: IntersectionObserverCallback;
  const mutationDisconnect = vi.fn();
  const observedTargets = new Set<Element>();
  const intersectionDisconnect = vi.fn(() => observedTargets.clear());
  const observe = vi.fn((target: Element) => observedTargets.add(target));
  const unobserve = vi.fn((target: Element) => observedTargets.delete(target));
  const posts: ExtractedPost[] = [];
  const removed: PostIdentity[] = [];
  const reveal = vi.fn();
  const health: boolean[] = [];
  let currentURL = 'https://www.linkedin.com/feed/';
  let active: Element | null = null;
  Object.defineProperty(document, 'activeElement', {
    get: () => active,
    configurable: true,
  });
  const observers: ObserverPorts = {
    mutation(callback) {
      mutationCallback = callback;
      return { observe: vi.fn(), disconnect: mutationDisconnect };
    },
    intersection(callback, options) {
      expect(options.rootMargin).toMatch(/px 0px$/);
      intersectionCallback = callback;
      return { observe, unobserve, disconnect: intersectionDisconnect };
    },
  };
  const callbacks: ExtractionCallbacks = {
    onPost(value) {
      posts.push(ExtractedPostSchema.parse(value));
    },
    onRemoved(value) {
      removed.push(value);
    },
    onReveal: reveal,
    onHealthChanged(value) {
      health.push(value);
    },
  };
  const adapter = createLinkedInAdapter({
    observers,
    url: () => new URL(currentURL),
    digest: async (input) => createHash('sha256').update(input).digest('hex'),
    ...extra,
  });
  const abort = new AbortController();
  const stop = adapter.observe(root, callbacks, abort.signal, {
    disclosuresOnly,
  });
  function intersectBatch(
    stubs: Array<{ target: Element; isIntersecting: boolean }>,
  ) {
    intersectionCallback(
      stubs as IntersectionObserverEntry[],
      {} as IntersectionObserver,
    );
  }
  function intersect(node = post, isIntersecting = true) {
    intersectBatch([{ target: node, isIntersecting }]);
  }
  function mutate(
    target: Node = post,
    type: MutationRecord['type'] = 'characterData',
    addedNodes: Node[] = [],
    removedNodes: Node[] = [],
  ) {
    mutationCallback(
      [
        {
          target,
          type,
          addedNodes,
          removedNodes,
        } as unknown as MutationRecord,
      ],
      {} as MutationObserver,
    );
  }
  async function flush() {
    await vi.advanceTimersByTimeAsync(40);
  }
  async function start() {
    await flush();
    intersect();
    await flush();
    return posts.at(-1)!.identity;
  }
  return {
    document,
    window,
    root,
    post,
    original,
    adapter,
    abort,
    stop,
    posts,
    removed,
    reveal,
    health,
    observe,
    unobserve,
    observedTargets,
    mutationDisconnect,
    intersectionDisconnect,
    intersect,
    intersectBatch,
    mutate,
    flush,
    start,
    setURL: (url: string) => {
      currentURL = url;
    },
    setFocus: (node: Element | null) => {
      active = node;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('feed extraction', () => {
  it('only supports the HTTPS LinkedIn home feed', () => {
    for (const address of [
      'https://www.linkedin.com/feed/',
      'https://www.linkedin.com/feed/?sort=recent',
      'https://www.linkedin.com/feed',
    ])
      expect(supportsFeedRoute(new URL(address))).toBe(true);
    for (const address of [
      'http://www.linkedin.com/feed/',
      'https://linkedin.com/feed/',
      'https://www.linkedin.com/feeds/',
      'https://www.linkedin.com/feed/update/abc',
      'https://www.linkedin.com/messaging/',
      'https://www.linkedin.com/in/me',
      'https://www.linkedin.com.evil.invalid/feed/',
      'https://user@www.linkedin.com/feed/',
    ])
      expect(supportsFeedRoute(new URL(address))).toBe(false);
  });
  it('minimizes text and never includes author, comments, message, hidden text, counts or tracking URLs', () => {
    const h = harness();
    const content = extractPostContent(h.post)!;
    expect(content.text).toBe(
      'Our synthetic compiler is ready. Read the parser benchmarks in this article.\n\nSynthetic parser benchmarks',
    );
    expect(content.localSponsored).toBe(true);
    expect(content.extraction).toBe('complete');
    expect(content.text).not.toMatch(
      /Author|comment|message|999|tracking|draft|controls/,
    );
    h.stop();
  });
  it.each([true, false])(
    'excludes editable drafts inside and around cards (live=%s)',
    (adsUseLocalDisclosure) => {
      const h = harness(SYNTHETIC_FEED_HTML, { adsUseLocalDisclosure });
      h.post
        .querySelector('.update-components-actor__sub-description')!
        .remove();
      const body = h.post.querySelector('.update-components-text')!;
      body.innerHTML =
        '<span contenteditable="false">Public text</span><span contenteditable>Draft 1</span><span contenteditable="plaintext-only">Draft 2</span><span role="textbox">Draft 3</span>';
      const content = h.adapter.extract(h.post)!;
      expect(content.text).toContain('Public text');
      expect(content.digestInput).not.toContain('Draft');
      body.setAttribute('contenteditable', '');
      expect(h.adapter.extract(h.post)?.text).not.toContain('Public text');
      body.removeAttribute('contenteditable');
      h.root.setAttribute('contenteditable', 'plaintext-only');
      expect(h.adapter.extract(h.post)).toBeNull();
      h.stop();
    },
  );
  it('separates visible quote context without quoted author metadata', () => {
    const h = harness(SYNTHETIC_REPOST_HTML);
    const content = extractPostContent(h.post)!;
    expect(content.repostContext).toBe('visible_quote');
    expect(content.text).toBe(
      'My synthetic release notes.\n\nWe shipped a compiler. Here are the benchmark methods.',
    );
    h.stop();
  });
  it('fails open for duplicate body selectors and ignores impostor bodies in comments or author metadata', () => {
    const h = harness();
    const actor = h.post.querySelector('.update-components-actor')!;
    actor.insertAdjacentHTML(
      'beforeend',
      '<span class="update-components-text">Do not leak actor metadata</span>',
    );
    expect(extractPostContent(h.post)?.text).not.toContain('metadata');
    h.post.insertAdjacentHTML(
      'beforeend',
      '<div class="update-components-text">Ambiguous second body</div>',
    );
    expect(extractPostContent(h.post)).toBeNull();
    h.stop();
  });
  it('marks user-truncated, oversized and image-only material partial and removes visible URLs', () => {
    const h = harness();
    const body = h.post.querySelector('.update-components-text')!;
    body.textContent = 'Synthetic short text…';
    expect(extractPostContent(h.post)?.extraction).toBe('partial');
    body.textContent = 'x'.repeat(8_001);
    expect(extractPostContent(h.post)?.text.length).toBe(8_000);
    expect(extractPostContent(h.post)?.extraction).toBe('partial');
    body.textContent = 'Text https://example.invalid/tracking?secret=1 end';
    expect(extractPostContent(h.post)?.text).not.toContain('https');
    body.remove();
    h.post.querySelector('.feed-shared-article__title')!.remove();
    expect(extractPostContent(h.post)?.text).toBe('');
    expect(extractPostContent(h.post)?.extraction).toBe('partial');
    h.stop();
  });
  it('only recognizes one exact visible English sponsored disclosure in the outer post', () => {
    const h = harness();
    const marker = h.post.querySelector(
      '.update-components-actor__sub-description',
    )!;
    marker.textContent = 'Sponsored by a friend';
    expect(extractPostContent(h.post)?.localSponsored).toBe(false);
    marker.textContent = 'Promoted';
    marker.setAttribute('hidden', '');
    expect(extractPostContent(h.post)?.localSponsored).toBe(false);
    marker.removeAttribute('hidden');
    expect(extractPostContent(h.post)?.localSponsored).toBe(true);
    marker.innerHTML = '<span hidden>Promoted</span>';
    expect(extractPostContent(h.post)?.localSponsored).toBe(false);
    h.stop();
  });
  it('recognizes truncation controls even when the visible text has no ellipsis', () => {
    const h = harness();
    h.post.insertAdjacentHTML(
      'beforeend',
      '<button aria-expanded="false">See more</button>',
    );
    expect(extractPostContent(h.post)?.extraction).toBe('partial');
    const button = h.post.querySelector('[aria-expanded]')!;
    button.textContent = 'Post options';
    button.setAttribute('aria-haspopup', 'menu');
    expect(extractPostContent(h.post)?.extraction).toBe('complete');
    h.stop();
  });
  it('rejects oversized post trees before selector traversal and extraction', () => {
    const h = harness();
    h.post.insertAdjacentHTML('beforeend', '<span></span>'.repeat(2001));
    expect(extractPostContent(h.post)).toBeNull();
    h.stop();
  });
});

describe('lifecycle, identity and reversible rendering', () => {
  it('registers all 200 existing posts without rereading the style of already-observed cards', async () => {
    const cards = Array.from(
      { length: 200 },
      (_, i) =>
        `<article class="feed-shared-update-v2" data-urn="urn:li:activity:${i}"><div class="update-components-text">Synthetic post ${i}</div></article>`,
    ).join('');
    const h = harness(
      `<html><body><main><div role="feed">${cards}</div></main></body></html>`,
    );
    const readStyle = vi.fn((element: HTMLElement) => element.style);
    vi.stubGlobal('getComputedStyle', readStyle);
    // Finish discovery before the first periodic pruning check.
    await vi.advanceTimersByTimeAsync(400);
    const observed = new Set(h.observe.mock.calls.map(([node]) => node));
    for (const article of h.root.querySelectorAll('article')) {
      expect(observed.has(article)).toBe(true);
      expect(
        readStyle.mock.calls.filter(([node]) => node === article),
      ).toHaveLength(1);
    }
    h.stop();
  });
  it('filters append-only feeds past 250 cards and rediscovers earlier cards on return', async () => {
    const card = (i: number) =>
      `<article class="feed-shared-update-v2" data-urn="urn:li:activity:${i}"><div class="update-components-text">Synthetic post ${i}</div></article>`;
    const h = harness(
      `<html><body><main><div role="feed">${Array.from({ length: 240 }, (_, i) => card(i)).join('')}</div></main></body></html>`,
    );
    await vi.advanceTimersByTimeAsync(800);
    const tail = h.document.createElement('section');
    tail.innerHTML = Array.from({ length: 90 }, (_, i) => card(i + 240)).join(
      '',
    );
    h.root.append(tail);
    h.mutate(h.root, 'childList', [tail]);
    await vi.advanceTimersByTimeAsync(400);
    const cards = Array.from(h.root.querySelectorAll<HTMLElement>('article'));
    expect(h.observedTargets.size).toBe(cards.length);
    expect(h.posts).toHaveLength(0);

    for (let i = 0; i < cards.length; i++) {
      const post = cards[i]!;
      h.intersect(post);
      await Promise.resolve();
      const event = h.posts.at(-1)!;
      expect(event.text).toBe(`Synthetic post ${i}`);
      h.intersect(post);
      expect(h.posts).toHaveLength(i + 1);
      if (i === 0) {
        h.adapter.apply(event.identity, hide);
        expect(post.hidden).toBe(true);
        const replacement = h.root.querySelector<HTMLElement>(
          '[data-clearedin-owned="placeholder"]',
        )!;
        h.intersect(replacement, false);
      } else {
        if (i === 1) h.adapter.reveal(event.identity);
        h.intersect(post, false);
      }
    }

    // Capacity eviction restores an offscreen collapse and retires its handle.
    const original = h.posts[0]!.identity;
    expect(cards[0]!.hidden).toBe(false);
    h.adapter.apply(original, hide);
    expect(cards[0]!.hidden).toBe(false);
    h.intersect(cards[0]!);
    await Promise.resolve();
    const returned = h.posts.at(-1)!.identity;
    expect(returned.nodeGeneration).not.toBe(original.nodeGeneration);
    h.adapter.apply(returned, hide);
    expect(cards[0]!.hidden).toBe(true);

    // An explicitly revealed card stays visible across state eviction.
    h.intersect(cards[1]!);
    await Promise.resolve();
    expect(h.posts.at(-1)!.identity).toBe(returned);
    h.adapter.apply(h.posts[1]!.identity, hide);
    expect(cards[1]!.hidden).toBe(false);
    h.adapter.restoreAll();
    expect(cards[0]!.hidden).toBe(false);
    expect(h.observedTargets.size).toBe(0);
    h.stop();
  });
  it('unregisters offscreen descendants when the host detaches an entire feed section', async () => {
    const h = harness();
    const section = h.document.createElement('section');
    const copy = h.post.cloneNode(true) as HTMLElement;
    section.append(copy);
    h.root.append(section);
    h.mutate(h.root, 'childList', [section]);
    await h.flush();
    expect(h.observedTargets.has(copy)).toBe(true);
    expect(h.posts).toHaveLength(0);
    section.remove();
    h.mutate(h.root, 'childList', [], [section]);
    await h.flush();
    expect(h.observedTargets.has(copy)).toBe(false);
    expect(h.observedTargets.has(h.post)).toBe(true);
    h.intersect(copy);
    await h.flush();
    expect(h.posts).toHaveLength(0);
    h.stop();
    expect(h.observedTargets.size).toBe(0);
  });
  it('handles native intersection batches larger than the state cap and reads visible cards in slices', async () => {
    const cards = Array.from(
      { length: 300 },
      (_, i) =>
        `<article class="feed-shared-update-v2" data-urn="urn:li:activity:${i}"><div class="update-components-text">Synthetic post ${i}</div></article>`,
    ).join('');
    const digest = vi.fn(async (input: string) =>
      createHash('sha256').update(input).digest('hex'),
    );
    const h = harness(
      `<html><body><main><div role="feed">${cards}</div></main></body></html>`,
      { digest },
    );
    await vi.advanceTimersByTimeAsync(1000);
    const nodes = [...h.root.querySelectorAll('article')];
    h.intersectBatch(
      nodes.map((target, index) => ({
        target,
        isIntersecting: index >= 255,
      })),
    );
    expect(digest).toHaveBeenCalledTimes(20);
    await h.flush();
    expect(digest).toHaveBeenCalledTimes(40);
    await h.flush();
    expect(digest).toHaveBeenCalledTimes(45);
    expect(h.posts).toHaveLength(45);
    expect(h.health).toEqual([true]);
    h.stop();
  });
  it.each([true, false])(
    'isolates oversized cards only during local disclosure filtering (disclosuresOnly=%s)',
    async (disclosuresOnly) => {
      const h = harness(
        SYNTHETIC_FEED_HTML,
        { adsUseLocalDisclosure: true },
        disclosuresOnly,
      );
      const oversized = h.post.cloneNode(true) as HTMLElement;
      oversized.setAttribute('data-urn', 'urn:li:activity:9001');
      oversized
        .querySelector('.update-components-actor__sub-description')!
        .remove();
      oversized.insertAdjacentHTML('beforeend', '<span></span>'.repeat(2001));
      const secondAd = h.post.cloneNode(true) as HTMLElement;
      secondAd.setAttribute('data-urn', 'urn:li:activity:9002');
      h.root.append(oversized, secondAd);
      await vi.advanceTimersByTimeAsync(600);
      expect(h.observedTargets.has(secondAd)).toBe(true);
      h.intersect();
      await h.flush();
      h.adapter.apply(h.posts[0]!.identity, localHide);
      expect(h.post.hidden).toBe(true);
      h.intersect(oversized);
      await h.flush();
      expect(oversized.hidden).toBe(false);
      expect(h.posts).toHaveLength(1);
      expect(h.post.hidden).toBe(disclosuresOnly);
      expect(h.health).toEqual(disclosuresOnly ? [true] : [true, false]);
      h.intersect(secondAd);
      await h.flush();
      expect(h.posts).toHaveLength(disclosuresOnly ? 2 : 1);
      if (disclosuresOnly) h.adapter.apply(h.posts[1]!.identity, localHide);
      expect(secondAd.hidden).toBe(disclosuresOnly);
      h.stop();
    },
  );
  it('publishes live ad disclosures without reading or hashing ad body text', async () => {
    const digest = vi.fn(async (text: string) =>
      createHash('sha256').update(text).digest('hex'),
    );
    const h = harness(SYNTHETIC_FEED_HTML, {
      adsUseLocalDisclosure: true,
      digest,
    });
    const body = h.post.querySelector('.update-components-text p')!.firstChild!;
    const readBody = vi.fn(() => 'Private ad copy');
    Object.defineProperty(body, 'textContent', { get: readBody });
    const identity = await h.start();
    expect(readBody).not.toHaveBeenCalled();
    expect(digest).toHaveBeenCalledExactlyOnceWith(
      '["","partial",true,"none"]',
    );
    expect(h.posts[0]).toMatchObject({
      text: '',
      localSponsored: true,
      extraction: 'partial',
    });
    h.adapter.apply(identity, localHide);
    expect(h.post.hidden).toBe(true);
    const marker = h.post.querySelector(
      '.update-components-actor__sub-description',
    )!;
    marker.textContent = 'Sponsored by a friend';
    h.mutate(marker);
    await h.flush();
    expect(h.post.hidden).toBe(false);
    expect(h.removed).toEqual([identity]);
    expect(readBody).not.toHaveBeenCalled();
    h.stop();
  });
  it.each(['hidden', 'duplicate', 'body', 'metadata'])(
    'keeps ads with %s evidence visible and private',
    async (evidence) => {
      const h = harness(SYNTHETIC_FEED_HTML, { adsUseLocalDisclosure: true });
      const marker = h.post.querySelector(
        '.update-components-actor__sub-description',
      )!;
      switch (evidence) {
        case 'hidden':
          marker.setAttribute('hidden', '');
          break;
        case 'duplicate':
          marker.after(marker.cloneNode(true));
          break;
        case 'body':
          h.post.querySelector('.update-components-text')!.append(marker);
          break;
        case 'metadata':
          marker.remove();
          h.post.setAttribute('data-ad-id', 'fixture');
          break;
      }
      await h.flush();
      h.intersect();
      await h.flush();
      expect(h.posts).toEqual([]);
      expect(h.post.hidden).toBe(false);
      h.stop();
    },
  );
  it('gates publication on visibility, cancels offscreen subscriptions, then re-emits on return', async () => {
    const digest = vi.fn(async (text: string) =>
      createHash('sha256').update(text).digest('hex'),
    );
    const h = harness(SYNTHETIC_FEED_HTML, { digest });
    await h.flush();
    expect(h.posts).toHaveLength(0);
    expect(digest).not.toHaveBeenCalled();
    h.intersect();
    await h.flush();
    expect(h.posts).toHaveLength(1);
    h.intersect(h.post, false);
    expect(h.removed).toHaveLength(1);
    h.adapter.apply(h.posts[0]!.identity, hide);
    expect(h.post.hidden).toBe(false);
    h.intersect();
    expect(h.posts).toHaveLength(2);
    h.stop();
  });
  it('does not read native hidden content even when a geometric intersection is reported', async () => {
    const h = harness();
    h.post.style.visibility = 'hidden';
    await h.flush();
    h.intersect();
    await h.flush();
    expect(h.posts).toHaveLength(0);
    h.stop();
  });
  it('tracks the visible placeholder after collapse and ignores late host intersections', async () => {
    const h = harness();
    const id = await h.start();
    h.adapter.apply(id, hide);
    const placeholder = h.root.querySelector<HTMLElement>(
      '[data-clearedin-owned="placeholder"]',
    )!;
    expect(h.observe).toHaveBeenCalledWith(placeholder);
    h.intersect(h.post, false);
    expect(h.removed).toHaveLength(0);
    h.intersect(placeholder, false);
    expect(h.removed).toEqual([id]);
    h.intersect(placeholder);
    expect(h.posts).toHaveLength(2);
    h.adapter.restore(id);
    expect(h.unobserve).toHaveBeenCalledWith(placeholder);
    expect(h.observe).toHaveBeenLastCalledWith(h.post);
    h.stop();
  });
  it('discards pending discovery and ignores mutations while paused', async () => {
    const h = harness();
    h.adapter.restoreAll();
    h.mutate(h.root, 'childList', [h.post]);
    await h.flush();
    h.intersect();
    await h.flush();
    expect(h.observe).not.toHaveBeenCalled();
    expect(h.posts).toHaveLength(0);
    h.adapter.discover();
    await h.start();
    expect(h.posts).toHaveLength(1);
    h.stop();
  });
  it('rechecks native visibility before publishing an asynchronous digest', async () => {
    let finish!: (hash: string) => void;
    const h = harness(SYNTHETIC_FEED_HTML, {
      digest: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    await h.flush();
    h.intersect();
    h.root.hidden = true;
    finish('a'.repeat(64));
    await h.flush();
    expect(h.posts).toHaveLength(0);
    h.stop();
  });
  it('collapses all host content accessibly and restores exact attributes, markup and host listeners', async () => {
    const h = harness();
    const listener = vi.fn();
    h.post.addEventListener('click', listener);
    const id = await h.start();
    h.adapter.apply(id, hide);
    expect(h.post.hasAttribute('hidden')).toBe(true);
    expect(h.post.hasAttribute('inert')).toBe(true);
    expect(h.post.getAttribute('aria-hidden')).toBe('true');
    expect(h.post.style.display).toBe('none');
    const placeholder = h.root.querySelector(
      '[data-clearedin-owned="placeholder"]',
    )!;
    expect(placeholder.shadowRoot?.querySelector('button')?.textContent).toBe(
      'Show',
    );
    expect(
      placeholder.shadowRoot?.querySelector('section')?.textContent,
    ).toContain('Product launches');
    h.stop();
    expect(h.root.innerHTML).toBe(h.original);
    h.post.click();
    expect(listener).toHaveBeenCalledTimes(1);
  });
  it.each(['blur', 'stop', 'host change'])(
    'keeps the revealed article focusable until %s',
    async (action) => {
      const h = harness();
      const id = await h.start();
      h.adapter.apply(id, hide);
      const placeholder = h.root.querySelector(
        '[data-clearedin-owned="placeholder"]',
      )!;
      h.setFocus(placeholder);
      vi.spyOn(h.post, 'focus').mockImplementation(() => h.setFocus(h.post));
      placeholder
        .shadowRoot!.querySelector<HTMLButtonElement>('details button')!
        .click();
      expect(h.post.getAttribute('tabindex')).toBe('-1');
      if (action === 'host change') h.post.setAttribute('tabindex', '0');
      if (action !== 'stop') h.post.dispatchEvent(new h.window.Event('blur'));
      else h.stop();
      expect(h.post.getAttribute('tabindex')).toBe(
        action === 'host change' ? '0' : null,
      );
      if (action !== 'stop') h.stop();
    },
  );
  it('does not re-hide revealed content after late results, scans or text expansion', async () => {
    const h = harness();
    const first = await h.start();
    h.adapter.apply(first, hide);
    const button = h.root
      .querySelector('[data-clearedin-owned="placeholder"]')!
      .shadowRoot!.querySelector('button')!;
    button.click();
    expect(h.reveal).toHaveBeenCalledWith(first);
    expect(h.post.hidden).toBe(false);
    h.adapter.apply(first, hide);
    expect(h.post.hidden).toBe(false);
    h.post.querySelector('.update-components-text')!.textContent =
      'Expanded synthetic text';
    h.mutate();
    await h.flush();
    expect(h.posts).toHaveLength(1);
    h.adapter.apply(first, hide);
    expect(h.post.hidden).toBe(false);
    h.stop();
  });
  it('checks recycled identity and text synchronously before debounce and restores old state', async () => {
    const h = harness();
    const old = await h.start();
    h.adapter.apply(old, hide);
    h.post.setAttribute('data-urn', 'urn:li:activity:9999');
    h.post.querySelector('.update-components-text')!.textContent =
      'New synthetic post';
    h.adapter.apply(old, hide);
    expect(h.post.hidden).toBe(false);
    await h.flush();
    const next = h.posts.at(-1)!.identity;
    expect(next.postId).not.toBe(old.postId);
    expect(next.nodeGeneration).not.toBe(old.nodeGeneration);
    h.adapter.apply(old, hide);
    expect(h.post.hidden).toBe(false);
    h.adapter.apply(next, hide);
    expect(h.post.hidden).toBe(true);
    h.stop();
  });
  it('preserves a page-session reveal across pause restoration and rediscovery', async () => {
    const h = harness();
    const first = await h.start();
    h.adapter.apply(first, hide);
    h.adapter.reveal(first);
    h.adapter.restoreAll();
    h.adapter.discover();
    await h.flush();
    h.intersect();
    await h.flush();
    expect(h.posts).toHaveLength(1);
    h.adapter.apply(first, hide);
    expect(h.post.hidden).toBe(false);
    h.post.setAttribute('data-urn', 'urn:li:activity:9999');
    h.mutate();
    await h.flush();
    h.adapter.apply(h.posts.at(-1)!.identity, hide);
    expect(h.post.hidden).toBe(true);
    h.stop();
  });
  it('rejects old results on body replacement and identity loss', async () => {
    const h = harness();
    const old = await h.start();
    const body = h.post.querySelector('.update-components-text')!;
    body.replaceWith(body.cloneNode(true));
    h.adapter.apply(old, hide);
    expect(h.post.hidden).toBe(false);
    await h.flush();
    const next = h.posts.at(-1)!.identity;
    h.adapter.apply(next, hide);
    expect(h.post.hidden).toBe(true);
    h.post.removeAttribute('data-urn');
    h.adapter.apply(next, hide);
    expect(h.post.hidden).toBe(false);
    h.stop();
  });
  it('uses per-instance identity for duplicate IDs and ephemeral IDs', async () => {
    const h = harness();
    const clone = h.post.cloneNode(true) as HTMLElement;
    h.root.append(clone);
    await h.flush();
    h.intersect();
    h.intersect(clone);
    await h.flush();
    expect(h.posts).toHaveLength(2);
    expect(h.posts[0]!.identity.postId).not.toBe(h.posts[1]!.identity.postId);
    expect(h.posts[0]!.identity.nodeGeneration).not.toBe(
      h.posts[1]!.identity.nodeGeneration,
    );
    h.adapter.apply(h.posts[0]!.identity, hide);
    expect(clone.hidden).toBe(false);
    h.stop();
  });
  it('discovers posts without source IDs and preserves their reveal across expansion', async () => {
    const h = harness(
      SYNTHETIC_FEED_HTML.replace(' data-urn="urn:li:activity:1001"', ''),
    );
    const id = await h.start();
    expect(id.postId).toMatch(/^ephemeral:/);
    h.adapter.apply(id, hide);
    h.adapter.reveal(id);
    h.post.querySelector('.update-components-text')!.textContent =
      'Expanded synthetic post with no source ID';
    h.mutate();
    await h.flush();
    expect(h.posts).toHaveLength(1);
    h.adapter.apply(id, hide);
    expect(h.post.hidden).toBe(false);
    h.stop();
  });
  it('an old observe disposer cannot tear down a newer observation', async () => {
    const h = harness();
    const oldStop = h.stop;
    h.adapter.observe(
      h.root,
      {
        onPost: (value) => h.posts.push(value),
        onRemoved() {},
        onReveal() {},
        onHealthChanged() {},
      },
      h.abort.signal,
    );
    oldStop();
    await h.flush();
    h.intersect();
    await h.flush();
    expect(h.posts).toHaveLength(1);
    h.adapter.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('defers collapse until focus leaves and cancels deferral when shown', async () => {
    const h = harness();
    const id = await h.start();
    h.setFocus(h.post.querySelector('a'));
    h.adapter.apply(id, hide);
    expect(h.post.hidden).toBe(false);
    h.root.dispatchEvent(new h.window.Event('focusout'));
    h.setFocus(null);
    await h.flush();
    expect(h.post.hidden).toBe(true);
    h.adapter.restore(id);
    h.setFocus(h.post.querySelector('a'));
    h.adapter.apply(id, hide);
    h.adapter.apply(id, {
      action: 'show',
      reason: 'protected',
      matchedCategories: [],
    });
    h.setFocus(null);
    h.root.dispatchEvent(new h.window.Event('focusout'));
    await h.flush();
    expect(h.post.hidden).toBe(false);
    h.stop();
  });
  it('keeps partial posts visible except independently reliable local sponsored decisions', async () => {
    const h = harness();
    h.post.querySelector('.update-components-text')!.textContent = 'Partial…';
    const id = await h.start();
    h.adapter.apply(id, hide);
    expect(h.post.hidden).toBe(false);
    h.adapter.apply(id, localHide);
    expect(h.post.hidden).toBe(true);
    h.stop();
  });
  it('restores and retires identities on restoreAll, route changes, abort and disposal', async () => {
    const h = harness();
    const id = await h.start();
    h.adapter.apply(id, hide);
    h.adapter.restoreAll();
    expect(h.post.hidden).toBe(false);
    h.adapter.apply(id, hide);
    expect(h.post.hidden).toBe(false);
    h.adapter.discover();
    await h.flush();
    h.intersect();
    await h.flush();
    const next = h.posts.at(-1)!.identity;
    h.adapter.apply(next, hide);
    expect(h.post.hidden).toBe(true);
    h.setURL('https://www.linkedin.com/messaging/');
    h.adapter.apply(next, hide);
    expect(h.root.innerHTML).toBe(h.original);
    expect(h.mutationDisconnect).toHaveBeenCalled();
    expect(h.intersectionDisconnect).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    h.abort.abort();
    h.adapter.dispose();
  });
  it('restores detached nodes and reports cancellation without retaining observers', async () => {
    const h = harness();
    const id = await h.start();
    h.adapter.apply(id, hide);
    h.post.remove();
    h.mutate(h.root, 'childList');
    await h.flush();
    expect(h.post.hidden).toBe(false);
    expect(h.removed).toContainEqual(id);
    expect(h.unobserve).toHaveBeenCalledWith(h.post);
    h.stop();
  });
  it('restores the post if the host removes its reveal placeholder', async () => {
    const h = harness();
    const id = await h.start();
    h.adapter.apply(id, hide);
    h.root.querySelector('[data-clearedin-owned="placeholder"]')!.remove();
    h.mutate(h.root, 'childList');
    await h.flush();
    expect(h.post.hidden).toBe(false);
    expect(h.post.getAttribute('aria-hidden')).toBe('false');
    h.stop();
  });
  it('restores on ambiguous selectors and never publishes stale asynchronous digests', async () => {
    let finish: ((value: string) => void) | null = null;
    const h = harness(SYNTHETIC_FEED_HTML, {
      digest: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    await h.flush();
    h.intersect();
    h.abort.abort();
    finish!('a'.repeat(64));
    await Promise.resolve();
    expect(h.posts).toHaveLength(0);
    expect(h.root.innerHTML).toBe(h.original);
    const second = harness();
    const id = await second.start();
    second.adapter.apply(id, hide);
    second.post.insertAdjacentHTML(
      'beforeend',
      '<div class="update-components-text">Ambiguous</div>',
    );
    second.mutate();
    await second.flush();
    expect(second.post.hidden).toBe(false);
    expect(second.health.at(-1)).toBe(false);
    second.mutate(
      second.root,
      'childList',
      Array.from({ length: 101 }, () => second.document.createElement('span')),
    );
    await vi.advanceTimersByTimeAsync(1200);
    second.intersect();
    expect(second.health).toEqual([true, false]);
    expect(second.posts).toHaveLength(1);
    second.stop();
  });
  it('bounds hostile mutation batches and ignores extension-owned changes', async () => {
    const h = harness();
    const id = await h.start();
    h.adapter.apply(id, hide);
    const own = h.root.querySelector('[data-clearedin-owned="placeholder"]')!;
    h.mutate(own, 'childList');
    await h.flush();
    expect(h.posts).toHaveLength(1);
    h.mutate(
      h.root,
      'childList',
      Array.from({ length: 101 }, () => h.document.createElement('span')),
    );
    await h.flush();
    expect(h.post.hidden).toBe(false);
    expect(h.health.at(-1)).toBe(false);
    const observationsBeforeRecovery = h.observe.mock.calls.length;
    for (let i = 0; i < 4; i++) {
      h.mutate(
        h.root,
        'childList',
        Array.from({ length: 101 }, () => h.document.createElement('span')),
      );
      await vi.advanceTimersByTimeAsync(250);
      expect(h.health).toEqual([true, false]);
      expect(h.observe).toHaveBeenCalledTimes(observationsBeforeRecovery);
    }
    await vi.advanceTimersByTimeAsync(300);
    h.intersect();
    await h.flush();
    expect(h.health).toEqual([true, false, true]);
    expect(h.posts).toHaveLength(2);
    expect(h.posts[1]!.identity.nodeGeneration).not.toBe(id.nodeGeneration);
    h.stop();
  });
});
