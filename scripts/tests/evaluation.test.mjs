import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { link, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REMOTE_CATEGORY_IDS } from '../../packages/contracts/src/primitives.ts';
import { PROVIDER_CATALOG } from '../../packages/providers/src/catalog.ts';
import { preflight } from '../../tests/evaluation/annotations.mjs';
import {
  evaluate,
  proportion,
  validateEvaluation,
  qualityGates,
} from '../../tests/evaluation/metrics.mjs';

const row = {
  id: 'a',
  templateGroup: 'one',
  split: 'test',
  adjudicated: true,
  labels: ['job_posting'],
  predictions: ['job_posting'],
  expectedHidden: true,
  actualHidden: true,
  abstained: false,
  latencyMs: 10,
  attempts: 1,
  costUsd: 0.01,
};
const metadata = {
  schemaVersion: 1,
  provider: 'synthetic',
  model: 'synthetic',
  promptVersion: '1',
  taxonomyVersion: '1',
  thresholdVersion: '1',
  sourceCommit: 'fixture',
  runDate: '2026-11-17',
  browser: 'none',
  hardware: 'fixture',
  annotators: ['fixture-a', 'fixture-b'],
};
const version2Metadata = {
  ...metadata,
  schemaVersion: 2,
  corpusVersion: 'fixture-1',
  preferenceProfileVersion: 'profile-1',
  resultOrigin: 'fixture',
};
function runEvaluation(...args) {
  return spawnSync(process.execPath, ['scripts/evaluate.mjs', ...args], {
    encoding: 'utf8',
  });
}
test('undefined precision and recall cannot pass with no hides or positives', () => {
  const data = { ...metadata, rows: [] };
  const report = evaluate([], ['job_posting']);
  assert.equal(report.hidePrecision.value, null);
  assert(qualityGates(data, report, ['job_posting']).length >= 4);
  assert.equal(proportion(0, 0).interval95, null);
});
test('metric denominators distinguish hide precision from false-hide rate', () => {
  const report = evaluate(
    [
      row,
      { ...row, expectedHidden: false, labels: [] },
      {
        ...row,
        expectedHidden: false,
        actualHidden: false,
        labels: [],
        predictions: [],
        abstained: true,
      },
    ],
    ['job_posting'],
  );
  assert.equal(report.hidePrecision.value, 0.5);
  assert.equal(report.falseHideRate.value, 0.5);
  assert.equal(report.categoryRecall.job_posting.value, 1);
  assert.equal(report.abstention.value, 1 / 3);
  assert.equal(report.costUsdPer100Attempts, 1);
  assert(report.hidePrecision.interval95[0] < 0.5);
  assert(report.hidePrecision.interval95[1] > 0.5);
});
test('source/template leakage, duplicate IDs, invalid labels, and missing annotators are rejected', () => {
  assert.deepEqual(
    validateEvaluation({ ...metadata, rows: [row] }, ['job_posting']),
    [],
  );
  const issues = validateEvaluation(
    {
      ...metadata,
      annotators: ['same', 'same'],
      rows: [row, { ...row, split: 'development', labels: ['invented'] }],
    },
    ['job_posting'],
  );
  assert(issues.some((issue) => issue.includes('leakage')));
  assert(issues.some((issue) => issue.includes('duplicate')));
  assert(issues.some((issue) => issue.includes('annotator')));
  assert(issues.some((issue) => issue.includes('labels')));
});
test('unknown cost stays unknown and abstentions cannot hide', () => {
  assert.equal(
    evaluate([{ ...row, costUsd: null }], ['job_posting'])
      .costUsdPer100Attempts,
    null,
  );
  assert(
    validateEvaluation({ ...metadata, rows: [{ ...row, abstained: true }] }, [
      'job_posting',
    ]).some((issue) => issue.includes('Abstention')),
  );
});

test('padding cannot create a second annotator, example, or source group', () => {
  const issues = validateEvaluation(
    {
      ...metadata,
      annotators: ['reader', 'reader '],
      rows: [
        row,
        { ...row, id: ' a ', templateGroup: 'one ', split: 'development' },
        null,
      ],
    },
    ['job_posting'],
  );
  for (const message of [
    'annotator',
    'duplicate',
    'leakage',
    'Invalid evaluation row',
  ])
    assert(issues.some((issue) => issue.includes(message)));
});

test('an all-test dataset cannot pass the calibration split requirement', () => {
  const data = { ...metadata, rows: [row] };
  const report = evaluate(data.rows, ['job_posting']);
  assert(
    qualityGates(data, report, ['job_posting']).some((issue) =>
      issue.includes('development split'),
    ),
  );
});

test('perfect point estimates still require adequate confidence bounds', () => {
  const heldOut = [
    ...Array.from({ length: 30 }, () => row),
    ...Array.from({ length: 170 }, () => ({
      ...row,
      labels: [],
      predictions: [],
      expectedHidden: false,
      actualHidden: false,
    })),
  ];
  const data = {
    rows: [
      ...heldOut,
      ...Array.from({ length: 300 }, () => ({ ...row, split: 'development' })),
    ],
  };
  const report = evaluate(heldOut, ['job_posting']);
  assert.equal(report.hidePrecision.value, 1);
  assert.equal(report.falseHideRate.value, 0);
  assert.deepEqual(qualityGates(data, report, ['job_posting']), [
    'Hide precision 95% lower bound below 95% or undefined',
    'False-hide rate 95% upper bound above 2% or undefined',
  ]);
});

test('version 2 requires frozen corpus, preference profile, and outcome origin', () => {
  assert.deepEqual(
    validateEvaluation({ ...version2Metadata, rows: [row] }, ['job_posting']),
    [],
  );
  assert.deepEqual(
    validateEvaluation({ ...metadata, schemaVersion: 2, rows: [row] }, [
      'job_posting',
    ]),
    [
      'Missing metadata: corpusVersion',
      'Missing metadata: preferenceProfileVersion',
      'Expected result origin: fixture or provider-run',
    ],
  );
});

test('the CLI preserves input files and includes only declared report metadata', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'clearedin-evaluation-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const input = join(directory, 'input.json');
  const alias = join(directory, 'alias.json');
  const output = join(directory, 'report.json');
  const source = JSON.stringify({
    ...metadata,
    privateNotes: 'exclude',
    rows: [row],
  });
  await writeFile(input, source);
  await link(input, alias);
  assert.equal(runEvaluation(input, alias).status, 1);
  assert.equal(await readFile(input, 'utf8'), source);
  const result = runEvaluation(input, output);
  assert.equal(result.status, 2, result.stderr);
  const report = JSON.parse(await readFile(output, 'utf8'));
  assert.deepEqual(report.metadata, metadata);
  assert.deepEqual(report.evidence, {
    inputSha256: createHash('sha256').update(source).digest('hex'),
    resultOrigin: 'legacy-unrecorded',
  });
});

test('the CLI distinguishes fixture output from recorded provider outcomes after numerical success', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'clearedin-evaluation-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const input = join(directory, 'input.json');
  const output = join(directory, 'report.json');
  const rows = Array.from({ length: 500 }, (_, index) => {
    const expectedHidden = index < 100;
    const split = index < 350 ? 'test' : 'development';
    return {
      ...row,
      id: `row-${index}`,
      split,
      templateGroup: split,
      labels: expectedHidden ? REMOTE_CATEGORY_IDS : [],
      predictions: expectedHidden ? REMOTE_CATEGORY_IDS : [],
      expectedHidden,
      actualHidden: expectedHidden,
    };
  });

  for (const [inputMetadata, exitCode, status] of [
    [version2Metadata, 2, 'fixture'],
    [
      {
        ...version2Metadata,
        resultOrigin: 'provider-run',
        provider: 'typesafe',
        model: PROVIDER_CATALOG.typesafe.model,
      },
      2,
      'unbound-review',
    ],
    [
      { ...version2Metadata, resultOrigin: 'provider-run' },
      2,
      'unrecognized-provider-or-model',
    ],
    [metadata, 2, 'legacy-unrecorded'],
  ]) {
    await writeFile(input, JSON.stringify({ ...inputMetadata, rows }));
    const result = runEvaluation(input, output);
    assert.equal(result.status, exitCode, result.stderr);
    const report = JSON.parse(await readFile(output, 'utf8'));
    assert.equal(report.status, status);
    assert.deepEqual(report.failures, []);
    assert.equal(report.report.samples, 350);
    assert.equal(
      report.evidence.resultOrigin,
      inputMetadata.resultOrigin ?? 'legacy-unrecorded',
    );
  }
  const withoutAttempts = {
    ...version2Metadata,
    resultOrigin: 'provider-run',
    provider: 'typesafe',
    model: PROVIDER_CATALOG.typesafe.model,
    rows: rows.map((item) => ({ ...item, attempts: 0, costUsd: null })),
  };
  await writeFile(input, JSON.stringify(withoutAttempts));
  assert.equal(runEvaluation(input, output).status, 2);
  assert.match(await readFile(output, 'utf8'), /requires provider attempts/);
});

const { runDate, annotators, ...frozenMetadata } = version2Metadata;
const frozen = { ...frozenMetadata, schemaVersion: 3 };
test('each version 3 provider classification requires its own recorded attempt', () => {
  const validate = (change, resultOrigin = 'provider-run') =>
    validateEvaluation(
      {
        ...frozen,
        runDate,
        annotators,
        provider: 'typesafe',
        model: PROVIDER_CATALOG.typesafe.model,
        resultOrigin,
        rows: [
          row,
          { ...row, id: 'another', attempts: 0, costUsd: null, ...change },
        ],
      },
      REMOTE_CATEGORY_IDS,
    );
  for (const change of [
    {},
    { actualHidden: false },
    { actualHidden: false, predictions: [] },
  ])
    assert.deepEqual(validate(change), [
      'Each provider classification requires a recorded attempt',
    ]);
  assert.deepEqual(validate({ attempts: 1 }), []);
  assert.deepEqual(
    validate({ actualHidden: false, abstained: true, predictions: [] }),
    [],
  );
  assert.deepEqual(validate({}, 'fixture'), []);
});

const review = {
  ...frozen,
  annotators,
  hide: ['job_posting'],
  alwaysShow: ['referral'],
  rows: [
    {
      id: 'a',
      templateGroup: 'one',
      split: 'test',
      ratings: [['job_posting'], ['job_posting']],
    },
    {
      id: 'b',
      templateGroup: 'two',
      split: 'test',
      ratings: [
        ['job_posting', 'referral'],
        ['referral', 'job_posting'],
      ],
    },
    {
      id: 'c',
      templateGroup: 'three',
      split: 'test',
      ratings: [[], ['job_posting']],
      resolution: [],
    },
    { id: 'd', templateGroup: 'four', split: 'development', ratings: [[], []] },
  ],
};

test('preflight compares sets, resolves disagreements, applies protection and checks attainable bounds', () => {
  const result = preflight(review);
  assert.deepEqual(result.issues, []);
  assert.equal(result.summary.disagreements, 1);
  assert.equal(result.summary.heldOut, 3);
  assert.equal(result.summary.heldOutGroups, 3);
  assert.equal(result.summary.positives.job_posting, 2);
  assert.equal(result.summary.positiveGroups.job_posting, 2);
  assert.equal(result.summary.expectedHides, 1);
  assert.equal(result.summary.expectedVisible, 2);
  assert(
    result.failures.some((message) => message.includes('precision bound')),
  );
  assert(
    result.failures.some((message) => message.includes('false-hide bound')),
  );
  assert(result.failures.some((message) => message.includes('job_posting')));
});

test('preflight checks sample support without treating repeated templates as new groups', () => {
  const rows = Array.from({ length: 500 }, (_, index) => {
    const split = index < 300 ? 'test' : 'development';
    const labels = index < 100 ? REMOTE_CATEGORY_IDS : [];
    return {
      id: String(index),
      templateGroup: split,
      split,
      ratings: [labels, labels],
    };
  });
  const result = preflight({ ...review, alwaysShow: [], rows });
  assert.deepEqual(result.failures, []);
  assert.equal(result.summary.heldOutGroups, 1);
  assert.equal(result.summary.positiveGroups.job_posting, 1);
  assert.equal(result.summary.positives.job_posting, 100);
});

test('preflight rejects incomplete, contaminated and contradictory reviews', () => {
  const first = review.rows[0];
  for (const change of [
    { annotators: ['one', 'one'] },
    { resultOrigin: 'provider-run' },
    { hide: ['sponsored'] },
    { alwaysShow: ['job_posting'] },
    { rows: [first, first] },
    { rows: [first, { ...first, id: 'other', split: 'development' }] },
    { rows: [{ ...first, ratings: [[]] }] },
    { rows: [{ ...first, ratings: [['job_posting'], []] }] },
    { rows: [{ ...first, resolution: [] }] },
    { rows: [{ ...first, ratings: [['unknown'], ['unknown']] }] },
    { rows: [{ ...first, predictions: [] }] },
    { rows: [{ ...first, text: 'private example' }] },
  ]) {
    const { issues } = preflight({ ...review, ...change });
    assert(issues.length > 0);
    assert(!issues.join('').includes('private example'));
  }
});

test('CLI binds the complete held-out observations to the exact review before scoring', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'clearedin-review-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const annotation = join(directory, 'review.json');
  const preflightReport = join(directory, 'counts.json');
  const observed = join(directory, 'observations.json');
  const output = join(directory, 'report.json');
  const source = JSON.stringify(review);
  await writeFile(annotation, source);
  const check = runEvaluation('--preflight', annotation, preflightReport);
  assert.equal(check.status, 2, check.stderr);
  const counts = JSON.parse(await readFile(preflightReport, 'utf8'));
  assert.equal(counts.status, 'insufficient-samples');
  assert.equal(
    counts.reviewSha256,
    createHash('sha256').update(source).digest('hex'),
  );
  assert(!Object.hasOwn(counts, 'rows'));
  const observation = {
    id: 'a',
    predictions: ['job_posting'],
    actualHidden: true,
    abstained: false,
    latencyMs: 5,
    attempts: 1,
    costUsd: null,
  };
  const rows = [
    { ...observation, id: 'c', predictions: [], actualHidden: false },
    observation,
    {
      ...observation,
      id: 'b',
      predictions: ['job_posting', 'referral'],
      actualHidden: false,
    },
  ];
  const data = { ...frozen, runDate, reviewSha256: counts.reviewSha256, rows };
  for (const change of [
    { model: 'different' },
    { resultOrigin: 'provider-run' },
    { rows: rows.slice(1) },
    { rows: [...rows, observation] },
    { rows: [...rows, { ...observation, id: 'd' }] },
    { rows: [{ ...rows[0], expectedHidden: true }, ...rows.slice(1)] },
  ]) {
    await writeFile(observed, JSON.stringify({ ...data, ...change }));
    assert.equal(runEvaluation(observed, output, annotation).status, 1);
  }
  await writeFile(observed, JSON.stringify(data));
  assert.equal(runEvaluation(observed, output).status, 1);
  assert.equal(runEvaluation(observed, annotation, annotation).status, 1);
  assert.equal(await readFile(annotation, 'utf8'), source);
  await writeFile(annotation, source + '\n');
  assert.equal(runEvaluation(observed, output, annotation).status, 1);
  await assert.rejects(readFile(output), { code: 'ENOENT' });
  await writeFile(annotation, source);
  const result = runEvaluation(observed, output, annotation);
  assert.equal(result.status, 2, result.stderr);
  const report = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(report.evidence.annotations.reviewSha256, counts.reviewSha256);
  assert.equal(report.report.samples, 3);
  assert.equal(report.report.hidePrecision.value, 1);
  assert.equal(report.report.falseHideRate.denominator, 2);
  assert.equal(report.report.categoryRecall.job_posting.value, 1);
  const mixed = rows.map((row) =>
    row.id === 'b' ? { ...row, actualHidden: true } : row,
  );
  await writeFile(observed, JSON.stringify({ ...data, rows: mixed }));
  assert.equal(runEvaluation(observed, output, annotation).status, 2);
  const conflicted = JSON.parse(await readFile(output, 'utf8'));
  assert(
    conflicted.failures.some((message) => message.includes('observed hide')),
  );
});

test('only a bound review and complete observations can pass numerical scoring', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'clearedin-bound-evaluation-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const annotation = join(dir, 'review.json'),
    observed = join(dir, 'observed.json'),
    report = join(dir, 'report.json');
  // Simulate the wire format only. These invented rows never leave the test.
  const meta = {
    ...frozen,
    resultOrigin: 'provider-run',
    provider: 'typesafe',
    model: PROVIDER_CATALOG.typesafe.model,
  };
  const examples = Array.from({ length: 500 }, (_, index) => {
    const labels = index < 100 ? REMOTE_CATEGORY_IDS : [];
    return {
      id: String(index),
      templateGroup: String(index),
      split: index < 300 ? 'test' : 'development',
      ratings: [labels, labels],
    };
  });
  await writeFile(
    annotation,
    JSON.stringify({
      ...meta,
      annotators,
      hide: ['job_posting'],
      alwaysShow: [],
      rows: examples,
    }),
  );
  assert.equal(runEvaluation('--preflight', annotation, report).status, 0);
  const { reviewSha256 } = JSON.parse(await readFile(report, 'utf8'));
  const rows = examples.slice(0, 300).map(({ id, ratings }) => ({
    id,
    predictions: ratings[0],
    actualHidden: ratings[0].length > 0,
    abstained: false,
    latencyMs: 10,
    attempts: 1,
    costUsd: null,
  }));
  await writeFile(
    observed,
    JSON.stringify({ ...meta, runDate, reviewSha256, rows }),
  );
  const result = runEvaluation(observed, report, annotation);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    JSON.parse(await readFile(report, 'utf8')).status,
    'passed-numeric-gates-only',
  );
});

test('the CLI omits invalid source text from JSON parse errors', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'clearedin-evaluation-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const input = join(directory, 'input.json');
  const output = join(directory, 'report.json');
  await writeFile(input, 'private post text');
  const result = runEvaluation(input, output);
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), 'Evaluation input is not valid JSON.');
  await assert.rejects(readFile(output), { code: 'ENOENT' });
});
