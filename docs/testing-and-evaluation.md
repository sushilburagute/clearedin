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

Use independently annotated synthetic or permissioned examples. Have two annotators label them independently and adjudicate disagreements before inspecting predictions. Assign related examples to the same source or template group before splitting. Freeze the corpus, provider, model, prompt, taxonomy, threshold, and preference profile before running the held-out set. Compute `expectedHidden` against the frozen preference profile and the adjudicated labels. Record `actualHidden` from the observed product decision.

Run `pnpm evaluate input.json report.json` with separate input and output files. The CLI evaluates recorded outcomes without contacting a provider. Include these fields in a version 2 input.

| Level | Required fields |
| --- | --- |
| Dataset | `schemaVersion`, `corpusVersion`, `resultOrigin`, `provider`, `model`, `promptVersion`, `taxonomyVersion`, `thresholdVersion`, `preferenceProfileVersion`, `sourceCommit`, `runDate`, `browser`, `hardware`, two distinct `annotators`, and `rows` |
| Example | Unique `id`, `templateGroup`, `split` (`development` or `test`), `adjudicated`, `labels`, `predictions`, `expectedHidden`, `actualHidden`, `abstained`, `latencyMs`, `attempts`, and `costUsd` (null if unknown) |

Use `provider-run` for outcomes recorded from the selected adapter and `fixture` for generated predictions or replayed fixtures. Use pseudonymous identifiers and keep original text, account data and credentials out of the input. The report records the input SHA-256 alongside the aggregate metrics and configuration identifiers. Keep the exact input and the annotation, grouping and calibration records available to the independent reviewer so they can reconcile the report with the run.

Require at least 500 examples overall, 200 held out, and 30 held-out positives per remote category. The lower ends of the 95% Wilson intervals must reach 95% for hide precision and 80% for per-category recall. The upper end of the 95% interval for the false-hide rate must be at most 2%. A run may need more observations to meet those bounds. Local sponsored detection needs separate DOM evidence. Review coverage, abstentions, p95 latency and cost per 100 attempts alongside the scores. An undefined denominator cannot pass.

Invalid input exits 1. Missing arguments, unmet numerical gates and version 2 fixture runs exit 2. Version 1 inputs still return numerical results and record their origin as `legacy-unrecorded`. Exit 0 means the numerical gates passed. Independent human review of annotation, provenance and the frozen configuration is required for the quality decision. See the [input examples](../scripts/tests/evaluation.test.mjs) and [metric calculations](../tests/evaluation/metrics.mjs).
