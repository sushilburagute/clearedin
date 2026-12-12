import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unpackZip, websiteArchive, zipEntries } from './release-zip.mjs';
import { storeReview } from './store-review.mjs';

await rm('.release/rebuild.json', { force: true });
const inventory = JSON.parse(await readFile('.release/inventory.json', 'utf8'));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const expected = new Map(
  inventory.artifacts.map((entry) => [entry.file, entry.sha256]),
);
const source = await readFile('.release/repository-source.zip');
assert.equal(
  hash(source),
  expected.get('repository-source.zip'),
  'Source ZIP hash',
);
// The verifier runs from the candidate checkout. Validate every source file
// against that independent Git tree before executing the archived build.
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
  encoding: 'utf8',
}).trim();
assert.equal(
  inventory.sourceCommit,
  sourceCommit,
  'Check out the commit being verified',
);
const tracked = zipEntries(
  execFileSync('git', ['archive', '--format=zip', sourceCommit], {
    maxBuffer: 64 * 1024 * 1024,
  }),
);
const listed = new Map(
  inventory.sourceFiles.map(({ file, sha256 }) => [file, sha256]),
);
const archived = zipEntries(source);
assert.equal(
  listed.size,
  inventory.sourceFiles.length,
  'Duplicate inventoried source file',
);
assert.equal(listed.size, tracked.size, 'Inventoried source file count');
assert.equal(archived.size, tracked.size, 'Archived source file count');
for (const [file, bytes] of tracked) {
  assert(archived.get(file)?.equals(bytes), `Source differs from Git: ${file}`);
  assert.equal(
    listed.get(file),
    hash(bytes),
    `Source inventory differs: ${file}`,
  );
}
const directory = await mkdtemp(join(tmpdir(), 'clearedin-rebuild-'));
try {
  const entries = await unpackZip(source, directory);
  const node = entries.get('.node-version').toString().trim();
  const { packageManager } = JSON.parse(entries.get('package.json'));
  assert.equal(process.versions.node, node, 'Use the archived Node version');
  const cwd = directory;
  const pnpm = execSync('pnpm --version', { cwd, encoding: 'utf8' }).trim();
  assert.equal(`pnpm@${pnpm}`, packageManager);
  execSync('pnpm install --frozen-lockfile', { cwd, stdio: 'inherit' });
  const browsers = [];
  const packages = new Map();
  for (const browser of ['chrome', 'firefox']) {
    execSync(`pnpm package:${browser}`, { cwd, stdio: 'inherit' });
    const candidates = [...expected.keys()].filter((name) =>
      name.endsWith(`-${browser}.zip`),
    );
    assert.equal(candidates.length, 1);
    const [file] = candidates;
    assert.match(file, /^[a-zA-Z0-9._-]+$/);
    const delivered = await readFile(join('.release', file));
    assert.equal(
      hash(delivered),
      expected.get(file),
      `Inventory hash for ${file}`,
    );
    const rebuilt = await readFile(join(cwd, 'apps/extension/.output', file));
    assert.equal(
      hash(rebuilt),
      hash(delivered),
      `Rebuilt ZIP differs: ${file}`,
    );
    browsers.push({ file, sha256: hash(rebuilt) });
    packages.set(browser, rebuilt);
  }
  const review = await readFile('.release/store-review.zip');
  assert.equal(
    hash(review),
    expected.get('store-review.zip'),
    'Store review ZIP hash',
  );
  assert.equal(
    hash(storeReview(sourceCommit, archived, packages)),
    hash(review),
    'Store materials differ',
  );
  const website = await readFile('.release/website.zip');
  assert.equal(hash(website), expected.get('website.zip'), 'Website ZIP hash');
  // Older review bundles predate the explicit build environment field.
  const websiteEnvironment =
    inventory.websiteEnvironment ??
    (zipEntries(website).has('sitemap.xml') ? 'production' : 'preview');
  assert(
    ['preview', 'production'].includes(websiteEnvironment),
    'Invalid website environment',
  );
  execSync('pnpm --filter @clearedin/website build', {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, VERCEL_ENV: websiteEnvironment },
  });
  const rebuiltSite = await websiteArchive(join(cwd, 'apps/website/dist'));
  // Compare file bytes so archives created with older entry ordering still verify.
  const deliveredFiles = zipEntries(website);
  const rebuiltFiles = zipEntries(rebuiltSite);
  assert.deepEqual(
    [...rebuiltFiles.keys()].sort(),
    [...deliveredFiles.keys()].sort(),
    'Website file list',
  );
  for (const [file, bytes] of rebuiltFiles) {
    assert.equal(
      hash(bytes),
      hash(deliveredFiles.get(file)),
      `Website rebuild differs: ${file}`,
    );
  }
  await writeFile(
    '.release/rebuild.json',
    JSON.stringify(
      {
        sourceCommit,
        sourceSha256: hash(source),
        node,
        pnpm,
        platform: process.platform,
        browsers,
        storeReviewSha256: hash(review),
        website: { environment: websiteEnvironment, sha256: hash(website) },
      },
      null,
      2,
    ) + '\n',
  );
  console.log(
    'Both browser ZIPs and all website files reproduced from the archived monorepo.',
  );
} finally {
  await rm(directory, { recursive: true, force: true, maxRetries: 3 });
}
