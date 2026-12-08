import { readFile, writeFile } from 'node:fs/promises';
import { defineConfig } from 'astro/config';
import { copyDocs } from './copy-docs.mjs';
import deployment from './vercel.json' with { type: 'json' };

const site = new URL('https://clearedin.sush.dev');

async function writeStaticPolicies(dir, pages) {
  const [marketing, guides] = deployment.headers.flatMap(({ headers }) =>
    headers
      .filter(({ key }) => key === 'Content-Security-Policy')
      .map(({ value }) => value),
  );
  const groups = new Map([
    ['/docs', guides],
    ['/docs/*', guides],
  ]);
  for (const { pathname } of pages) {
    const url = /^404(?:\.html)?\/?$/.test(pathname)
      ? '/404.html'
      : new URL(pathname, site).pathname;
    groups.set(url, marketing);
    if (!url.endsWith('.html')) {
      const directory = url.endsWith('/') ? url : `${url}/`;
      groups.set(directory, marketing);
      groups.set(`${directory}index.html`, marketing);
      if (directory !== '/') groups.set(directory.slice(0, -1), marketing);
    }
  }
  const file = new URL('_headers', dir);
  const shared = await readFile(file, 'utf8');
  const policies = Array.from(
    groups,
    ([url, value]) => `${url}\n  Content-Security-Policy: ${value}\n`,
  ).join('\n');
  await writeFile(file, `${shared.trimEnd()}\n\n${policies}`);
}

export default defineConfig({
  site: site.href,
  output: 'static',
  trailingSlash: 'always',
  integrations: [
    {
      name: 'public-crawl-files',
      hooks: {
        'astro:build:done': async ({ dir, pages }) => {
          const docs = await copyDocs(dir);
          await writeStaticPolicies(dir, pages);
          const production = process.env.VERCEL_ENV === 'production';
          let robots = 'User-agent: *\nDisallow: /\n';
          if (production) {
            const urls = [
              ...pages
                .filter((page) => !/^404(?:\.html)?\/?$/.test(page.pathname))
                .map((page) => page.pathname),
              ...docs,
            ].map((pathname) => new URL(pathname, site).href);
            const xml =
              '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
              urls
                .map((url) => '  <url><loc>' + url + '</loc></url>')
                .join('\n') +
              '\n</urlset>\n';
            await writeFile(new URL('sitemap.xml', dir), xml);
            robots =
              'User-agent: *\nAllow: /\nSitemap: ' +
              new URL('/sitemap.xml', site).href +
              '\n';
          }
          await writeFile(new URL('robots.txt', dir), robots);
        },
      },
    },
  ],
  // The site's Content Security Policy allows scripts loaded from local files.
  vite: { build: { assetsInlineLimit: 0 } },
  devToolbar: { enabled: false },
});
