import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { checkLocalAI } from '../../experiments/browser-feasibility/local-ai.mjs';

function fixture(states, output = '[]', online = false) {
  let created = 0,
    destroyed = 0;
  const env = {
    AbortController,
    navigator: { onLine: online },
    performance: { now: () => 0 },
    setTimeout: (fn, ms) => (ms === 3000 ? undefined : setTimeout(fn, ms)),
    clearTimeout,
    LanguageModel: {
      availability: async () =>
        states.length === 1 ? states[0] : states.shift(),
      async create() {
        created++;
        return {
          prompt: async () => {
            if (output instanceof Error) throw output;
            return output;
          },
          destroy() {
            destroyed++;
          },
        };
      },
    },
  };
  const calls = [];
  const tab = {
    send: async (name, args) => calls.push([name, args]),
    evaluate: async (code) => runInNewContext(code, env),
  };
  return { tab, calls, counts: () => ({ created, destroyed }) };
}
test('offline experiment requires offline control and an already installed model', async () => {
  for (const [states, online] of [
    [['downloadable'], false],
    [['downloading'], false],
    [['available'], true],
    [['available', 'downloadable'], false],
  ]) {
    const probe = fixture(states, '[]', online);
    const report = await checkLocalAI(probe.tab);
    assert.equal(probe.calls[1][1].offline, true);
    assert.equal(report.valid, 0);
    assert.equal(probe.counts().created, 0);
  }
});
test('prompt errors and invalid responses stop the experiment without raw results', async () => {
  for (const output of [
    'private prose',
    '["sponsored"]',
    '["technical_content","technical_content"]',
    new Error('private failure'),
  ]) {
    const probe = fixture(['available'], output);
    const report = await checkLocalAI(probe.tab);
    assert.equal(report.valid, 0);
    assert.doesNotMatch(JSON.stringify(report), /private/);
    assert.deepEqual(probe.counts(), { created: 1, destroyed: 1 });
  }
});
test('synthetic AI smoke records false hides and protects technical posts', async () => {
  const probe = fixture(['available'], '["engagement_bait"]');
  const report = await checkLocalAI(probe.tab);
  assert.equal(report.result, 'synthetic-only');
  assert.equal(report.falseHides, 6);
  assert.equal(report.exact, 2);
  assert.equal(report.valid, report.planned);
  assert.deepEqual(probe.counts(), { created: 8, destroyed: 8 });
  const protectedPost = await checkLocalAI(
    fixture(['available'], '["engagement_bait","technical_content"]').tab,
  );
  assert.equal(protectedPost.falseHides, 0);
  assert.equal(protectedPost.missedHides, 2);
});
