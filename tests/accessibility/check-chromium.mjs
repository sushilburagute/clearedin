import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { on } from 'node:events';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// Keep the optional browser tools outside the extension and website dependency graphs.
const tooling = new URL('../../artifacts/accessibility/', import.meta.url);
const require = createRequire(new URL('package.json', tooling));
const { chromium } = require('playwright-core');
const axe = require('axe-core');
const extension = fileURLToPath(
  new URL('../../apps/extension/.output/chrome-mv3/', import.meta.url),
);
const website = fileURLToPath(
  new URL('../../apps/website/dist/', import.meta.url),
);
const origin = 'https://clearedin.invalid';

function bundle(root) {
  const digest = createHash('sha256');
  const files = new Map();
  for (const entry of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files.set('/' + path.slice(root.length).replaceAll('\\', '/'), path);
  }
  for (const name of [...files.keys()].sort()) {
    digest
      .update(name)
      .update('\0')
      .update(readFileSync(files.get(name)))
      .update('\0');
  }
  return { files, sha256: digest.digest('hex') };
}
const site = bundle(website);
const report = {
  platform: process.platform,
  browser: '',
  axe: axe.version,
  extensionSha256: bundle(extension).sha256,
  websiteSha256: site.sha256,
  scans: [],
  blockedRequests: 0,
};

// Return rule IDs and selectors only. Do not retain page contents or form values.
async function audit() {
  const { violations, incomplete } = await globalThis.axe.run(document, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    },
    resultTypes: ['violations'],
  });
  return {
    width: globalThis.innerWidth,
    overflow: document.documentElement.scrollWidth > globalThis.innerWidth,
    violations: violations.map((rule) => ({
      id: rule.id,
      targets: rule.nodes.map((node) => node.target),
    })),
    manual: incomplete.map((rule) => rule.id),
  };
}

async function scan(page, name) {
  await page.evaluate(axe.source);
  report.scans.push({ name, ...(await page.evaluate(audit)) });
}

async function focus(page, selector) {
  await page.waitForFunction(
    (target) => document.activeElement?.matches(target),
    selector,
  );
  assert(
    await page
      .locator(':focus')
      .evaluate(
        (el) => globalThis.getComputedStyle(el).outlineStyle !== 'none',
      ),
    selector,
  );
}

async function websiteChecks(page, routes) {
  for (const route of routes) {
    await page.goto(origin + route);
    await scan(page, route);
    await page.keyboard.press('Tab');
    assert.match(
      await page.locator(':focus').innerText(),
      /skip to content/i,
      route,
    );
    await page.keyboard.press('Enter');
    await focus(page, route.startsWith('/docs/') ? '#nd-page' : '#main');
    if (route === '/') {
      await page.getByRole('button', { name: 'Hide ads' }).press('Enter');
      await scan(page, 'Home with hidden ads');
      await page.locator('#sample-sponsored [data-reveal]').press('Enter');
      await focus(page, '#sample-sponsored');
    }
    if (route === '/demo/') {
      await page
        .getByRole('combobox', { name: 'Ads', exact: true })
        .press('ArrowDown');
      await page.locator('#result-sponsored a').press('Enter');
      await focus(page, '#post-sponsored');
      await scan(page, 'Demo with rule outcomes');
      await page
        .getByRole('button', { name: /Show this post.*Sponsored course/ })
        .press('Enter');
      await focus(page, '#post-sponsored');
      assert(await page.locator('#post-sponsored [data-body]').isVisible());
    }
  }
}

// A normal tab cannot exercise popup privileges. Attach only to this disposable
// profile's real toolbar popup and read its native Chrome accessibility tree.
async function toolbar(context, page, url, controls) {
  const client = await context.browser().newBrowserCDPSession();
  await page.evaluate(() => globalThis.chrome.action.openPopup());
  const popup = (await client.send('Target.getTargets')).targetInfos.find(
    (t) => t.url === url,
  );
  assert(popup, 'Missing toolbar popup');
  const { sessionId } = await client.send('Target.attachToTarget', {
    targetId: popup.targetId,
  });
  let sequence = 0;
  async function command(method, params = {}) {
    const id = ++sequence;
    const messages = on(client, 'Target.receivedMessageFromTarget', {
      signal: AbortSignal.timeout(15000),
    });
    try {
      await client.send('Target.sendMessageToTarget', {
        sessionId,
        message: JSON.stringify({ id, method, params }),
      });
      for await (const [event] of messages) {
        if (event.sessionId !== sessionId) continue;
        const response = JSON.parse(event.message);
        if (response.id !== id) continue;
        assert(!response.error, method);
        return response.result;
      }
    } finally {
      await messages.return();
    }
  }
  async function evaluate(expression) {
    const result = await command('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    assert(!result.exceptionDetails, 'Failed to evaluate toolbar check');
    return result.result.value;
  }
  try {
    await page.waitForFunction(() =>
      globalThis.chrome.extension
        .getViews({ type: 'popup' })[0]
        ?.document.querySelector('.ci-popup h2'),
    );
    await evaluate(axe.source);
    for (const name of controls) {
      const { nodes } = await command('Accessibility.getFullAXTree');
      assert(
        nodes.some(
          (node) => node.role.value === 'button' && node.name?.value === name,
        ),
        name,
      );
      // A narrow viewport can wrap every word without horizontal overflow.
      // A tab-sized preview misses Chromium's initial popup autosizing.
      await page.waitForFunction(() => {
        const popup = globalThis.chrome.extension.getViews({
          type: 'popup',
        })[0];
        const box = popup?.document
          .querySelector('.ci-popup button')
          ?.getBoundingClientRect();
        return (
          box &&
          popup.innerWidth >= 320 &&
          box.top >= 0 &&
          box.bottom <= popup.innerHeight
        );
      });
      report.scans.push({
        name: 'Toolbar ' + name,
        height: await evaluate('innerHeight'),
        ...(await evaluate(`(${audit.toString()})()`)),
      });
      if (name === 'Pause filtering') {
        await evaluate(
          `[...document.querySelectorAll('button')].find(b=>b.innerText==='Pause filtering').focus()`,
        );
        for (const type of ['rawKeyDown', 'char', 'keyUp']) {
          await command('Input.dispatchKeyEvent', {
            type,
            key: 'Enter',
            code: 'Enter',
            text: '\r',
            windowsVirtualKeyCode: 13,
          });
        }
        await page.waitForFunction(
          () =>
            globalThis.chrome.extension.getViews({ type: 'popup' })[0]?.document
              .activeElement.innerText === 'Resume filtering',
        );
      }
    }
  } finally {
    await client.detach();
    await page.evaluate(() =>
      globalThis.chrome.extension.getViews({ type: 'popup' })[0]?.close(),
    );
    await page.waitForFunction(
      () =>
        globalThis.chrome.extension.getViews({ type: 'popup' }).length === 0,
    );
  }
}

async function settings(context, page, base, checkPopup) {
  await page.goto(base + '/options.html');
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('Hide ads without a key').waitFor();
  await scan(page, 'Fresh settings');
  if (checkPopup)
    await toolbar(context, page, base + '/popup.html', [
      'Set up feed filtering',
    ]);
  await button('Hide ads without a key').press('Enter');
  await focus(page, '#pause-filtering');
  assert.match(
    await page
      .locator('[aria-labelledby="activity-title"] [role="status"]')
      .innerText(),
    /Ads-only filtering enabled/,
  );
  await scan(page, 'Local Ads');
  if (checkPopup)
    await toolbar(context, page, base + '/popup.html', [
      'Pause filtering',
      'Resume filtering',
    ]);
  else {
    await page.keyboard.press('Enter');
    await focus(page, '#resume-local-ads');
  }
  await button('Resume ad filtering').press('Enter');
  await focus(page, '#pause-filtering');
  await button('Job hunt').press('Enter');
  assert.equal(await button('Job hunt').getAttribute('aria-pressed'), 'true');
  await scan(page, 'Draft preset');
  await button('Discard').press('Enter');
  await focus(page, '#save-preferences');
  await button('Networking').press('Enter');
  await button('Save rules and limits').press('Enter');
  await focus(page, '#save-preferences');
  assert.match(
    await page.locator('#save-preferences [role=status]').innerText(),
    /saved/,
  );
  await page.getByRole('checkbox', { name: /clear all local/ }).press('Space');
  await button('Clear all data').press('Enter');
  await focus(page, '#data-title');
}

const context = await chromium.launchPersistentContext('', {
  headless: true,
  channel: 'chromium',
  reducedMotion: 'reduce',
  args: [
    '--disable-background-networking',
    '--disable-extensions-except=' + extension,
    '--load-extension=' + extension,
  ],
});
try {
  report.browser = context.browser().version();
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent('serviceworker', { timeout: 10000 }));
  const base = 'chrome-extension://' + new URL(worker.url()).host;
  await context.route(/^https?:/, (route) => {
    const url = new URL(route.request().url());
    const file = site.files.get(
      decodeURIComponent(url.pathname) +
        (url.pathname.endsWith('/') ? 'index.html' : ''),
    );
    if (url.origin === origin && file) return route.fulfill({ path: file });
    report.blockedRequests++;
    return route.abort();
  });
  const routes = [...site.files.keys()]
    .filter((name) => name.endsWith('.html'))
    .map((name) => name.replace(/index\.html$/, ''))
    .sort();
  assert.equal(routes.length, 13);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  for (const width of [1440, 1024, 768, 375, 320]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 640 });
    await page.emulateMedia({
      colorScheme: width === 375 ? 'dark' : 'light',
      forcedColors: width === 320 ? 'active' : 'none',
    });
    await websiteChecks(page, routes);
    await settings(context, page, base, width === 1440);
  }
  mkdirSync(tooling, { recursive: true });
  const output = new URL('chromium-audit.json', tooling);
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  console.log('Accessibility report', fileURLToPath(output));
  assert.equal(report.blockedRequests, 0);
  assert.deepEqual(
    report.scans.filter((scan) => scan.overflow || scan.violations.length),
    [],
  );
  console.log(
    'Passed',
    report.scans.length,
    'axe and reflow checks. Inspect manual findings separately.',
  );
} finally {
  await context.close();
}
