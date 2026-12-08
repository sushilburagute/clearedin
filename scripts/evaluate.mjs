import { createHash } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { REMOTE_CATEGORY_IDS } from '../packages/contracts/src/primitives.ts';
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

async function main(input, output) {
  if (!input || !output) {
    console.error(
      'Usage: pnpm evaluate <independently-labelled-input.json> <report.json>',
    );
    return 2;
  }
  if (await sameFile(input, output)) {
    console.error(
      'Choose a separate output file to preserve the evaluation input.',
    );
    return 1;
  }

  const source = await readFile(input);
  let data;
  try {
    data = JSON.parse(source.toString('utf8'));
  } catch {
    console.error('Evaluation input is not valid JSON.');
    return 1;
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
  const failures = qualityGates(data, report, REMOTE_CATEGORY_IDS);
  const fields = ['schemaVersion', ...metadataFields, 'annotators'];
  if (data.schemaVersion === 2)
    fields.push(...version2MetadataFields, 'resultOrigin');
  const metadata = Object.fromEntries(
    fields.map((field) => [field, data[field]]),
  );
  const origin = metadata.resultOrigin ?? 'legacy-unrecorded';
  const status = failures.length
    ? 'failed'
    : origin === 'fixture'
      ? 'fixture'
      : 'passed-numeric-gates-only';
  await writeFile(
    output,
    JSON.stringify(
      {
        metadata,
        evidence: {
          inputSha256: createHash('sha256').update(source).digest('hex'),
          resultOrigin: origin,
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

process.exitCode = await main(...process.argv.slice(2, 4));
