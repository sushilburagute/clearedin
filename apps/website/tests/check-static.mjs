import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
const root = new URL('../dist/', import.meta.url);
const files = fs
  .readdirSync(root, { recursive: true })
  .filter((file) => file.endsWith('.html'))
  .map((file) => file.replaceAll(path.sep, '/'));
const guides = files.filter((file) => file.startsWith('docs/'));
const marketing = files.filter((file) => !file.startsWith('docs/'));
const production = process.env.VERCEL_ENV === 'production';
const site = 'https://clearedin.sush.dev';
const indexableUrls = [];
const config = JSON.parse(
  fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'),
);
const docsRule = config.headers.find((rule) => rule.source === '/docs/(.*)');
assert.ok(
  config.headers
    .find((rule) => rule.source === '/(.*)')
    .headers.some(
      (header) => header.key === 'X-Frame-Options' && header.value === 'DENY',
    ),
);
const docsPolicy = docsRule.headers.find(
  (header) => header.key === 'Content-Security-Policy',
).value;
assert.match(docsPolicy, /frame-ancestors 'none'/);
assert.match(docsPolicy, /script-src 'self';/);
const docsRoute = new RegExp('^' + docsRule.source + '$');
assert.ok(docsRoute.test('/docs/_next/static/bootstrap/example.js'));
assert.ok(!docsRoute.test('/demo/'));
assert.equal(marketing.length, 9);
assert.deepEqual(guides.sort(), [
  'docs/api-keys/index.html',
  'docs/filtering/index.html',
  'docs/index.html',
  'docs/troubleshooting/index.html',
]);
for (const file of guides) {
  const html = fs.readFileSync(new URL(file, root), 'utf8');
  const { document } = parseHTML(html);
  const canonical = document.querySelector('link[rel="canonical"]')?.href;
  assert.ok(docsRoute.test(new URL(canonical).pathname));
  const fallback = document.head.firstElementChild;
  assert.equal(fallback?.getAttribute('http-equiv'), 'Content-Security-Policy');
  assert.equal(
    fallback?.getAttribute('content'),
    docsPolicy.replace("; frame-ancestors 'none'", ''),
  );
  assert.equal(canonical, new URL(file.replace(/index\.html$/, ''), site).href);
  indexableUrls.push(canonical);
  assert.equal(
    Boolean(document.querySelector('meta[name="robots"][content="noindex"]')),
    !production,
    file,
  );
  assert.equal(document.querySelectorAll('script:not([src])').length, 0, file);
  assert.ok(
    document.querySelector('script[src^="/docs/_next/static/bootstrap/"]'),
    file,
  );
  assert.ok(document.querySelector('a[href="/docs/filtering/"]'), file);
  assert.ok(document.querySelector('a[href="#nd-page"]'), file);
  assert.ok(
    document.querySelector(
      'main #nd-page[tabindex="-1"][aria-labelledby="guide-title"] h1#guide-title',
    ),
    file,
  );
  assert.equal(
    document.querySelector('script[src*="tag-manager"]'),
    null,
    file,
  );
  assert.ok(
    fs.existsSync(
      new URL('./__next.$oc$slug.__PAGE__.txt', new URL(file, root)),
    ),
    file,
  );
}
for (const file of marketing) {
  const html = fs.readFileSync(
    new URL(file.replaceAll(path.sep, '/'), root),
    'utf8',
  );
  assert.match(html, /lang="en"/);
  assert.match(html, /name="description"/);
  assert.match(html, /name="viewport"/);
  const shouldIndex = production && file !== '404.html';
  assert.equal(
    /<meta name="robots" content="noindex"/.test(html),
    !shouldIndex,
    file,
  );
  assert.match(html, /Skip to content/);
  const analyticsScripts =
    html.match(/<script\b[^>]*\bsrc="\/tag-manager\.js"/g) ?? [];
  assert.equal(analyticsScripts.length, production ? 1 : 0, file);
  const { document } = parseHTML(html);
  const inlineScripts = document.querySelectorAll('script:not([src])');
  if (production && file === 'index.html') {
    assert.equal(inlineScripts.length, 1);
    assert.equal(inlineScripts[0].type, 'application/ld+json');
    assert.deepEqual(JSON.parse(inlineScripts[0].textContent), {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'ClearedIn',
      url: site + '/',
    });
  } else {
    assert.equal(inlineScripts.length, 0, file);
  }
  assert.ok(document.querySelector('link[rel="icon"][sizes="128x128"]'));
  if (file === 'index.html') {
    const photo = document.querySelector('.recruit-image img');
    const preloads = document.querySelectorAll(
      'link[rel="preload"][imagesrcset]',
    );
    assert.equal(preloads.length, 1);
    const [preload] = preloads;
    assert.ok(
      photo && preload,
      'The studio image must be present in the initial HTML.',
    );
    assert.equal(preload.getAttribute('fetchpriority'), 'high');
    assert.equal(preload.getAttribute('media'), '(width > 700px)');
    assert.equal(photo.getAttribute('loading'), 'eager');
    assert.equal(photo.getAttribute('fetchPriority'), 'low');
    assert.equal(
      preload.getAttribute('imagesrcset'),
      photo.getAttribute('srcSet'),
    );
    assert.equal(
      preload.getAttribute('imagesizes'),
      photo.getAttribute('sizes'),
    );
    for (const source of preload.getAttribute('imagesrcset').split(',')) {
      const [url] = source.trim().split(' ');
      assert.ok(fs.existsSync(new URL(url.slice(1), root)), url);
    }
  }
  const meta = (name) =>
    document
      .querySelector(`meta[property="${name}"], meta[name="${name}"]`)
      ?.getAttribute('content');
  const canonical = document
    .querySelector('link[rel="canonical"]')
    ?.getAttribute('href');
  if (file === '404.html') {
    assert.equal(canonical, undefined);
  } else {
    const expected = new URL(
      file.replaceAll(path.sep, '/').replace(/index\.html$/, ''),
      site,
    ).href;
    assert.equal(canonical, expected, file);
    indexableUrls.push(canonical);
    assert.equal(meta('og:url'), canonical);
    assert.equal(meta('twitter:card'), 'summary_large_image');
    for (const prefix of ['og', 'twitter']) {
      assert.equal(meta(prefix + ':title'), document.title);
      assert.equal(meta(prefix + ':description'), meta('description'));
      assert.equal(meta(prefix + ':image'), site + '/sample-feed.png');
      assert.ok(meta(prefix + ':image:alt'));
    }
  }
  assert.ok(document.querySelector('a[href="/privacy/#analytics"]'), file);
  if (file.replaceAll(path.sep, '/') === 'privacy/index.html') {
    assert.equal(
      Boolean(document.querySelector('#analytics-toggle')),
      production,
    );
    if (production) {
      const settings = new Map();
      let reloads = 0;
      const events = new Map();
      runInNewContext(
        fs.readFileSync(new URL('tag-manager.js', root), 'utf8'),
        {
          document,
          localStorage: {
            getItem: (key) => settings.get(key),
            setItem: (key, value) => settings.set(key, value),
            removeItem: (key) => settings.delete(key),
          },
          location: { reload: () => reloads++ },
          addEventListener: (name, callback) => events.set(name, callback),
        },
      );
      const tags = () => document.querySelectorAll('script[src^="https:"]');
      const toggle = document.querySelector('#analytics-toggle');
      assert.equal(tags().length, 0);
      toggle.click();
      events.get('pageshow')();
      assert.equal(tags().length, 1);
      assert.equal(
        tags()[0].src,
        'https://www.googletagmanager.com/gtm.js?id=GTM-NSJV8N2F',
      );
      toggle.click();
      assert.equal(reloads, 1);
      assert.equal(settings.size, 0);
    }
  }
  // Inline style blocks would be blocked by public/_headers.
  assert.doesNotMatch(html, /<style\b/i);
  assert.equal(
    document.querySelector(
      'input[type="password"], input[name*="api-key" i], input[name*="api_key" i], input[name*="apikey" i]',
    ),
    null,
  );
  for (const [, href] of html.matchAll(/href="(\/[^"#]*)"/g)) {
    const target = href.endsWith('/') ? `${href}index.html` : href;
    assert.ok(
      fs.existsSync(new URL(target.slice(1), root)),
      `Broken link in ${file}: ${href}`,
    );
  }
}
const card = fs.readFileSync(new URL('sample-feed.png', root));
assert.equal(card.subarray(1, 4).toString(), 'PNG');
assert.equal(card.readUInt32BE(16), 1200);
assert.equal(card.readUInt32BE(20), 630);
const robots = fs.readFileSync(new URL('robots.txt', root), 'utf8');
const sitemap = new URL('sitemap.xml', root);
assert.equal(fs.existsSync(sitemap), production);
if (production) {
  assert.match(robots, /^Allow: \/$/m);
  assert.ok(robots.includes('Sitemap: ' + site + '/sitemap.xml'));
  const listed = [
    ...fs.readFileSync(sitemap, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g),
  ].map((match) => match[1]);
  assert.deepEqual(listed.sort(), indexableUrls.sort());
} else {
  assert.match(robots, /^Disallow: \/$/m);
  assert.doesNotMatch(robots, /Sitemap:/);
}
const scripts = fs
  .readdirSync(new URL('_astro/', root))
  .filter((file) => file.endsWith('.js'));
assert.ok(scripts.length > 0, 'Demo must bundle its script');
for (const file of scripts) {
  const js = fs.readFileSync(new URL(`_astro/${file}`, root), 'utf8');
  assert.doesNotMatch(
    js,
    /api\.openai\.com|api\.anthropic\.com|api\.typesafe|XMLHttpRequest|\bfetch\s*\(|WebSocket|localStorage/,
  );
}
for (const file of fs.readdirSync(new URL('_astro/', root))) {
  if (!file.endsWith('.css')) continue;
  const css = fs.readFileSync(new URL(`_astro/${file}`, root), 'utf8');
  assert.doesNotMatch(css, /\.ci-app\b/, 'Website ships only shared UI tokens');
}
console.log(
  `Website static checks passed: ${files.length} pages, internal links, metadata and offline bundle.`,
);
