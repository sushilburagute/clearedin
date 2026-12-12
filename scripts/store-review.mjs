import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { crc32, inflateSync } from 'node:zlib';
import { PROVIDER_CATALOG } from '../packages/providers/src/catalog.ts';
import { zip, zipEntries } from './release-zip.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function checkImage(bytes, width, height, name) {
  assert(
    bytes?.length >= 24 &&
      bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    'Expected PNG: ' + name,
  );
  assert.deepEqual(
    [bytes.readUInt32BE(16), bytes.readUInt32BE(20)],
    [width, height],
    'Check dimensions: ' + name,
  );
  // The header survives a truncated capture. Check chunk boundaries, CRCs
  // and actual compressed image data before including a file in the bundle.
  const data = [];
  for (let start = 8; start + 12 <= bytes.length;) {
    const end = start + 8 + bytes.readUInt32BE(start);
    assert(end + 4 <= bytes.length, 'Truncated PNG: ' + name);
    const type = bytes.toString('ascii', start + 4, start + 8);
    if (start === 8) assert.equal(type, 'IHDR');
    if (type === 'IHDR') {
      // The captured artwork uses 8-bit, non-interlaced RGB or RGBA.
      assert(
        start === 8 &&
          end === 29 &&
          bytes[24] === 8 &&
          [2, 6].includes(bytes[25]) &&
          bytes[26] === 0 &&
          bytes[27] === 0 &&
          bytes[28] === 0,
        'Unsupported PNG format: ' + name,
      );
    }
    assert.equal(
      crc32(bytes.subarray(start + 4, end)),
      bytes.readUInt32BE(end),
      'PNG checksum: ' + name,
    );
    if (type === 'IDAT') data.push(bytes.subarray(start + 8, end));
    if (type === 'IEND') {
      assert(
        end === start + 8 && end + 4 === bytes.length && data.length,
        'Incomplete PNG: ' + name,
      );
      const stride = 1 + width * (bytes[25] === 2 ? 3 : 4);
      const pixels = inflateSync(Buffer.concat(data), {
        maxOutputLength: height * stride,
      });
      assert.equal(
        pixels.length,
        height * stride,
        'Missing PNG pixels: ' + name,
      );
      for (let i = 0; i < pixels.length; i += stride)
        assert(pixels[i] <= 4, 'Invalid PNG row filter: ' + name);
      return;
    }
    start = end + 4;
  }
  assert.fail('Truncated PNG: ' + name);
}

// Read only from the archived candidate. Never include a developer profile,
// browser logs or arbitrary files from a screenshots directory.
export function storeReview(sourceCommit, source, browsers) {
  const files = [];
  const archived = (name) => {
    const bytes = source.get('docs/release/' + name);
    assert(bytes, 'Missing release material: ' + name);
    return bytes;
  };
  const listing = archived('store-listing.md');
  const copy = listing.toString('utf8').replaceAll('\r\n', '\n');
  const short = copy.match(/## Short description\n\n([^\n]+)/)?.[1];
  assert(short, 'Store description is missing');
  files.push(
    { name: 'listing.md', bytes: listing },
    { name: 'data-disclosures.md', bytes: archived('data-disclosures.md') },
  );
  for (const view of ['setup', 'ads', 'options']) {
    const name = view + '-1280x800.png';
    const bytes = archived('assets/' + name);
    checkImage(bytes, 1280, 800, name);
    assert(copy.includes(name), 'Missing screenshot caption: ' + name);
    files.push({ name, bytes });
  }
  const origins = Object.values(PROVIDER_CATALOG)
    .map((p) => new URL(p.endpoint).origin + '/*')
    .sort();
  const summary = {
    status: 'development-only',
    sourceCommit,
    providers: PROVIDER_CATALOG,
    browsers: {},
  };
  for (const family of ['chrome', 'firefox']) {
    const bytes = browsers.get(family);
    assert(bytes, 'Missing package: ' + family);
    const content = zipEntries(bytes);
    const manifest = JSON.parse(content.get('manifest.json'));
    assert.equal(
      manifest.description,
      short,
      'Store description differs from ' + family,
    );
    assert.deepEqual(
      [...manifest.optional_host_permissions].sort(),
      origins,
      'Check provider disclosure',
    );
    assert.deepEqual(manifest.permissions, ['storage']);
    assert.deepEqual(manifest.host_permissions ?? [], []);
    const gecko = manifest.browser_specific_settings?.gecko;
    if (family === 'firefox') {
      assert.deepEqual(
        gecko?.data_collection_permissions,
        {
          required: ['none'],
          optional: ['authenticationInfo', 'websiteContent'],
        },
        'Check Firefox data disclosure',
      );
    }
    const icon = content.get(manifest.icons['128']);
    checkImage(icon, 128, 128, 'icon');
    if (family === 'chrome') files.push({ name: 'icon-128.png', bytes: icon });
    else {
      assert(
        icon.equals(files.find((file) => file.name === 'icon-128.png').bytes),
        'Store icons differ',
      );
      assert.equal(
        manifest.version,
        summary.browsers.chrome.version,
        'Browser versions differ',
      );
    }
    summary.browsers[family] = {
      packageSha256: sha256(bytes),
      name: manifest.name,
      version: manifest.version,
      permissions: manifest.permissions,
      optionalHosts: manifest.optional_host_permissions,
      contentScripts: manifest.content_scripts,
      gecko,
    };
  }
  files.push({
    name: 'manifest-summary.json',
    bytes: Buffer.from(JSON.stringify(summary, null, 2) + '\n'),
  });
  return zip(files);
}
