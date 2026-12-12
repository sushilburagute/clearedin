import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  MAX_POST_CHARACTERS,
  REMOTE_CATEGORY_IDS,
} from '../../packages/contracts/src/primitives.ts';
import {
  CATEGORY_DEFINITIONS,
  TAXONOMY_VERSION,
} from '../../packages/taxonomy/src/definitions.ts';
import { preflight } from './annotations.mjs';

const rubric = CATEGORY_DEFINITIONS.filter((item) => item.source === 'model');
const digest = (value) => createHash('sha256').update(value).digest('hex');
const exact = (value, keys) =>
  value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));
function check(valid, message) {
  if (!valid) throw new Error(message);
}

export async function practiceSource() {
  const lines = await readFile(
    new URL('./practice.txt', import.meta.url),
    'utf8',
  );
  const rows = [];
  for (const [group, part] of lines
    .trim()
    .split(/\r?\n\r?\n/)
    .entries()) {
    const [split, ...posts] = part.split(/\r?\n/);
    for (const text of posts)
      rows.push({
        id: 'e' + (rows.length + 1),
        templateGroup: 'g' + (group + 1),
        split,
        text,
      });
  }
  return {
    schemaVersion: 3,
    provenance: 'synthetic',
    resultOrigin: 'fixture',
    corpusVersion: 'offline-practice-1',
    taxonomyVersion: TAXONOMY_VERSION,
    provider: 'none',
    model: 'none',
    promptVersion: 'practice',
    thresholdVersion: 'practice',
    preferenceProfileVersion: 'practice',
    sourceCommit: 'practice',
    browser: 'offline',
    hardware: 'offline',
    hide: ['promotion', 'engagement_bait', 'job_posting', 'motivational_story'],
    alwaysShow: ['technical_content', 'referral'],
    annotators: ['reader-a', 'reader-b'],
    rows,
  };
}

// Packets have disjoint identifiers. Neither packet reveals source order, split,
// source group, provider, profile or the other reader's choices.
export function prepare(source) {
  const { rows, provenance, ...metadata } = JSON.parse(source);
  check(
    ['synthetic', 'permissioned'].includes(provenance),
    'Declare the source provenance.',
  );
  check(
    metadata.taxonomyVersion === TAXONOMY_VERSION,
    'Use the current packaged taxonomy.',
  );
  const { issues } = preflight({ ...metadata, rows: [] });
  check(!issues.length, issues[0]);
  check(Array.isArray(rows) && rows.length, 'Provide unlabelled examples.');
  const texts = new Set(),
    ids = new Set(),
    splits = new Map();
  for (const [index, row] of rows.entries()) {
    check(
      exact(row, ['id', 'templateGroup', 'text', 'split']) &&
        [row.id, row.templateGroup].every(
          (value) =>
            typeof value === 'string' && /^[a-z0-9._-]{1,100}$/i.test(value),
        ) &&
        !ids.has(row.id) &&
        ['development', 'test'].includes(row.split) &&
        typeof row.text === 'string' &&
        row.text.length <= MAX_POST_CHARACTERS,
      'Invalid source row ' + (index + 1) + '. Use opaque IDs and omit labels.',
    );
    const group = row.templateGroup.toLowerCase();
    check(
      !splits.has(group) || splits.get(group) === row.split,
      'Keep every related group in one split.',
    );
    const normalized = row.text
      .normalize('NFKC')
      .replace(/^\s*\[synthetic case \d+\]/i, '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
    check(
      normalized && !texts.has(normalized),
      'Remove empty or duplicated examples, including numbered copies.',
    );
    texts.add(normalized);
    ids.add(row.id);
    splits.set(group, row.split);
  }
  check(
    new Set(splits.values()).size === 2,
    'Include separate development and test groups.',
  );
  const sourceHash = digest(source);
  // The v3 digest must change if text changes, even if the resulting labels agree.
  metadata.corpusVersion += '@sha256:' + sourceHash;
  function packet(role, examples = rows) {
    const packetId = digest(
      JSON.stringify([
        sourceHash,
        rubric,
        role,
        examples.map((row) => row.ratings),
      ]),
    );
    const items = examples
      .map(({ id, text, ratings }) => ({
        token: digest(JSON.stringify([packetId, id])),
        id,
        text,
        ratings,
      }))
      .sort((a, b) => (a.token < b.token ? -1 : 1));
    const publicData = {
      packetId,
      role,
      provenance,
      rubric,
      items: items.map(({ token, text, ratings }) => ({
        token,
        text,
        ratings,
      })),
    };
    return {
      publicData,
      read(response) {
        check(
          exact(response, ['packetId', 'answers']) &&
            response.packetId === packetId &&
            exact(
              response.answers,
              items.map((row) => row.token),
            ),
          'Wrong packet or incomplete answer list for ' + role + '.',
        );
        const labelsById = new Map();
        for (const { id, token } of items) {
          const labels = response.answers[token];
          check(
            Array.isArray(labels) &&
              new Set(labels).size === labels.length &&
              labels.every((value) => REMOTE_CATEGORY_IDS.includes(value)),
            'Answer every item in ' +
              role +
              ' using the listed categories or explicitly choose none.',
          );
          labelsById.set(
            id,
            REMOTE_CATEGORY_IDS.filter((value) => labels.includes(value)),
          );
        }
        return labelsById;
      },
    };
  }
  const readers = [packet('reader-a'), packet('reader-b')];
  return {
    readers,
    compare(left, right) {
      const a = readers[0].read(left),
        b = readers[1].read(right);
      const compared = rows.map((row) => ({
        ...row,
        ratings: [a.get(row.id), b.get(row.id)],
      }));
      const conflicts = compared.filter(
        ({ ratings: [x, y] }) => JSON.stringify(x) !== JSON.stringify(y),
      );
      const resolver = conflicts.length
        ? packet('adjudicator', conflicts)
        : null;
      return {
        conflicts: resolver?.publicData,
        freeze(resolutions) {
          check(
            resolver || resolutions === undefined,
            'There are no disagreements to resolve.',
          );
          const decisions = resolver?.read(resolutions);
          const review = {
            ...metadata,
            rows: compared.map(({ id, split, templateGroup, ratings }) => ({
              id,
              split,
              templateGroup,
              ratings,
              ...(decisions?.has(id) && { resolution: decisions.get(id) }),
            })),
          };
          const { issues } = preflight(review);
          check(!issues.length, issues[0]);
          return review;
        },
      };
    },
  };
}

export async function renderPacket(data) {
  const html = (
    await readFile(new URL('./packet.html', import.meta.url), 'utf8')
  ).replaceAll('\r\n', '\n');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const hash = createHash('sha256').update(script).digest('base64');
  // Treat post content as untrusted even for a static, offline file.
  return html
    .replace('READER_DIGEST', hash)
    .replace('PACKET_JSON', () =>
      JSON.stringify(data).replaceAll('<', '\\u003c'),
    );
}
