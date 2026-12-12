# Testing and evaluation

Run the [development checks](../README.md#commands) with the pinned toolchain. The integration suite exercises injected browser ports, storage, scheduling, real policy, synthetic feed markup, and the built demo. Use the browser checks below for installed-extension behavior.

## Browser checks

After `pnpm package:chrome` and `pnpm package:firefox`, run these from the root in sequence. Supply a browser executable after its name for a non-default installation.

```sh
node experiments/browser-feasibility/browser-runner.mjs chrome --settings
node experiments/browser-feasibility/browser-runner.mjs firefox --settings
```

These checks open disposable profiles, change a category, reopen settings, and confirm that Clear all data restores the defaults. The separate [credential feasibility probe](../experiments/browser-feasibility/README.md) tests a synthetic credential, sender isolation, and background termination.

For packaged release testing, use the [accessibility protocol](../tests/accessibility/README.md) and [performance protocol](../tests/performance/README.md). They specify the browser matrix, keyboard and screen-reader flows, 200-post timings, 30-minute scroll trace, and restart/cancellation races. Record versions, sample sizes, and actual results. See the [latest verification record](completion-audit.md) for existing coverage.

## Evaluating a provider

For an explicitly authorized live smoke check, use the adapter’s fixed synthetic request. The [Jev test](../packages/providers/src/typesafe/tests/live.test.ts) requires `CLEAREDIN_LIVE_TYPESAFE=1` and a securely supplied `TYPESAFE_API_KEY`. The [OpenAI](../packages/providers/src/openai/smoke.ts) and [Anthropic](../packages/providers/src/anthropic/smoke.ts) helpers take an opt-in flag, credential, and injected network client. Each check may incur a charge. Keep keys out of command arguments and logs.

### Collect independent labels offline

Run `node scripts/annotate.mjs prepare --practice artifacts/labels`. It writes two standalone HTML files and an unlabelled `source.json` in a new ignored directory. The [synthetic practice set](../tests/evaluation/practice.txt) has 552 distinct texts grouped into 56 contexts, including 12 contrast pairs. It reserves 96 examples for development and 456 for testing. No human judgments are supplied. This run stays a fixture.

1. Assign one HTML file per reader. Each reader opens only their own file locally. It shuffles posts and hides IDs, splits, profile, predictions and the other reader's ratings. Select every applicable category or explicitly choose **No match**. Use **Next unanswered** to revisit skipped posts.
2. Use **Save answers** periodically. Use **Load answers** to verify the latest downloaded JSON before closing or to resume later. Downloads contain opaque tokens and label selections. Keep the latest completed files as `reader-a.json` and `reader-b.json` beside the source.
3. Run `compare` below. Only disagreements produce an adjudication page. A reviewer resolves those posts before seeing predictions and saves `adjudicator.json` in the same directory.
4. Run `freeze`, omitting the last argument if all ratings agree. The command rejects skipped items, stale files, duplicate or invalid labels, and attempts to overwrite existing files. It binds the review to the exact source bytes using a SHA-256 suffix on `corpusVersion`. Copy the resulting full value into observations.

```sh
node scripts/annotate.mjs compare artifacts/labels/source.json artifacts/labels/reader-a.json artifacts/labels/reader-b.json artifacts/labels/disagreements.html
node scripts/annotate.mjs freeze artifacts/labels/source.json artifacts/labels/reader-a.json artifacts/labels/reader-b.json artifacts/labels/review.json artifacts/labels/adjudicator.json
node scripts/evaluate.mjs --preflight artifacts/labels/review.json artifacts/labels/counts.json
```

For another set, replace `--practice` with a local source path and use a fresh output directory. Use that same source for compare and freeze. Follow the practice file format with real configuration identifiers, two distinct pseudonymous readers in A/B order and `provenance` set to `synthetic` or `permissioned`. Each source row has only `id`, `templateGroup`, `split` and `text`. Use opaque IDs and group related posts together before splitting. The tool rejects normalized duplicate texts and groups crossing splits. People must still check semantic similarity, representativeness, source rights and reader independence.

The source and HTML files contain post text. Use only permitted, de-identified text. Keep all materials local under ignored `artifacts/`, outside shared folders and release packages. The tool makes no model or network requests.

### Check labels before spending requests

Use independently annotated synthetic or permissioned examples. Keep related examples in one split. Collect labels separately from two readers and adjudicate disagreements before looking at predictions. The [generated corpus](../packages/test-fixtures/src/evaluation/corpus.ts) contains 540 numbered variants of just 36 templates with provisional labels. Use it for exercising code. Obtain diverse, independently reviewed examples for qualification.

Both commands below run offline. Keep the exact files for the reviewer, using only pseudonymous identifiers. Omit post text, account details and keys.

1. Freeze the version 3 review and run `node scripts/evaluate.mjs --preflight review.json counts.json`.
2. Check `counts.json` for unmet bounds and per-category support. Compare `positiveGroups` with `positives` to spot repeated templates. Even with zero errors, the confidence bounds require at least 73 expected hides and 189 expected visible examples. A successful preflight checks counts only.
3. After an authorized run, use `node scripts/evaluate.mjs observations.json report.json review.json`. Copy `reviewSha256` from the preflight. Changing even whitespace in the review invalidates that digest.

| Version 3 file | Required fields |
| --- | --- |
| Both files | `schemaVersion` set to 3, `corpusVersion`, `resultOrigin`, `provider`, `model`, `promptVersion`, `taxonomyVersion`, `thresholdVersion`, `preferenceProfileVersion`, `sourceCommit`, `browser`, `hardware`, `rows`. All configuration values must match exactly. Use the [packaged provider and model](../packages/providers/src/catalog.ts) for a `provider-run`. |
| Review | Two distinct `annotators`, a nonempty `hide` array and a disjoint `alwaysShow` array of [remote category IDs](../packages/contracts/src/primitives.ts). Each row has a unique `id`, `templateGroup`, `split` (`development` or `test`), and `ratings` containing two label arrays in reader order. Include a `resolution` array only when readers disagree. |
| Observations | `reviewSha256`, `runDate` and one row per test ID. Each row contains `id`, `predictions` after thresholding, the observed `actualHidden` boolean, `abstained`, `latencyMs`, `attempts`, and `costUsd` (null when unknown). Include failed attempts. |

For a version 3 `provider-run`, record at least one attempt per classified example, even when it stays visible or matches no categories. Only abstentions and fixture results may record zero attempts. A positive cost always requires an attempt.

For example, readers might disagree on a job post with a referral. If both labels survive adjudication, protecting referrals keeps it visible even when job posts are hidden.

```json
{"id":"e17","templateGroup":"g4","split":"test","ratings":[["job_posting"],["job_posting","referral"]],"resolution":["job_posting","referral"]}
```

The evaluator derives the expected decision from the reviewed labels and frozen rules. It rejects missing or extra test IDs and records an observed hide inconsistent with the rules as a failure. Reviewers still need to confirm reader independence, provenance, provider calls and source diversity from the underlying records.

### Existing single-file inputs

Run `pnpm evaluate input.json report.json` with separate input and output files. The CLI evaluates recorded outcomes without contacting a provider. Include these fields in a version 2 input.

| Level | Required fields |
| --- | --- |
| Dataset | `schemaVersion`, `corpusVersion`, `resultOrigin`, `provider`, `model`, `promptVersion`, `taxonomyVersion`, `thresholdVersion`, `preferenceProfileVersion`, `sourceCommit`, `runDate`, `browser`, `hardware`, two distinct `annotators`, and `rows` |
| Example | Unique `id`, `templateGroup`, `split` (`development` or `test`), `adjudicated`, `labels`, `predictions`, `expectedHidden`, `actualHidden`, `abstained`, `latencyMs`, `attempts`, and `costUsd` (null if unknown) |

Use `provider-run` for outcomes recorded from the selected adapter and `fixture` for generated predictions or replayed fixtures. Use pseudonymous identifiers and keep original text, account data and credentials out of the input. The report records the input SHA-256 alongside the aggregate metrics and configuration identifiers. Keep the exact input and the annotation, grouping and calibration records available to the independent reviewer so they can reconcile the report with the run.

Require at least 500 examples overall, 200 held out, and 30 held-out positives per remote category. The lower ends of the 95% Wilson intervals must reach 95% for hide precision and 80% for per-category recall. The upper end of the 95% interval for the false-hide rate must be at most 2%. A run may need more observations to meet those bounds. Local sponsored detection needs separate DOM evidence. Review coverage, abstentions, p95 latency and cost per 100 attempts alongside the scores. An undefined denominator cannot pass.

Invalid input exits 1. Missing arguments, insufficient counts, unmet quality checks and scoring runs with fixture, legacy or unrecognized provider evidence exit 2. Version 1 inputs still produce numerical reports tagged `legacy-unrecorded`. Version 2 provider runs lack a frozen review and return `unbound-review` with exit 2 even when the numbers pass. Use version 3 for new runs. Exit 0 means the requested preflight or numerical checks passed. Independent review remains mandatory for a release decision. See the [input examples](../scripts/tests/evaluation.test.mjs) and [metric calculations](../tests/evaluation/metrics.mjs).
