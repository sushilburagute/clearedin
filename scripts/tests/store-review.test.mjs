import { crc32 } from 'node:zlib';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { zip, zipEntries } from '../release-zip.mjs';
import { storeReview } from '../store-review.mjs';

async function inputs() {
  const source = new Map();
  for (const file of [
    'store-listing.md',
    'data-disclosures.md',
    ...['setup', 'ads', 'options'].map(
      (name) => 'assets/' + name + '-1280x800.png',
    ),
  ]) {
    const path = 'docs/release/' + file;
    source.set(path, await readFile(path));
  }
  const icon = await readFile('apps/extension/public/icon/128.png');
  const packages = new Map();
  const metadata = {
    version: '0.1.0',
    name: 'Test',
    description:
      'Hide labeled ads locally on the LinkedIn home feed. Other categories require your own provider key and consent.',
    permissions: ['storage'],
    optional_host_permissions: [
      'https://api.typesafe.ai/*',
      'https://api.openai.com/*',
      'https://api.anthropic.com/*',
    ],
    icons: { 128: 'icon.png' },
  };
  function archive(manifest) {
    return zip([
      { name: 'manifest.json', bytes: Buffer.from(JSON.stringify(manifest)) },
      { name: 'icon.png', bytes: icon },
    ]);
  }
  packages.set('chrome', archive(metadata));
  packages.set(
    'firefox',
    archive({
      ...metadata,
      browser_specific_settings: {
        gecko: {
          id: 'test',
          data_collection_permissions: {
            required: ['none'],
            optional: ['authenticationInfo', 'websiteContent'],
          },
        },
      },
    }),
  );
  return { source, packages, metadata, archive };
}

test('review bundle lists both package digests and only the intended store files', async () => {
  const { source, packages } = await inputs();
  source.set(
    'docs/release/assets/private.txt',
    Buffer.from('must not be shipped'),
  );
  const result = storeReview('test', source, packages);
  const files = zipEntries(result);
  assert.equal(files.size, 7);
  const summary = JSON.parse(files.get('manifest-summary.json'));
  assert.equal(summary.status, 'development-only');
  assert.equal(summary.sourceCommit, 'test');
  assert.match(summary.browsers.firefox.packageSha256, /^[a-f0-9]{64}$/);
  assert.notEqual(
    summary.browsers.chrome.packageSha256,
    summary.browsers.firefox.packageSha256,
  );
  assert(result.equals(storeReview('test', source, packages)));
});
test('reject stale descriptions, permissions, versions and wrong screenshot sizes', async () => {
  const { source, packages, metadata, archive } = await inputs();
  for (const patch of [
    { version: '1.0.0' },
    { description: 'old' },
    { optional_host_permissions: [] },
    { host_permissions: ['https://example.invalid/*'] },
  ]) {
    const changed = new Map(packages);
    changed.set('chrome', archive({ ...metadata, ...patch }));
    assert.throws(() => storeReview('test', source, changed));
  }
  source.set(
    'docs/release/assets/setup-1280x800.png',
    await readFile('apps/extension/public/icon/128.png'),
  );
  assert.throws(() => storeReview('test', source, packages), /dimensions/);
});
test('reject screenshot headers without pixels and damaged PNG data', async () => {
  const { source, packages } = await inputs();
  const name = 'docs/release/assets/setup-1280x800.png';
  const bytes = source.get(name);
  source.set(name, bytes.subarray(0, 24));
  assert.throws(() => storeReview('test', source, packages), /Truncated PNG/);
  const wrongDepth = Buffer.from(bytes);
  wrongDepth[24] = 16;
  wrongDepth.writeUInt32BE(crc32(wrongDepth.subarray(12, 29)), 29);
  source.set(name, wrongDepth);
  assert.throws(
    () => storeReview('test', source, packages),
    /Unsupported PNG format/,
  );
  bytes[bytes.length - 19] ^= 1;
  source.set(name, bytes);
  assert.throws(() => storeReview('test', source, packages), /PNG checksum/);
});
