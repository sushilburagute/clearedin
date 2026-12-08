import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { createMDX } from 'fumadocs-mdx/next';

async function hashSource(hash, directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));
  for (const entry of entries) {
    const url = new URL(
      entry.name + (entry.isDirectory() ? '/' : ''),
      directory,
    );
    hash.update(entry.name);
    if (entry.isDirectory()) await hashSource(hash, url);
    else hash.update(await readFile(url));
  }
}

export default createMDX()({
  basePath: '/docs',
  output: 'export',
  trailingSlash: true,
  poweredByHeader: false,
  // The archived source must reproduce the same static output.
  async generateBuildId() {
    const hash = createHash('sha256');
    for (const file of [
      'next.config.mjs',
      'package.json',
      'postcss.config.mjs',
      'tsconfig.json',
      '../../pnpm-lock.yaml',
    ]) {
      hash.update(await readFile(new URL(file, import.meta.url)));
    }
    for (const directory of ['app/', 'content/', 'lib/']) {
      await hashSource(hash, new URL(directory, import.meta.url));
    }
    return hash.digest('hex').slice(0, 24);
  },
});
