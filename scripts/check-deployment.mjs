import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

// Public read-only probe. Never follow a redirect, execute a remote script
// or supply a cookie, browser profile or provider credential.
const origin = 'https://clearedin.sush.dev';
const paths = [
  '/',
  '/demo/',
  '/how-it-works/',
  '/install/',
  '/setup/',
  '/privacy/',
  '/support/',
  '/changelog/',
  '/docs/',
  '/docs/api-keys/',
  '/docs/filtering/',
  '/docs/troubleshooting/',
];
async function get(path, status = 200) {
  const url = new URL(path, origin);
  assert.equal(url.origin, origin);
  const response = await fetch(url, {
    redirect: 'manual',
    credentials: 'omit',
    signal: AbortSignal.timeout(12000),
  });
  assert.equal(response.status, status, path);
  return response;
}

async function page(path, missing = false) {
  const response = await get(path, missing ? 404 : 200);
  const { document } = parseHTML(await response.text());
  const headers = response.headers;
  const csp = headers.get('content-security-policy') ?? '';
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headers.get('referrer-policy'), 'no-referrer');
  assert.equal(document.querySelectorAll('h1').length, 1, path);
  const robots = document.querySelector('meta[name="robots"]')?.content ?? '';
  assert.equal(/noindex/i.test(robots), missing, path);
  if (!missing)
    assert.equal(
      document.querySelector('link[rel="canonical"]')?.href,
      origin + path,
    );
  assert.equal(document.querySelector('script[src^="http"]'), null, path);
  for (const directive of [
    "default-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ])
    assert(csp.includes(directive), path + ' missing ' + directive);
  if (path.startsWith('/docs/')) {
    assert.match(csp, /script-src 'self';/);
    assert(!csp.includes('googletagmanager'));
  }
  if (path === '/demo/') {
    assert.equal(document.querySelectorAll('[data-category]').length, 12);
    assert.equal(document.querySelectorAll('.demo-post').length, 14);
    console.log(
      'Demo includes inline outcomes:',
      !!document.querySelector('.rule-result'),
    );
  }
  if (path === '/privacy/') assert(document.querySelector('#analytics-toggle'));
  if (path === '/') {
    const asset = document
      .querySelector('link[rel="stylesheet"]')
      ?.getAttribute('href');
    assert(asset?.startsWith('/_astro/'));
    const css = await get(asset);
    assert.match(css.headers.get('cache-control') ?? '', /immutable/);
    await css.body.cancel();
    const image = await get('/sample-feed.png');
    assert.match(image.headers.get('content-type') ?? '', /^image\/png/);
    await image.body.cancel();
  }
}

export async function checkDeployment() {
  const robots = await (await get('/robots.txt')).text();
  assert(robots.includes('Sitemap: ' + origin + '/sitemap.xml'));
  assert(!/^Disallow:\s*\/\s*$/im.test(robots));
  const sitemap = await (await get('/sitemap.xml')).text();
  assert.deepEqual(
    [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)]
      .map((match) => match[1])
      .sort(),
    paths.map((path) => origin + path).sort(),
  );
  const failures = [];
  for (const path of [...paths, '/missing-release-probe/']) {
    try {
      await page(path, path === '/missing-release-probe/');
    } catch (error) {
      failures.push([path, error.message]);
    }
  }
  assert.deepEqual(failures, []);
  console.log(
    'Production routes, canonicals, headers, robots, sitemap, stylesheet, social image and 404 passed.',
  );
}
if (import.meta.main) await checkDeployment();
