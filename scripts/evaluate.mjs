import { createHash } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { REMOTE_CATEGORY_IDS } from '../packages/contracts/src/primitives.ts';
import {
  hidden,
  joinObservations,
  pinnedProvider,
  preflight,
} from '../tests/evaluation/annotations.mjs';
import {
  evaluate,
  validateEvaluation,
  qualityGates,
  metadataFields,
  version2MetadataFields,
} from '../tests/evaluation/metrics.mjs';

async function sameFile(input, output) {
  const source = await stat(input, { bigint: true });
  try {
    const destination = await stat(output, { bigint: true });
    return source.dev === destination.dev && source.ino === destination.ino;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function main(args) {
  const preparing = args[0] === '--preflight';
  const [input, output, reviewPath] = preparing ? args.slice(1) : args;
  if (!input || !output || args.length > 3) {
    console.error(
      'Usage: pnpm evaluate --preflight <review.json> <summary.json>\n       pnpm evaluate <input.json> <report.json> [review.json]',
    );
    return 2;
  }
  if (
    (await sameFile(input, output)) ||
    (reviewPath && (await sameFile(reviewPath, output)))
  ) {
    console.error(
      'Choose a separate output file to preserve the evaluation input.',
    );
    return 1;
  }

  const source = await readFile(input);
  const reviewSource = preparing
    ? source
    : reviewPath
      ? await readFile(reviewPath)
      : null;
  let data;
  let review;
  try {
    data = JSON.parse(source.toString('utf8'));
    if (reviewSource) review = JSON.parse(reviewSource.toString('utf8'));
  } catch {
    console.error('Evaluation input is not valid JSON.');
    return 1;
  }
  if (!preparing && (data?.schemaVersion === 3) !== Boolean(reviewSource)) {
    console.error('Supply a separate frozen review for version 3 inputs only.');
    return 1;
  }
  let annotationEvidence;
  if (reviewSource) {
    const prepared = preflight(review);
    if (prepared.issues.length) {
      console.error(prepared.issues.join('\n'));
      return 1;
    }
    const reviewSha256 = hash(reviewSource);
    annotationEvidence = { reviewSha256, ...prepared.summary };
    if (preparing) {
      const status = prepared.failures.length
        ? 'insufficient-samples'
        : 'sample-counts-met';
      await writeFile(
        output,
        JSON.stringify(
          {
            status,
            ...annotationEvidence,
            failures: prepared.failures,
            note: 'Counts only. Verify independent labeling, source diversity, and the frozen configuration before recording predictions.',
          },
          null,
          2,
        ) + '\n',
      );
      console.log(`Annotation preflight written (${status}).`);
      return prepared.failures.length ? 2 : 0;
    }
    const joined = joinObservations(data, review, prepared, reviewSha256);
    if (joined.issues.length) {
      console.error(joined.issues.join('\n'));
      return 1;
    }
    data = joined.data;
  }
  const issues = validateEvaluation(data, REMOTE_CATEGORY_IDS);
  if (issues.length) {
    console.error(issues.join('\n'));
    return 1;
  }

  const report = evaluate(
    data.rows.filter((row) => row.split === 'test'),
    REMOTE_CATEGORY_IDS,
  );
  const failures = qualityGates(review ?? data, report, REMOTE_CATEGORY_IDS);
  if (data.resultOrigin === 'provider-run' && report.attempts === 0)
    failures.push('A recorded provider run requires provider attempts');
  if (
    review &&
    data.rows.some(
      (row) => row.actualHidden && !hidden(row.predictions, review),
    )
  )
    failures.push(
      'An observed hide conflicts with the frozen remote rules or predictions',
    );
  const fields = ['schemaVersion', ...metadataFields, 'annotators'];
  if (data.schemaVersion >= 2)
    fields.push(...version2MetadataFields, 'resultOrigin');
  const metadata = Object.fromEntries(
    fields.map((field) => [field, data[field]]),
  );
  const origin = metadata.resultOrigin ?? 'legacy-unrecorded';
  const status = failures.length
    ? 'failed'
    : origin !== 'provider-run'
      ? origin
      : !pinnedProvider(data)
        ? 'unrecognized-provider-or-model'
        : !annotationEvidence
          ? 'unbound-review'
          : 'passed-numeric-gates-only';
  await writeFile(
    output,
    JSON.stringify(
      {
        metadata,
        evidence: {
          inputSha256: hash(source),
          resultOrigin: origin,
          ...(annotationEvidence && { annotations: annotationEvidence }),
        },
        report,
        failures,
        status,
        note: 'Release evaluation requires independent human review of the annotations, original input, and frozen run configuration.',
      },
      null,
      2,
    ) + '\n',
  );
  console.log(
    `Held-out evaluation written (${status}) with ${failures.length} unmet numerical gates.`,
  );
  return status === 'passed-numeric-gates-only' ? 0 : 2;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (!error.code) throw error;
  console.error('Could not read the input or write the evaluation report.');
  process.exitCode = 1;
}
