import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

// CDP reports every process. Identify the foreground feed's scroll loop,
// never a browser, service worker or compositor task on another thread.
export function scrollTasks(bytes, trace, active) {
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    trace.sha256,
    'Trace digest differs',
  );
  const { traceEvents } = JSON.parse(bytes);
  const threads = new Map();
  for (const event of traceEvents) {
    const id = event.pid + ':' + event.tid;
    if (!threads.has(id))
      threads.set(id, {
        frames: 0,
        main: false,
        contentCalls: 0,
        tasks: 0,
        maxUs: 0,
        over50ms: 0,
      });
    const thread = threads.get(id);
    if (event.name === 'thread_name' && event.args.name === 'CrRendererMain')
      thread.main = true;
    if (event.ph !== 'X') continue;
    if (event.name === 'FireAnimationFrame') thread.frames++;
    if (
      event.name === 'FunctionCall' &&
      event.args?.data?.url?.endsWith('/content-scripts/content.js')
    )
      thread.contentCalls++;
    if (event.name === 'RunTask' && Number.isFinite(event.dur)) {
      thread.tasks++;
      thread.maxUs = Math.max(thread.maxUs, event.dur);
      if (event.dur > 50000) thread.over50ms++;
    }
  }
  const matches = [...threads.values()].filter(
    (t) => t.main && t.frames >= 120,
  );
  assert.equal(
    matches.length,
    1,
    'Cannot unambiguously identify the scroll renderer',
  );
  const [t] = matches;
  assert(
    t.tasks > 0 && (active ? t.contentCalls > 0 : t.contentCalls === 0),
    'Unexpected renderer activity',
  );
  return {
    frames: t.frames,
    tasks: t.tasks,
    contentCalls: t.contentCalls,
    longestTaskMs: t.maxUs / 1000,
    over50ms: t.over50ms,
  };
}

export function observations(report) {
  const { soak } = report;
  assert(
    report.family === 'chrome' &&
      !report.error &&
      report.checks.length > 0 &&
      report.checks.every((check) => check.passed === true),
  );
  assert.match(soak.sourceZipSha256, /^[a-f0-9]{64}$/);
  assert(
    Number.isFinite(soak.minutes) &&
      soak.minutes >= 30 &&
      soak.elapsedMs >= soak.minutes * 60000 &&
      soak.cycles > 0 &&
      !soak.historySize,
    'Expected a sustained run without reseeding',
  );
  assert.equal(soak.unexpectedRequests, 0);
  for (const count of [
    soak.elapsedMs,
    soak.cycles,
    soak.requests,
    soak.pageLongTasks.count,
    soak.disabled.dom.jsEventListeners,
    soak.afterPause.dom.jsEventListeners,
    soak.disabled.heap.usedSize,
    soak.afterPause.heap.usedSize,
  ])
    assert(
      Number.isSafeInteger(count) && count >= 0,
      'Missing or invalid counter',
    );
  assert(
    soak.requests >= soak.checkpoints.length,
    'Missing checkpoint requests',
  );
  assert.deepEqual(soak.afterPause.feed, {
    articles: 200,
    sponsored: 20,
    hidden: 0,
    owned: 0,
  });
  assert.deepEqual(
    soak.checkpoints.map((row) => row.key),
    ['start', 'pct25', 'pct50', 'pct75', 'end'],
  );
  for (const [index, row] of soak.checkpoints.entries()) {
    assert(Number.isSafeInteger(row.cycle));
    if (index === 0) assert.equal(row.cycle, 0);
    else assert(row.cycle > soak.checkpoints[index - 1].cycle);
    if (index === 4) assert.equal(row.cycle, soak.cycles);
    assert.equal(row.providerRequests, 1);
    assert.equal(row.restoredBy, index === 4 ? 'pause' : 'show');
    assert(
      Number.isSafeInteger(row.elapsedMs) &&
        row.elapsedMs >= index * soak.minutes * 15000 &&
        row.elapsedMs < (index + 1) * soak.minutes * 15000,
    );
  }
  const reload = soak.routeRecovery;
  const burst = reload.mutationBurst;
  assert.equal(reload.requestsBeforeReload, 0);
  assert.equal(reload.freshPostRequestsAfterReload, 1);
  assert.equal(burst.addedInOneMutation, 120);
  assert.equal(burst.providerRequests, 1);
  assert.equal(burst.pauseProbeProviderRequests, 1);
  assert.deepEqual(burst.restoredAfterPause, {
    articles: 200,
    sponsoredVisible: 20,
    hiddenArticles: 0,
    ownedNodes: 0,
  });
  const misses = [];
  const check = (label, ms, target) => {
    assert(Number.isFinite(ms) && ms >= 0, 'Missing timing for ' + label);
    if (ms > target) misses.push({ label, ms, target });
  };
  for (const row of soak.checkpoints) {
    check(row.key + ' classify', row.classifiedAndHiddenMs, 2000);
    check(row.key + ' ' + row.restoredBy, row.restoreMs, 100);
    if (row.restoredBy === 'pause')
      check('cross-tab restore', row.restoreMs, 500);
  }
  check('reload', reload.classifiedAndHiddenMs, 2000);
  check('mutation burst', burst.classifiedAndHiddenMs, 2000);
  check('burst reveal', burst.revealMs, 100);
  if (soak.adsRule || soak.keyless) {
    assert.equal(soak.adsRule.providerRequests, 0);
    assert.equal(soak.adsRule.restoredAfterPause, true);
    assert.equal(soak.keyless.providerRequests, 0);
    assert.equal(soak.keyless.corrections, 1);
    assert.equal(soak.keyless.pauseAndResume, true);
    assert.equal(soak.keyless.reset, true);
    if (
      ['articles', 'organicVisible', 'providerPermissions'].some((key) =>
        Object.hasOwn(soak.keyless, key),
      )
    ) {
      assert.equal(soak.keyless.articles, 200);
      assert.equal(soak.keyless.organicVisible, 180);
      assert.equal(soak.keyless.providerPermissions, 0);
    }
  }
  const { baseline, active } = soak.scrollComparison;
  for (const key of ['width', 'height', 'dpr']) {
    const value = baseline.viewport?.[key];
    assert(Number.isFinite(value) && value > 0, 'Invalid viewport ' + key);
  }
  assert.deepEqual(baseline.viewport, active.viewport);
  assert.equal(baseline.samples, 120);
  assert.equal(active.samples, 120);
  return {
    sourceZipSha256: soak.sourceZipSha256,
    cycles: soak.cycles,
    requests: soak.requests,
    heapDeltaBytes: soak.afterPause.heap.usedSize - soak.disabled.heap.usedSize,
    listenerDelta:
      soak.afterPause.dom.jsEventListeners - soak.disabled.dom.jsEventListeners,
    longTasks: soak.pageLongTasks.count,
    misses,
  };
}

if (import.meta.main) {
  const file = process.argv[2];
  const report = JSON.parse(await readFile(file, 'utf8'));
  const summary = observations(report);
  const scroll = {};
  for (const phase of ['baseline', 'active']) {
    const { trace } = report.soak.scrollComparison[phase];
    assert.match(trace.artifact, /^chrome-soak-[\w.-]+-trace\.json$/);
    scroll[phase] = scrollTasks(
      await readFile(join(dirname(file), trace.artifact)),
      trace,
      phase === 'active',
    );
  }
  console.log(JSON.stringify({ ...summary, scroll }, null, 2));
  // Surface individual misses for investigation. Five observations cannot
  // establish percentiles, establish cause or sign off a release.
  if (
    summary.misses.length ||
    summary.longTasks ||
    scroll.active.over50ms ||
    summary.listenerDelta > 0
  )
    process.exitCode = 2;
}
