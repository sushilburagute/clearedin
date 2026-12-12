import { PROVIDER_CATALOG } from '../../packages/providers/src/catalog.ts';
import { REMOTE_CATEGORY_IDS } from '../../packages/contracts/src/primitives.ts';
import {
  metadataFields,
  version2MetadataFields,
  proportion,
  sampleGates,
} from './metrics.mjs';

// A prediction file must repeat the frozen run identifiers. The date belongs
// to the later observation, never to the pre-run annotation record.
const frozenFields = [
  ...metadataFields.filter((field) => field !== 'runDate'),
  ...version2MetadataFields,
  'resultOrigin',
];
const identifier = (value) =>
  typeof value === 'string' && value.length > 0 && value.trim() === value;
const labelSet = (values) =>
  Array.isArray(values) &&
  new Set(values).size === values.length &&
  values.every((id) => REMOTE_CATEGORY_IDS.includes(id));
const only = (value, allowed) =>
  value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).every((key) => allowed.includes(key));

export function pinnedProvider(data) {
  return (
    Object.hasOwn(PROVIDER_CATALOG, data.provider) &&
    PROVIDER_CATALOG[data.provider].model === data.model
  );
}

export function hidden(labels, review) {
  return (
    labels.some((label) => review.hide.includes(label)) &&
    !labels.some((label) => review.alwaysShow.includes(label))
  );
}

export function preflight(review) {
  if (
    !only(review, [
      'schemaVersion',
      ...frozenFields,
      'hide',
      'alwaysShow',
      'annotators',
      'rows',
    ]) ||
    review.schemaVersion !== 3 ||
    !frozenFields.every((field) => identifier(review[field])) ||
    !['provider-run', 'fixture'].includes(review.resultOrigin) ||
    !Array.isArray(review.rows)
  )
    return {
      issues: ['Expected a version 3 review with frozen metadata and rows'],
    };
  if (review.resultOrigin === 'provider-run' && !pinnedProvider(review))
    return {
      issues: ['The provider and model must match the packaged catalog'],
    };
  if (
    !labelSet(review.hide) ||
    !review.hide.length ||
    !labelSet(review.alwaysShow) ||
    review.hide.some((id) => review.alwaysShow.includes(id))
  )
    return {
      issues: [
        'Specify disjoint remote Hide and Always show rules with at least one Hide',
      ],
    };
  if (
    !Array.isArray(review.annotators) ||
    review.annotators.length !== 2 ||
    !review.annotators.every(identifier) ||
    new Set(review.annotators).size !== 2
  )
    return {
      issues: ['Two distinct independent annotator identifiers are required'],
    };

  const issues = [];
  const ids = new Set();
  const groups = new Map();
  const rows = [];
  let disagreements = 0;
  for (const [index, row] of review.rows.entries()) {
    // Only report row numbers. Never echo input values or the reviewed text.
    const issue = (message) =>
      issues.push(`Review row ${index + 1}: ${message}`);
    if (
      !only(row, ['id', 'templateGroup', 'split', 'ratings', 'resolution']) ||
      !identifier(row.id) ||
      ids.has(row.id) ||
      !identifier(row.templateGroup) ||
      !['development', 'test'].includes(row.split)
    ) {
      issue('Invalid or duplicate example, group or split');
      continue;
    }
    ids.add(row.id);
    const split = groups.get(row.templateGroup);
    if (split && split !== row.split) issue('Template/source leakage');
    groups.set(row.templateGroup, row.split);
    if (
      !Array.isArray(row.ratings) ||
      row.ratings.length !== 2 ||
      !row.ratings.every(labelSet)
    ) {
      issue('Two independent remote label sets are required');
      continue;
    }
    const [a, b] = row.ratings;
    const agree = a.length === b.length && a.every((id) => b.includes(id));
    if (!agree) ++disagreements;
    if (agree ? Object.hasOwn(row, 'resolution') : !labelSet(row.resolution)) {
      issue(
        agree
          ? 'A resolution cannot overwrite agreement'
          : 'Resolve the reader disagreement',
      );
      continue;
    }
    const labels = agree ? a : row.resolution;
    rows.push({
      id: row.id,
      templateGroup: row.templateGroup,
      split: row.split,
      labels,
      expectedHidden: hidden(labels, review),
      adjudicated: true,
    });
  }
  if (issues.length) return { issues };
  const test = rows.filter((row) => row.split === 'test');
  const expectedHides = test.filter((row) => row.expectedHidden).length;
  const expectedVisible = test.length - expectedHides;
  const failures = sampleGates(review, test.length);
  const positives = Object.fromEntries(
    REMOTE_CATEGORY_IDS.map((id) => [
      id,
      test.filter((row) => row.labels.includes(id)).length,
    ]),
  );
  for (const id of REMOTE_CATEGORY_IDS)
    if (positives[id] < 30)
      failures.push(`Fewer than 30 held-out positives: ${id}`);
  // Check attainable Wilson bounds with zero errors. These are sample size
  // constraints only. No provider results are generated during preflight.
  if ((proportion(expectedHides, expectedHides).interval95?.[0] ?? 0) < 0.95)
    failures.push('Too few expected hides for the precision bound');
  if ((proportion(0, expectedVisible).interval95?.[1] ?? 1) > 0.02)
    failures.push('Too few expected visible posts for the false-hide bound');
  return {
    issues,
    rows,
    failures,
    summary: {
      examples: rows.length,
      disagreements,
      heldOut: test.length,
      heldOutGroups: new Set(test.map((row) => row.templateGroup)).size,
      positiveGroups: Object.fromEntries(
        REMOTE_CATEGORY_IDS.map((id) => [
          id,
          new Set(
            test
              .filter((row) => row.labels.includes(id))
              .map((row) => row.templateGroup),
          ).size,
        ]),
      ),
      expectedHides,
      expectedVisible,
      positives,
    },
  };
}

export function joinObservations(observations, review, prepared, digest) {
  if (
    !only(observations, [
      'schemaVersion',
      ...frozenFields,
      'runDate',
      'reviewSha256',
      'rows',
    ]) ||
    observations.schemaVersion !== 3 ||
    !Array.isArray(observations.rows) ||
    observations.reviewSha256 !== digest ||
    frozenFields.some((field) => observations[field] !== review[field])
  )
    return {
      issues: [
        'Observation metadata or review digest does not match the frozen review',
      ],
    };
  const remaining = new Map(
    prepared.rows
      .filter((row) => row.split === 'test')
      .map((row) => [row.id, row]),
  );
  const rows = [];
  for (const record of observations.rows) {
    if (
      !only(record, [
        'id',
        'predictions',
        'actualHidden',
        'abstained',
        'latencyMs',
        'attempts',
        'costUsd',
      ]) ||
      !remaining.has(record.id)
    )
      return { issues: ['Unexpected, duplicate or non-test observation'] };
    rows.push({ ...remaining.get(record.id), ...record });
    remaining.delete(record.id);
  }
  if (remaining.size) return { issues: ['Missing held-out observations'] };
  return {
    issues: [],
    data: { ...observations, annotators: review.annotators, rows },
  };
}
