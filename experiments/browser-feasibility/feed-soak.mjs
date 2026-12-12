import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { cpus, platform, release, totalmem } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { unpackZip } from '../../scripts/release-zip.mjs';

const FEED_URL = 'https://www.linkedin.com/feed/';
const JOBS_URL = 'https://www.linkedin.com/jobs/';
const ARTICLE_COUNT = 200;
const ORGANIC_COUNT = ARTICLE_COUNT - ARTICLE_COUNT / 10;
const PLACEHOLDER = '[data-clearedin-owned="placeholder"]';
const SPONSORED = '.update-components-actor__sub-description';
const OWNED = '[data-clearedin-owned]';
const CYCLE_MS = 500;

// Only disposable profiles trust this per-run certificate. Every other hostname
// fails DNS resolution, including optional providers outside this fixture.
export async function startSoakFixture(profile, archivePath) {
  const unpacked = join(profile, 'unpacked');
  const archive = await readFile(archivePath);
  const files = await unpackZip(archive, unpacked);
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  const keyPath = join(profile, 'fixture.key');
  const certPath = join(profile, 'fixture.crt');
  const gitSsl = 'C:/Program Files/Git/usr/bin/openssl.exe';
  const openssl =
    process.platform === 'win32' && existsSync(gitSsl) ? gitSsl : 'openssl';
  execFileSync(
    openssl,
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=ClearedIn-local-fixture',
      '-keyout',
      keyPath,
      '-out',
      certPath,
    ],
    { stdio: 'pipe' },
  );
  const cert = await readFile(certPath);
  const publicKey = new X509Certificate(cert).publicKey.export({
    format: 'der',
    type: 'spki',
  });
  const digest = createHash('sha256').update(publicKey).digest('base64');
  let requests = 0;
  let unexpectedRequests = 0;
  let feedLoads = 0;
  let requestsInFlight = 0;
  let requestsInFlightHighWater = 0;
  const probes = new Map();
  const articles = Array.from(
    { length: ARTICLE_COUNT },
    (_, id) =>
      `<article class="feed-shared-update-v2" data-urn="urn:li:activity:${id + 10000}">
      ${id % 10 ? '' : '<span class="update-components-actor__sub-description">Sponsored</span>'}
      <div class="update-components-text">Synthetic ${id % 10 ? 'organic' : 'sponsored'} compiler project ${id}</div></article>`,
  ).join('');
  const server = createServer(
    { key: await readFile(keyPath), cert },
    async (req, res) => {
      try {
        if (
          req.headers.host === 'www.linkedin.com' &&
          ['/feed/', '/jobs/'].includes(req.url)
        ) {
          ++feedLoads;
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end(
            `<!doctype html><html lang="en"><title>Synthetic feed</title><style>article,[data-clearedin-owned="placeholder"]{min-height:104px}</style><main><div role="feed">${articles}</div></main></html>`,
          );
        } else if (
          req.headers.host === 'api.typesafe.ai' &&
          req.method === 'POST' &&
          req.url === '/v1/systemone'
        ) {
          let data = '';
          for await (const chunk of req) data += chunk;
          const { model, questions, state } = JSON.parse(data);
          assert.equal(req.headers.authorization, 'Bearer synthetic-soak-key');
          assert.equal(req.headers.cookie, undefined);
          assert.match(state.post_text, /^Synthetic organic compiler project /);
          ++requests;
          ++requestsInFlight;
          requestsInFlightHighWater = Math.max(
            requestsInFlightHighWater,
            requestsInFlight,
          );
          res.once('close', () => --requestsInFlight);
          if (probes.has(state.post_text))
            probes.set(state.post_text, probes.get(state.post_text) + 1);
          const answers = Object.fromEntries(
            Object.keys(questions).map((id) => [
              id,
              {
                type: 'noul',
                noul: ['sufficiency', 'technical_content'].includes(id) ? 1 : 0,
              },
            ]),
          );
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              model,
              answers,
              usage: { input_tokens: 4, output_tokens: 12 },
            }),
          );
        } else {
          if (req.url !== '/favicon.ico') ++unexpectedRequests;
          res.writeHead(404).end();
        }
      } catch {
        ++unexpectedRequests;
        res.writeHead(400).end();
      }
    },
  );
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  return {
    unpacked,
    port,
    providerOrigins: manifest.optional_host_permissions,
    sourceZipSha256: createHash('sha256').update(archive).digest('hex'),
    flags: [
      '--no-proxy-server',
      '--disable-quic',
      '--disable-background-networking',
      `--ignore-certificate-errors-spki-list=${digest}`,
      `--host-resolver-rules=MAP www.linkedin.com 127.0.0.1:${port},MAP api.typesafe.ai 127.0.0.1:${port},MAP * ~NOTFOUND`,
    ],
    counters: () => ({
      requests,
      unexpectedRequests,
      requestsInFlightHighWater,
      feedLoads,
    }),
    watchProbe(text) {
      assert(!probes.has(text), 'Liveness probe text must be fresh');
      probes.set(text, 0);
      return () => probes.get(text);
    },
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}

async function openFeed(page, until, url = FEED_URL) {
  const feed = await page(url);
  await until(
    () =>
      feed.evaluate(
        `document.querySelectorAll('article').length === ${ARTICLE_COUNT}`,
      ),
    'offline 200-post fixture',
  );
  await feed.activate();
  return feed;
}

async function measure(feed) {
  await feed.send('HeapProfiler.collectGarbage');
  return {
    dom: await feed.send('Memory.getDOMCounters'),
    heap: await feed.send('Runtime.getHeapUsage'),
    feed: await feed.evaluate(`({
      articles: document.querySelectorAll('article').length,
      sponsored: document.querySelectorAll(${JSON.stringify(SPONSORED)}).length,
      hidden: document.querySelectorAll('article[hidden]').length,
      owned: document.querySelectorAll(${JSON.stringify(OWNED)}).length,
    })`),
  };
}

async function scrollSample(feed) {
  const frameCount = 120;
  const result = await feed.evaluate(`(async () => {
    scrollTo(0, 0);
    await new Promise(requestAnimationFrame);
    const times = [];
    for (let frame = 0; frame <= ${frameCount}; ++frame) {
      scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * frame / ${frameCount});
      times.push(await new Promise(requestAnimationFrame));
    }
    return { times, viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio }, scrollHeight: document.documentElement.scrollHeight };
  })()`);
  const intervals = result.times
    .slice(1)
    .map((time, i) => time - result.times[i]);
  intervals.sort((a, b) => a - b);
  return {
    samples: intervals.length,
    elapsedMs: result.times.at(-1) - result.times[0],
    medianMs: intervals[Math.ceil(intervals.length * 0.5) - 1],
    p95Ms: intervals[Math.ceil(intervals.length * 0.95) - 1],
    maxMs: intervals.at(-1),
    viewport: result.viewport,
    scrollHeight: result.scrollHeight,
  };
}

export async function runSoakBaseline({ page, until, fixture, trace }) {
  let feed;
  try {
    feed = await openFeed(page, until);
    const initial = await measure(feed);
    assert.equal(initial.feed.owned, 0);
    const sample = await trace('baseline', () => scrollSample(feed));
    const final = await measure(feed);
    assert.equal(final.feed.hidden, 0);
    assert.equal(fixture.counters().requests, 0);
    return { initial, ...sample, afterScroll: final };
  } catch (error) {
    throw new Error(
      `${error.message} (fixture counters: ${JSON.stringify(fixture.counters())})`,
      { cause: error },
    );
  } finally {
    await feed?.close();
  }
}

async function classifyProbe({
  key,
  cycle,
  feed,
  fixture,
  until,
  start,
  append = false,
}) {
  const text = `Synthetic organic compiler project liveness ${key}`;
  const hits = fixture.watchProbe(text);
  const selector = `article[data-soak-probe="${key}"]`;
  const visible = await feed.evaluate(`(() => {
    const node = document.createElement('article');
    node.className = 'feed-shared-update-v2';
    node.dataset.urn = 'urn:li:activity:${90000 + cycle}';
    node.dataset.soakProbe = ${JSON.stringify(key)};
    const text = document.createElement('div');
    text.className = 'update-components-text';
    text.textContent = ${JSON.stringify(text)};
    node.append(text);
    const feed = document.querySelector('[role=feed]');
    const replace = ${JSON.stringify(append ? ':not([data-soak-probe])' : '')};
    feed.querySelector('article:not(:has(${SPONSORED}))' + replace).remove();
    if (${append}) {
      feed.append(node);
      node.scrollIntoView({ block: 'center' });
    } else {
      feed.prepend(node);
      scrollTo(0, 0);
    }
    return !node.hidden && node.getBoundingClientRect().height > 0;
  })()`);
  assert(visible, `${key} probe was initially visible`);
  const startedAt = performance.now();
  await until(
    async () =>
      hits() > 0 &&
      (await feed.evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    return node?.hidden && node.previousElementSibling?.matches(${JSON.stringify(PLACEHOLDER)});
  })()`)),
    `${key} fresh organic post reached the provider and was hidden`,
  );
  assert.equal(
    hits(),
    1,
    `${key} fresh organic post used one provider request`,
  );
  const observation = {
    key,
    cycle,
    elapsedMs: Math.round(startedAt - start),
    providerRequests: hits(),
    classifiedAndHiddenMs: Math.round(performance.now() - startedAt),
  };
  return { observation, selector };
}

async function waitVisible(feed, until, selector, label) {
  await until(
    () =>
      feed.evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    return Boolean(node && !node.hidden && !node.inert && !node.hasAttribute('aria-hidden') && node.getBoundingClientRect().height > 0);
  })()`),
    label,
  );
}

async function revealProbe(feed, until, selector, label) {
  const startedAt = performance.now();
  await feed.evaluate(
    `document.querySelector(${JSON.stringify(selector)}).previousElementSibling.shadowRoot.querySelector('button').click()`,
  );
  await waitVisible(feed, until, selector, label);
  return Math.round(performance.now() - startedAt);
}

async function checkMutationBurst({ feed, until, fixture }) {
  const count = 120;
  const addedInOneMutation = await feed.evaluate(`(() => {
    const feed = document.querySelector('[role=feed]');
    const fragment = document.createDocumentFragment();
    for (let index = 0; index < ${count}; ++index) {
      const node = document.createElement('div');
      node.dataset.soakBurst = '';
      node.hidden = true;
      fragment.append(node);
    }
    return new Promise(resolve => {
      const observer = new MutationObserver(records => {
        observer.disconnect();
        const record = records.find(({addedNodes}) => addedNodes[0]?.hasAttribute?.('data-soak-burst'));
        resolve(record?.addedNodes.length ?? 0);
      });
      observer.observe(feed, { childList: true });
      feed.append(fragment);
    });
  })()`);
  assert.equal(
    addedInOneMutation,
    count,
    'Unrelated nodes arrived in one childList mutation',
  );
  const { observation, selector } = await classifyProbe({
    key: 'mutationBurst',
    cycle: 1,
    feed,
    fixture,
    until,
    start: performance.now(),
    append: true,
  });
  assert.equal(
    await feed.evaluate(
      `Boolean(document.querySelector('article[hidden]:has(${SPONSORED})'))`,
    ),
    false,
    'Sponsored posts stay visible during post-burst filtering',
  );
  const revealMs = await revealProbe(
    feed,
    until,
    selector,
    'post-burst probe restored by Show',
  );
  const pauseProbe = await classifyProbe({
    key: 'mutationBurstPause',
    cycle: 2,
    feed,
    fixture,
    until,
    start: performance.now(),
    append: true,
  });
  return {
    pauseSelector: pauseProbe.selector,
    evidence: {
      addedInOneMutation,
      providerRequests: observation.providerRequests,
      classifiedAndHiddenMs: observation.classifiedAndHiddenMs,
      revealMs,
      pauseProbeProviderRequests: pauseProbe.observation.providerRequests,
    },
  };
}

async function checkReloadFromJobs({ page, until, fixture, message }) {
  const feed = await openFeed(page, until, JOBS_URL);
  try {
    await message({
      type: 'SET_ENABLED',
      enabled: true,
      expectedLocalAds: false,
    });
    const beforeTransition = fixture.counters().requests;
    await feed.evaluate(
      `history.pushState(null, '', ${JSON.stringify(FEED_URL)})`,
    );
    await delay(CYCLE_MS);
    assert.equal(await feed.evaluate('location.href'), FEED_URL);
    assert.equal(
      fixture.counters().requests,
      beforeTransition,
      'Route transition leaves the unmatched document inactive',
    );
    assert.equal(
      await feed.evaluate(
        `Boolean(document.querySelector(${JSON.stringify(OWNED)}))`,
      ),
      false,
    );

    await feed.send('Page.reload');
    await until(
      () =>
        feed.evaluate(
          `Boolean(document.querySelector(${JSON.stringify(PLACEHOLDER)}))`,
        ),
      'normal reload on the home feed starts filtering',
    );
    const { observation } = await classifyProbe({
      key: 'routeReload',
      cycle: 0,
      feed,
      fixture,
      until,
      start: performance.now(),
    });
    const { evidence, pauseSelector } = await checkMutationBurst({
      feed,
      until,
      fixture,
    });
    await message({ type: 'SET_ENABLED', enabled: false });
    await waitVisible(
      feed,
      until,
      pauseSelector,
      'second post-burst probe restored by Pause',
    );
    const fixtureState = await feed.evaluate(`({
      articles: document.querySelectorAll('article').length,
      sponsoredVisible: [...document.querySelectorAll('article:has(${SPONSORED})')].filter(article => !article.hidden && article.getBoundingClientRect().height > 0).length,
      hiddenArticles: document.querySelectorAll('article[hidden]').length,
      ownedNodes: document.querySelectorAll(${JSON.stringify(OWNED)}).length,
    })`);
    assert.deepEqual(fixtureState, {
      articles: ARTICLE_COUNT,
      sponsoredVisible: ARTICLE_COUNT / 10,
      hiddenArticles: 0,
      ownedNodes: 0,
    });
    return {
      from: '/jobs/',
      to: '/feed/',
      transitionObservationMs: CYCLE_MS,
      requestsBeforeReload: 0,
      freshPostRequestsAfterReload: observation.providerRequests,
      classifiedAndHiddenMs: observation.classifiedAndHiddenMs,
      mutationBurst: { ...evidence, restoredAfterPause: fixtureState },
    };
  } finally {
    await feed.close();
  }
}

async function checkAds({ page, until, fixture, message, options }) {
  await message({
    type: 'SET_PREFERENCES',
    preferences: { categoryModes: { technical_content: 'show' } },
  });
  await options.evaluate(`(() => {
    const label = [...document.querySelectorAll('.ci-category label')].find(label => label.textContent === 'Ads');
    const select = document.getElementById(label.htmlFor);
    if (select.value !== 'show') throw new Error('Ads must default to Show normally');
    select.value = 'hide';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await until(
    () =>
      options.evaluate(
        'Boolean(document.querySelector(".ci-category").closest("form").querySelector("button[type=submit]:enabled"))',
      ),
    'Ads rule ready to save',
  );
  await options.evaluate(
    'document.querySelector(".ci-category").closest("form").requestSubmit()',
  );
  await until(async () => {
    const { settings } = await message({ type: 'GET_SETTINGS' });
    return settings.categoryModes.sponsored === 'hide';
  }, 'Ads rule saved from packaged settings');

  const feed = await openFeed(page, until);
  const firstAd = `article:has(${SPONSORED})`;
  try {
    const before = fixture.counters();
    await message({
      type: 'SET_ENABLED',
      enabled: true,
      expectedLocalAds: true,
    });
    await until(
      () =>
        feed.evaluate(`document.querySelector('${firstAd}')?.hidden === true`),
      'Ads rule collapses disclosed ads',
    );
    const revealMs = await revealProbe(
      feed,
      until,
      firstAd,
      'Ad restored by Show',
    );
    await feed.evaluate(
      `document.querySelectorAll('${firstAd}')[1].scrollIntoView({block: 'center'})`,
    );
    await until(
      () => feed.evaluate(`document.querySelectorAll('${firstAd}')[1].hidden`),
      'Second ad remains collapsed before Pause',
    );
    await message({ type: 'SET_ENABLED', enabled: false });
    await until(
      () =>
        feed.evaluate(`!document.querySelector('article[hidden],${OWNED}')`),
      'Pause restores all ads',
    );
    const { requests, unexpectedRequests } = fixture.counters();
    assert.equal(
      requests,
      before.requests,
      'Ads-only filtering sends no provider requests',
    );
    assert.equal(
      unexpectedRequests,
      before.unexpectedRequests,
      'Ads-only filtering sends no unexpected traffic',
    );
    return { providerRequests: 0, revealMs, restoredAfterPause: true };
  } finally {
    await feed.close();
  }
}

export async function checkKeyless({ page, until, options, message, fixture }) {
  const feed = await openFeed(page, until);
  try {
    const before = fixture.counters();
    const first = `article:has(${SPONSORED})`;
    assert.equal(
      await feed.evaluate(
        `document.querySelectorAll('article[hidden],${OWNED}').length`,
      ),
      0,
    );
    // A matching word in the post body is not a disclosure. Exercise both
    // supported labels without changing the long-running provider fixture.
    await feed.evaluate(`(() => {
      document.querySelector('article:not(:has(${SPONSORED})) .update-components-text').textContent = 'Sponsored';
      document.querySelectorAll('${SPONSORED}')[1].textContent = 'Promoted';
    })()`);
    await options.evaluate(
      "document.querySelector('#enable-local-ads').click()",
    );
    await until(
      () => feed.evaluate(`document.querySelector('${first}').hidden`),
      'fresh keyless ad collapse',
    );
    assert.equal(
      await feed.evaluate(
        `document.querySelectorAll('article:not([hidden]):not(:has(${SPONSORED}))').length`,
      ),
      ORGANIC_COUNT,
    );
    // Use the expanded, focusable control instead of clicking through a
    // closed details element. Restore focus to the revealed article.
    assert.equal(
      await feed.evaluate(`(() => {
      const article = document.querySelector('${first}');
      const shadow = article.previousElementSibling.shadowRoot;
      shadow.querySelector('summary').click();
      const button = shadow.querySelector('details button');
      button.focus();
      if (shadow.activeElement !== button) return false;
      button.click();
      return document.activeElement === article;
    })()`),
      true,
      'correction restores focus to the post',
    );
    await waitVisible(feed, until, first, 'correction reveals the first ad');
    await until(
      async () =>
        (await message({ type: 'GET_PUBLIC_STATUS' })).status.sessionActivity
          ?.sponsored?.mistakes === 1,
      'session correction stored',
    );
    const { status } = await message({ type: 'GET_PUBLIC_STATUS' });
    assert.equal(status.provider, null);
    assert.equal(status.consentGranted, false);
    assert.equal(status.credentialConfigured, false);
    assert.equal(status.dailyRequestsUsed, 0);
    assert(status.sessionHiddenCount > 0);
    assert(fixture.providerOrigins.length > 0);
    const permissions =
      await options.evaluate(`Promise.all(${JSON.stringify(fixture.providerOrigins)}.map(origin =>
      (globalThis.browser ?? globalThis.chrome).permissions.contains({origins:[origin]})))`);
    assert.deepEqual(
      permissions,
      fixture.providerOrigins.map(() => false),
    );
    await options.evaluate(
      "document.querySelector('#pause-filtering').click()",
    );
    await until(
      () =>
        feed.evaluate(`!document.querySelector('article[hidden],${OWNED}')`),
      'local pause restores feed',
    );
    await until(
      () =>
        options.evaluate(
          "Boolean(document.querySelector('#resume-local-ads:enabled'))",
        ),
      'ready to resume',
    );
    await options.evaluate(
      "document.querySelector('#resume-local-ads').click()",
    );
    await feed.evaluate(
      `document.querySelectorAll('${first}')[1].scrollIntoView({block:'center'})`,
    );
    await until(
      () => feed.evaluate(`document.querySelectorAll('${first}')[1].hidden`),
      'local resume collapses other ads',
    );
    await waitVisible(
      feed,
      until,
      first,
      'the corrected ad remains visible after Resume',
    );
    assert.equal(
      await feed.evaluate(
        `document.querySelectorAll('article[hidden]:not(:has(${SPONSORED}))').length`,
      ),
      0,
    );
    await message({ type: 'CLEAR_DATA' });
    await until(
      () =>
        feed.evaluate(`!document.querySelector('article[hidden],${OWNED}')`),
      'reset restores all posts',
    );
    assert.equal(
      (await message({ type: 'GET_PUBLIC_STATUS' })).status.sessionHiddenCount,
      0,
    );
    assert.equal(fixture.counters().requests, before.requests);
    assert.equal(
      fixture.counters().unexpectedRequests,
      before.unexpectedRequests,
    );
    return {
      articles: ARTICLE_COUNT,
      organicVisible: ORGANIC_COUNT,
      providerPermissions: permissions.filter(Boolean).length,
      providerRequests: 0,
      corrections: 1,
      pauseAndResume: true,
      reset: true,
    };
  } finally {
    await feed.close();
  }
}

export async function runFeedSoak({
  id,
  page,
  until,
  fixture,
  minutes,
  baseline,
  trace,
  routeSmoke,
  adsSmoke,
}) {
  const manifest = JSON.parse(
    await readFile(join(fixture.unpacked, 'manifest.json'), 'utf8'),
  );
  const manager = await page('chrome://extensions');
  await until(
    () =>
      manager.evaluate(
        'typeof chrome.developerPrivate?.addHostPermission === "function"',
      ),
    'disposable profile permission manager',
  );
  const options = await page(`chrome-extension://${id}/options.html`);
  async function message(request) {
    const reply = await options.evaluate(
      `chrome.runtime.sendMessage({ ...${JSON.stringify(request)}, requestId: crypto.randomUUID(), protocolVersion: 1 })`,
    );
    assert(
      reply && reply.type !== 'ERROR',
      `${request.type}: ${reply?.error?.code}`,
    );
    return reply;
  }
  await until(
    () => options.evaluate('Boolean(document.querySelector(".ci-category"))'),
    'packaged options ready',
  );
  const keyless =
    adsSmoke &&
    (await checkKeyless({ page, until, options, message, fixture }));
  await manager.evaluate(
    `chrome.developerPrivate.addHostPermission(${JSON.stringify(id)}, 'https://api.typesafe.ai/*')`,
  );
  await manager.close();
  await message({
    type: 'SET_PROVIDER',
    provider: 'typesafe',
    model: 'jev-1.14.0',
  });
  const permission = await options.send('Runtime.evaluate', {
    expression:
      "chrome.permissions.request({origins:['https://api.typesafe.ai/*']})",
    userGesture: true,
    awaitPromise: true,
    returnByValue: true,
  });
  assert.equal(
    permission.result.value,
    true,
    'Disposable profile grants the synthetic API origin',
  );
  await message({
    type: 'SET_CREDENTIAL',
    provider: 'typesafe',
    credential: 'synthetic-soak-key',
  });
  const { settings } = await message({ type: 'GET_SETTINGS' });
  await message({
    type: 'SET_PREFERENCES',
    preferences: {
      categoryModes: { ...settings.categoryModes, technical_content: 'hide' },
      languages: settings.languages,
      dailyRequestLimit: 100000,
      estimatedCostCap: null,
    },
  });
  await message({
    type: 'SET_CONSENT',
    consent: {
      version: '1',
      provider: 'typesafe',
      recipientId: 'https://api.typesafe.ai',
      status: 'granted',
      timestamp: Date.now(),
      dataClasses: ['post_text', 'classification_instructions'],
    },
  });
  const feed = await openFeed(page, until);
  const disabled = await measure(feed);
  await feed.evaluate(`(() => {
    window.soakTiming = { count: 0, longestMs: 0, scopeCounts: {} };
    const record = entries => {
      for (const task of entries) {
        ++window.soakTiming.count;
        window.soakTiming.longestMs = Math.max(window.soakTiming.longestMs, task.duration);
        window.soakTiming.scopeCounts[task.name] = (window.soakTiming.scopeCounts[task.name] ?? 0) + 1;
      }
    };
    const observer = new PerformanceObserver(list => record(list.getEntries()));
    observer.observe({type:'longtask'});
    window.finishSoakTiming = () => {
      record(observer.takeRecords());
      observer.disconnect();
      return window.soakTiming;
    };
  })()`);
  assert.equal(fixture.counters().requests, 0);
  await message({
    type: 'SET_ENABLED',
    enabled: true,
    expectedLocalAds: false,
  });
  await until(
    () =>
      feed.evaluate(
        `Boolean(document.querySelector(${JSON.stringify(PLACEHOLDER)}))`,
      ),
    'first classified organic post',
  );
  const activeScroll = await trace('active', () => scrollSample(feed));
  assert.deepEqual(
    activeScroll.viewport,
    baseline.viewport,
    'Matched viewport',
  );
  const initial = await measure(feed);
  const durationMs = minutes * 60000;
  const start = performance.now();
  const checkpoints = [];
  const milestones = [0.25, 0.5, 0.75];
  let halfTime;
  async function checkpoint(key, cycle) {
    const { observation, selector } = await classifyProbe({
      key,
      cycle,
      feed,
      fixture,
      until,
      start,
    });
    const restoreMs = await revealProbe(
      feed,
      until,
      selector,
      `${key} probe restored by Show`,
    );
    checkpoints.push({
      ...observation,
      restoredBy: 'show',
      restoreMs,
    });
  }
  let cycles = 0;
  await checkpoint('start', cycles);
  while (performance.now() - start < durationMs) {
    if ((performance.now() - start) / durationMs >= milestones[0]) {
      const milestone = milestones.shift();
      await checkpoint(`pct${milestone * 100}`, cycles);
      if (milestone === 0.5) halfTime = await measure(feed);
    }
    await feed.evaluate(`(() => {
      const feed = document.querySelector('[role=feed]');
      const card = feed.querySelector('article:not(:has(${SPONSORED}))');
      const reused = ${cycles % 2 === 0} ? card : document.createElement('article');
      if (reused !== card) { reused.className = card.className; card.remove(); }
      reused.setAttribute('data-urn', 'urn:li:activity:${20000 + cycles}');
      const text = document.createElement('div');
      text.className = 'update-components-text';
      text.textContent = 'Synthetic organic compiler project recycled ${cycles}';
      reused.replaceChildren(text);
      feed.appendChild(reused);
      scrollTo(0, document.documentElement.scrollHeight * ${(cycles % 40) / 39});
    })()`);
    ++cycles;
    await delay(CYCLE_MS);
  }
  const elapsedMs = Math.round(performance.now() - start);
  const late = await classifyProbe({
    key: 'end',
    cycle: cycles,
    feed,
    fixture,
    until,
    start,
  });
  const active = await measure(feed);
  const pauseStartedAt = performance.now();
  await message({ type: 'SET_ENABLED', enabled: false });
  await until(
    () =>
      feed.evaluate(
        `!document.querySelector(${JSON.stringify(`article[hidden],${OWNED}`)})`,
      ),
    'pause restores recycled feed',
  );
  await waitVisible(feed, until, late.selector, 'late probe restored by Pause');
  const pauseMs = Math.round(performance.now() - pauseStartedAt);
  checkpoints.push({
    ...late.observation,
    restoredBy: 'pause',
    restoreMs: pauseMs,
  });
  const requestsAtPause = fixture.counters().requests;
  await delay(CYCLE_MS);
  const final = await measure(feed);
  assert.deepEqual(final.feed, {
    articles: ARTICLE_COUNT,
    sponsored: ARTICLE_COUNT / 10,
    hidden: 0,
    owned: 0,
  });
  const counts = fixture.counters();
  assert.equal(counts.unexpectedRequests, 0, 'Unexpected fixture traffic');
  assert.equal(counts.requests, requestsAtPause, 'No new requests after Pause');
  if (minutes >= 30)
    assert.equal(checkpoints.length, 5, 'Every timed liveness probe ran');
  const pageLongTasks = await feed.evaluate('window.finishSoakTiming()');
  await feed.close();
  // Only the disposable, paused fixture may replace history. Restart its
  // worker so the probe also exercises loading the persisted ledger.
  const historySize = Number(process.env.CLEAREDIN_ROUTE_HISTORY ?? 0);
  if (historySize) {
    assert(
      routeSmoke &&
        Number.isInteger(historySize) &&
        historySize > 0 &&
        historySize <= 10000,
    );
    await options.evaluate(`(async () => {
      const key = 'clearedin.usage';
      const ledger = (await chrome.storage.local.get(key))[key];
      const compact = ledger.schemaVersion === 2;
      const sample = (compact ? JSON.parse(ledger.entries) : ledger.entries).at(-1);
      const entries = Array.from({ length: ${historySize} }, (_, i) => compact
        ? ['fixture-' + i, ...sample.slice(1)]
        : { ...sample, requestId: 'fixture-' + i });
      ledger.entries = compact ? JSON.stringify(entries) : entries;
      await chrome.storage.local.set({ [key]: ledger });
    })()`);
    await options.send('ServiceWorker.enable');
    await options.send('ServiceWorker.stopAllWorkers');
    await options.send('ServiceWorker.disable');
    await until(
      async () =>
        (await message({ type: 'GET_PUBLIC_STATUS' })).status
          .dailyRequestsUsed === historySize,
      'restarted worker counted the seeded history',
    );
  }
  const routeRecovery =
    routeSmoke &&
    (await checkReloadFromJobs({ page, until, fixture, message }));
  const adsRule =
    adsSmoke && (await checkAds({ page, until, fixture, message, options }));
  assert.equal(
    fixture.counters().unexpectedRequests,
    0,
    'Unexpected route fixture traffic',
  );
  return {
    version: manifest.version,
    sourceZipSha256: fixture.sourceZipSha256,
    host: {
      os: `${platform()} ${release()}`,
      cpu: cpus()[0]?.model,
      memoryBytes: totalmem(),
    },
    minutes,
    elapsedMs,
    cycles,
    ...counts,
    checkpoints,
    scrollComparison: { baseline, active: activeScroll },
    pageLongTasks,
    disabled,
    initial,
    halfTime,
    active,
    afterPause: final,
    ...(historySize ? { historySize } : {}),
    ...(routeRecovery ? { routeRecovery } : {}),
    ...(adsRule ? { adsRule } : {}),
    ...(keyless ? { keyless } : {}),
  };
}
