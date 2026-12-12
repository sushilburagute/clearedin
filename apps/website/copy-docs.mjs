import { createHash } from 'node:crypto';
import {
  cp,
  mkdir,
  readFile,
  readdir,
  rename,
  writeFile,
} from 'node:fs/promises';

export async function copyDocs(siteDirectory) {
  const source = new URL('../docs/out/', import.meta.url);
  const docs = new URL('docs/', siteDirectory);
  const bootstrap = new URL('_next/static/bootstrap/', docs);
  await cp(source, docs, {
    recursive: true,
    filter: (file) => !/[\\/](?:404(?:\.html)?|_not-found)$/.test(file),
  });
  await mkdir(bootstrap, { recursive: true });

  const files = (await readdir(docs, { recursive: true }))
    .map((file) => file.replaceAll('\\', '/'))
    .sort();
  // On Windows, Next can export nested segment files even though its router
  // requests the dot-separated filenames used on POSIX static hosts.
  for (const file of files) {
    const flat = file.replace(
      /(^|\/)(__next\.[^/]+\/.+\.txt)$/,
      (_, directory, segment) => directory + segment.replaceAll('/', '.'),
    );
    if (flat !== file) await rename(new URL(file, docs), new URL(flat, docs));
  }
  const pages = files.filter((file) => file.endsWith('index.html'));

  // Next emits hydration data inline. Serve that build output as same-origin
  // scripts so the site keeps its script policy and the router still hydrates.
  const scripts = new Map();
  const config = JSON.parse(
    await readFile(new URL('./vercel.json', import.meta.url), 'utf8'),
  );
  const policy = config.headers
    .find((rule) => rule.source === '/docs/(.*)')
    .headers.find((header) => header.key === 'Content-Security-Policy').value;
  // Static hosts can omit headers. Apply the same restrictions before any
  // resources load, excluding frame-ancestors which only works in a header.
  const fallback = policy
    .split('; ')
    .filter((d) => !d.startsWith('frame-ancestors '))
    .join('; ');
  for (const file of pages) {
    const page = new URL(file, docs);
    const html = (await readFile(page, 'utf8')).replace(
      /<script\b([^>]*)>([\s\S]*?)<\/script>/g,
      (tag, attributes, script) => {
        if (!script || /\bsrc=/.test(attributes)) return tag;
        const asset = `${createHash('sha256').update(script).digest('hex')}.js`;
        scripts.set(asset, script);
        return `<script${attributes} src="/docs/_next/static/bootstrap/${asset}"></script>`;
      },
    );
    await writeFile(
      page,
      html.replace(
        '<head>',
        `<head><meta http-equiv="Content-Security-Policy" content="${fallback}"/>`,
      ),
    );
  }
  await Promise.all(
    Array.from(scripts, ([file, script]) =>
      writeFile(new URL(file, bootstrap), script),
    ),
  );

  return pages.map((file) => `docs/${file.replace(/index\.html$/, '')}`);
}
