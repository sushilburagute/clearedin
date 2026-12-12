import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import {
  observations,
  scrollTasks,
} from '../../experiments/browser-feasibility/assess-soak.mjs';
const priorRun = JSON.parse(
  await readFile(
    'experiments/browser-feasibility/evidence/chrome-feed-soak.json',
    'utf8',
  ),
);
test('accepts the complete December 12 run with no sampled timing misses', async () => {
  const report = JSON.parse(
    await readFile(
      'experiments/browser-feasibility/evidence/chrome-feed-soak-dec12.json',
      'utf8',
    ),
  );
  const summary = observations(report);
  assert.deepEqual(summary.misses, []);
  assert.equal(summary.listenerDelta, 0);
  assert.equal(summary.longTasks, 0);
});

test('classifies historical target misses without confusing pause and cross-tab thresholds', () => {
  assert.deepEqual(
    observations(priorRun).misses.map((m) => m.label),
    ['end pause', 'reload', 'mutation burst'],
  );
  for (const change of [
    { historySize: 3000 },
    { minutes: 0.1 },
    { unexpectedRequests: 1 },
    { checkpoints: [] },
    { cycles: 1 },
    {
      checkpoints: priorRun.soak.checkpoints.map((row, i) =>
        i === 2 ? { ...row, cycle: 1 } : row,
      ),
    },
    {
      scrollComparison: {
        baseline: { samples: 120 },
        active: { samples: 120 },
      },
    },
  ]) {
    assert.throws(() =>
      observations({ ...priorRun, soak: { ...priorRun.soak, ...change } }),
    );
  }
});
test('rejects incomplete counters and inconsistent Ads evidence', () => {
  const adsRule = { providerRequests: 0, restoredAfterPause: true };
  const keyless = {
    providerRequests: 0,
    corrections: 1,
    pauseAndResume: true,
    reset: true,
  };
  const check = (change) =>
    observations({
      ...priorRun,
      soak: { ...priorRun.soak, adsRule, keyless, ...change },
    });
  assert.doesNotThrow(() => check({}));
  for (const change of [
    { requests: 0 },
    { pageLongTasks: {} },
    { disabled: { dom: {}, heap: {} } },
    { keyless: { ...keyless, organicVisible: 180 } },
    {
      keyless: {
        ...keyless,
        articles: 200,
        organicVisible: 180,
        providerPermissions: 1,
      },
    },
    {
      keyless: {
        ...keyless,
        articles: 200,
        organicVisible: 3,
        providerPermissions: 0,
      },
    },
  ])
    assert.throws(() => check(change));
});
test('attributes scroll work only to the matching renderer and verifies trace bytes', () => {
  const events = [
    { name: 'thread_name', args: { name: 'CrRendererMain' } },
    ...Array(120).fill({ name: 'FireAnimationFrame', ph: 'X' }),
    { name: 'RunTask', ph: 'X', dur: 50000 },
    { name: 'RunTask', ph: 'X', dur: 51000 },
    { name: 'RunTask', ph: 'X', dur: 200000, tid: 2 },
    {
      name: 'FunctionCall',
      ph: 'X',
      args: {
        data: { url: 'chrome-extension://test/content-scripts/content.js' },
      },
    },
  ];
  const bytes = Buffer.from(
    JSON.stringify({
      traceEvents: events.map((event) => ({ pid: 7, tid: 1, ...event })),
    }),
  );
  const trace = { sha256: createHash('sha256').update(bytes).digest('hex') };
  assert.deepEqual(scrollTasks(bytes, trace, true), {
    frames: 120,
    tasks: 2,
    contentCalls: 1,
    longestTaskMs: 51,
    over50ms: 1,
  });
  assert.throws(() => scrollTasks(bytes, trace, false), /renderer activity/);
  assert.throws(
    () => scrollTasks(bytes.subarray(0, 20), trace, true),
    /digest/,
  );
});
