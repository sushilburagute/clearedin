import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { REMOTE_CATEGORY_IDS } from '../../packages/contracts/src/primitives.ts';
import {
  practiceSource,
  prepare,
  renderPacket,
} from '../../tests/evaluation/reader-packets.mjs';

const practice = await practiceSource();
const sample = {
  ...practice,
  annotators: ['private-a', 'private-b'],
  rows: [
    {
      id: 'hidden-source-id',
      templateGroup: 'group-a',
      split: 'test',
      text: '</script><img src="https://example.invalid"> Join my workshop.',
    },
    {
      id: 'second',
      templateGroup: 'group-a',
      split: 'test',
      text: 'A workshop. Registration is closed.',
    },
    {
      id: 'third',
      templateGroup: 'group-b',
      split: 'development',
      text: 'Free workshop next week. Register now.',
    },
  ],
};
// Responses here are test fixtures only. No answers ship with the practice set.
function answer({ packetId, items }, choose = () => []) {
  return {
    packetId,
    answers: Object.fromEntries(
      items.map(({ token, text }) => [token, choose(text)]),
    ),
  };
}
function readPacket(html) {
  const { document } = parseHTML(html);
  return JSON.parse(document.querySelector('#data').textContent);
}

test('the practice set has unique texts, separate groups and blind reader packets', () => {
  assert.equal(practice.resultOrigin, 'fixture');
  assert.equal(practice.rows.length, 552);
  assert.equal(new Set(practice.rows.map((row) => row.templateGroup)).size, 56);
  assert.equal(practice.rows.filter((row) => row.split === 'test').length, 456);
  const [a, b] = prepare(JSON.stringify(practice)).readers.map(
    (r) => r.publicData,
  );
  assert.deepEqual(
    a.rubric.map(({ id }) => id),
    REMOTE_CATEGORY_IDS,
  );
  assert.notEqual(a.packetId, b.packetId);
  assert.equal(
    new Set([...a.items, ...b.items].map((row) => row.token)).size,
    1104,
  );
  const texts = (packet) => packet.items.map((row) => row.text);
  assert.notDeepEqual(texts(a), texts(b));
  assert.deepEqual(texts(a).sort(), texts(b).sort());
});

test('source validation rejects split leakage, numbered copies and preassigned labels', () => {
  for (const change of [
    { id: 'second' },
    { split: 'development' },
    { text: ' [Synthetic case 42] A WORKSHOP. Registration is    closed. ' },
    { labels: ['event'] },
    { text: '' },
    { text: 'x'.repeat(8001) },
    { split: 'heldout' },
  ]) {
    const rows = sample.rows.map((row, index) =>
      index === 0 ? { ...row, ...change } : row,
    );
    assert.throws(() => prepare(JSON.stringify({ ...sample, rows })));
  }
  assert.throws(
    () => prepare(JSON.stringify({ ...sample, annotators: ['a', 'a'] })),
    /independent/,
  );
  assert.throws(
    () => prepare(JSON.stringify({ ...sample, taxonomyVersion: 'drift' })),
    /taxonomy/,
  );
});

test('the reader treats post markup as text, distinguishes skipped from none and exports no content', async () => {
  const { publicData } = prepare(JSON.stringify(sample)).readers[0];
  const html = await renderPacket(publicData);
  const { document } = parseHTML(html);
  const script = document.querySelector('script:not([type])').textContent;
  const hash = createHash('sha256').update(script).digest('base64');
  assert(
    document
      .querySelector('meta[http-equiv]')
      .getAttribute('content')
      .includes("script-src 'sha256-" + hash + "'"),
  );
  assert.doesNotMatch(
    html,
    /private-a|hidden-source-id|group-a|corpusVersion|templateGroup|<img/,
  );
  const byId = (id) => document.getElementById(id);
  let exported,
    beforeUnload,
    confirmations = 0;
  const warned = () => {
    let asked = false;
    beforeUnload({
      preventDefault() {
        asked = true;
      },
    });
    return asked;
  };
  runInNewContext(script, {
    document,
    window: {
      addEventListener(name, handler) {
        if (name === 'beforeunload') beforeUnload = handler;
      },
    },
    confirm() {
      confirmations++;
      return false;
    },
    URL: { createObjectURL: () => 'blob:local' },
    Blob: class {
      constructor([json]) {
        exported = JSON.parse(json);
      }
    },
    setTimeout() {},
  });
  const pick = (value) => {
    const box = document.querySelector('input[value="' + value + '"]');
    box.checked = true;
    box.onchange();
  };
  pick('event');
  pick('none');
  byId('next').onclick();
  pick('none');
  pick('event');
  pick('promotion');
  byId('unanswered').onclick();
  assert.equal(byId('position').textContent, 'Post 3 of 3');
  byId('save').onclick();
  assert(warned(), 'The browser may have blocked or cancelled the download.');
  assert.deepEqual(Object.values(exported.answers), [
    [],
    ['event', 'promotion'],
    null,
  ]);
  assert.deepEqual(Object.keys(exported), ['packetId', 'answers']);
  assert.doesNotMatch(
    JSON.stringify(exported),
    /workshop|private-a|hidden-source-id/,
  );
  const upload = async (data) =>
    byId('file').onchange({
      target: { files: [{ text: async () => JSON.stringify(data) }] },
    });
  await upload({ ...exported, packetId: 'wrong' });
  assert.match(byId('status').textContent, /Could not load/);
  await upload(answer(publicData));
  assert.equal(confirmations, 1);
  assert(warned());
  await upload(exported);
  assert.match(byId('status').textContent, /Verified/);
  assert(!warned());
  assert.equal(byId('position').textContent, 'Post 3 of 3');
  pick('none');
  assert(warned());
  await upload(exported);
  assert.equal(confirmations, 2);
  assert(warned(), 'A stale download cannot confirm newer changes.');
});

test('two complete independent submissions are required, and changed evidence invalidates files', () => {
  const source = JSON.stringify(sample);
  const { readers, compare } = prepare(source);
  const [a, b] = readers.map(({ publicData }) => answer(publicData));
  const A = readers[0].publicData;
  for (const invalid of [
    b,
    { ...a, answers: {} },
    { ...a, answers: { ...a.answers, extra: [] } },
    ...[null, ['sponsored'], ['event', 'event'], ['unknown']].map((labels) =>
      answer(A, () => labels),
    ),
  ])
    assert.throws(() => compare(invalid, b));
  assert.throws(() => prepare(source + ' ').compare(a, b));
  const both = compare(
    answer(A, () => ['event', 'promotion']),
    answer(readers[1].publicData, () => ['promotion', 'event']),
  );
  assert.equal(both.conflicts, undefined);
  assert.throws(() => both.freeze(a));
  const dispute = compare(
    answer(A, () => ['event']),
    b,
  );
  const stale = answer(dispute.conflicts);
  assert.throws(() =>
    compare(
      answer(A, () => ['job_posting']),
      b,
    ).freeze(stale),
  );
  assert.throws(() => dispute.freeze());
});

test('offline CLI adjudicates only disagreements and binds the resulting review to v3 scoring', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'clearedin-readers-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = (file) => join(root, file);
  function run(script, args, expected = 0) {
    const result = spawnSync(
      process.execPath,
      ['scripts/' + script + '.mjs', ...args.map(path)],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, expected, result.stderr);
    return result.stderr;
  }
  const read = (file) => readFile(path(file), 'utf8');
  const put = (file, value) => writeFile(path(file), JSON.stringify(value));
  const annotate = (command, args, expected = 0) => {
    const result = spawnSync(
      process.execPath,
      ['scripts/annotate.mjs', command, ...args.map(path)],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, expected, result.stderr);
    return result.stderr;
  };
  await put('source', sample);
  annotate('prepare', ['source', 'packets']);
  assert.match(annotate('prepare', ['source', 'packets'], 1), /preserved/);
  const left = readPacket(await read('packets/reader-a.html'));
  const right = readPacket(await read('packets/reader-b.html'));
  await put(
    'a',
    answer(left, (text) => (text.startsWith('</script>') ? ['event'] : [])),
  );
  await put('b', answer(right));
  const inputs = ['source', 'a', 'b'];
  annotate('compare', [...inputs, 'conflicts.html']);
  const disputes = readPacket(await read('conflicts.html'));
  assert.equal(disputes.items.length, 1);
  assert.deepEqual(disputes.items[0].ratings, [['event'], []]);
  annotate('freeze', [...inputs, 'review'], 1);
  await put(
    'resolved',
    answer(disputes, () => ['event']),
  );
  annotate('freeze', [...inputs, 'review', 'resolved']);
  const review = JSON.parse(await read('review'));
  assert.equal(
    review.corpusVersion,
    practice.corpusVersion +
      '@sha256:' +
      createHash('sha256')
        .update(await read('source'))
        .digest('hex'),
  );
  assert.doesNotMatch(JSON.stringify(review), /workshop|<img/);
  const pre = spawnSync(
    process.execPath,
    ['scripts/evaluate.mjs', '--preflight', path('review'), path('counts')],
    { encoding: 'utf8' },
  );
  assert.equal(pre.status, 2, pre.stderr);
  const { reviewSha256, disagreements } = JSON.parse(await read('counts'));
  assert.equal(disagreements, 1);
  const meta = { ...review };
  for (const key of ['annotators', 'hide', 'alwaysShow', 'rows'])
    delete meta[key];
  await put('observed', {
    ...meta,
    runDate: '2026-12-12',
    reviewSha256,
    rows: review.rows
      .filter((row) => row.split === 'test')
      .map(({ id, resolution }) => ({
        id,
        predictions: resolution ?? [],
        actualHidden: false,
        abstained: false,
        attempts: 0,
        latencyMs: 1,
        costUsd: null,
      })),
  });
  run('evaluate', ['observed', 'score', 'review'], 2);
  const score = JSON.parse(await read('score'));
  assert.equal(score.report.samples, 2);
  assert.equal(score.evidence.annotations.reviewSha256, reviewSha256);
  assert.equal(score.evidence.resultOrigin, 'fixture');
  await writeFile(path('bad'), 'private input');
  assert.doesNotMatch(annotate('prepare', ['bad', 'new'], 1), /private input/);
});
