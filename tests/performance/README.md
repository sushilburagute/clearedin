# Packaged performance and reliability protocol

The measurements below use packaged desktop browsers and local synthetic data. Live provider latency, the full browser matrix, memory-retention analysis and reference-hardware acceptance remain open.

Use a 200-post synthetic feed. Record source/package checksums, CPU/RAM/OS, browser, adapter/model, taxonomy/prompt/threshold versions and network conditions. Pending posts must stay visible.

Measure distributions, sample counts and p95 for cache-hit policy (<=50ms), classification (target <=2s, hard deadline 10s), reveal/pause (<=100ms), and active cross-tab restoration (<=500ms). Keep fake transport measurements separate from live provider latency/cost. Include timeout/cancellation and retried requests.

Run a 30-minute synthetic scroll with recycled and removed nodes. Capture a main-thread trace (>50ms extension tasks fail), cache and queue high-water marks (<=500 and <=50), retained nodes/listeners and heap snapshots before/after forced cleanup. Compare a no-extension baseline. Archive traces; do not infer performance from implementation constants.

Run controlled network assertions before consent, during filtering, after withdrawal, on route exit and after restart; verify zero disallowed requests. Race multiple tabs against the daily limit and suspend/restart the worker after reservation but before response. Confirm reservations survive and uncertain attempts remain accounted. Pause, clear data and recycle nodes while callbacks are delayed; no stale callback may hide a post.

Every result needs expected/actual values, sample size, environment, repro, severity and owning component. Missing matrix cells stay pending.

## Request history and recovery

Up to 256 retained reservations use the original v1 records. A larger write uses a v2 JSON tuple list with one shared time zone. Both formats are validated on load and preserve request IDs, day, cost, reconciliation and generation. Same-day refusals no longer rewrite an unchanged ledger. Crossing a day boundary still persists the watermark.

Keep both readers in any higher-version recovery build. Older builds reject v2 history and cannot safely resume provider work. Never clear the ledger to work around a downgrade because that erases request accounting.

For a short regression check, set `CLEAREDIN_ROUTE_HISTORY=3000` and `CLEAREDIN_SOAK_MINUTES=0.05`, then use the packaged Chrome command below with `--route-smoke --ads-smoke`. The disposable fixture seeds the paused ledger, restarts the worker and verifies its daily count. This is a latency preflight. Repeat the full soak for release qualification.

## Packaged Chrome soak

From the root, run `pnpm package:chrome`, then `node experiments/browser-feasibility/browser-runner.mjs chrome --soak`. The runner unpacks the sole Chrome ZIP into a disposable profile, records its SHA-256 and confines both the feed and the fake TypeSafe provider to one local HTTPS fixture. The 30-minute timer starts after warm-up. Set `CLEAREDIN_SOAK_MINUTES=0.05` for a three-second preflight. Add `--route-smoke` to test entering `/feed/` from a `/jobs/` document and classifying a fresh post after a normal reload. This check also inserts 120 unrelated nodes in one child-list mutation, appends a fresh post, and verifies its provider request, hide and Show behavior. A second fresh post must hide and then return when paused. After Pause, the fixture must contain 200 visible posts, including all 20 sponsored posts, with no extension-owned nodes left.

Reports and the two Chrome traces are under `experiments/browser-feasibility/results/`. Full runs use `chrome-soak-<UTC>-<pid>` and preflights use `chrome-soak-short-<UTC>-<pid>`. The traces capture matched 120-frame scrolls over the same feed and viewport before installation and during filtering. Review those traces for main-thread attribution. The sustained run also records page-level long tasks, fresh classification and restoration at five checkpoints, and garbage-collected feed-target heap, DOM and listener counts before, during and after filtering. The final checkpoint must receive its own synthetic provider reply and be restored by Pause. Fresh post and restore timings include harness polling and message round trips.

Add `--ads-smoke` to save **Ads → Hide** in the packaged extension settings after the organic feed check. The fixture checks that Show and Pause restore ads and that Ads-only filtering sends zero provider requests. Use the short preflight for a quick run.

The fixture reports concurrent HTTP requests at the provider boundary. Internal scheduler and classification-cache high-water marks, retained-object attribution and live provider timing require separate measurements. Retain the report with its trace files for reproduction.

Run `node experiments/browser-feasibility/assess-soak.mjs <report.json>` with both raw trace files beside the original report. The [assessor](../../experiments/browser-feasibility/assess-soak.mjs) verifies trace hashes, viewport parity, checkpoint progression, request counts and restoration. It identifies the main renderer by the 120-frame scroll and checks for content-script activity only during filtering. Ambiguous or incomplete evidence fails validation. Exit code 2 flags a missed timing target, page long task, active scroll task over 50 ms or net listener growth for investigation. A clean run covers these samples only.

### December 12, 2026 ? sustained Chrome run after compact history

[Measured report and trace digests](../../experiments/browser-feasibility/evidence/chrome-feed-soak-dec12.json) for merged commit `2b2b002`, ZIP SHA-256 `a8009951309237fdcab372c10492bcaf44673dc73f932237ca08a1f03560cbe3`. Windows 10.0.26300, i7-13650HX, 23.7 GiB, Chrome 158.0.8127.108, 764 ? 485 at DPR 1, Node 24.22.3. Run with `--soak --route-smoke --ads-smoke` and no duration or history override. The provider was a local deterministic fixture. The later toolbar and focus changes were outside this build.

- In 30 minutes, 3,513 feed cycles produced 3,672 simulated requests, at most one in flight and zero unexpected requests. Each checkpoint made one request. Classification took 104, 218, 107, 109 and 107 ms. Show took 5, 9, 7 and 5 ms. Final Pause restored all 200 posts in 29 ms.
- The reload took 336 ms and the 120-node burst took 874 ms. Both met the 2 s target that the December 8 run missed. The new burst revealed in 3 ms. The separate Ads-only check made zero provider requests and passed reveal, correction, Pause, Resume and reset.
- Matched scroll p95 frame intervals were 6.2 ms both times. The baseline had one 72.8 ms maximum frame interval. The active maximum was 6.6 ms. The longest renderer task was 0.890 ms across 748 tasks before installation and 1.046 ms across 1,723 tasks while filtering. Neither trace had a task over 50 ms. The sustained page observer also recorded no long tasks.
- Six feed listeners remained before enabling and after Pause, with zero extension-owned nodes after Pause. Used heap grew by 819,744 bytes. Inspect retained objects in a repeat run before concluding that memory is stable. The full traces stay local because they include browser process metadata.

These are individual observations on one machine. They do not establish classification p95, explain the timing change by themselves or qualify a signed build.

### December 12, 2026 — request history after a worker restart

Set `CLEAREDIN_ROUTE_HISTORY=3000` and `CLEAREDIN_SOAK_MINUTES=0.05` and run `node experiments/browser-feasibility/browser-runner.mjs chrome --soak --route-smoke --ads-smoke`. After Pause, the disposable fixture seeds the requested number of synthetic reservations, stops the worker and checks the count through public status before the route probe. Leave the history variable unset for a normal soak.

On Windows 10.0.26300, i7-13650HX, 23.7 GiB and Chrome 158.0.8127.108, three fresh profiles per ZIP recorded these classification and hide times in milliseconds, including polling. The fixture uses a local TypeSafe response and a 100,000 request limit.

| Chrome ZIP SHA-256                                               | Reload           | 120-node burst   |
| ---------------------------------------------------------------- | ---------------- | ---------------- |
| 3635b7160bd211811b6669591cb17ed03c14d60aa0bc9a11b8cfa763497115e0 | 2748, 2854, 3375 | 4344, 5144, 5584 |
| e9ca49bc034f7be90a81fc840eeb4420d0b3c413f199dfdbf9ae5cb559a56d0f | 870, 548, 547    | 2061, 1409, 1413 |

Reusing validated history in the single background writer and avoiding unchanged writes brought the median below two seconds in both probes. One burst still exceeded the target. All six runs restored 200 posts on Pause, sent zero Ads-only requests and saw no unexpected fixture traffic. These short runs cannot establish p95 or live latency. Each accepted reservation still writes the whole ledger before dispatch.

### December 8, 2026 — Chrome 158 on Windows

The [packaged run](../../experiments/browser-feasibility/evidence/chrome-feed-soak.json) completed 3,508 recycling/removal cycles in 1,800.354 seconds. The fixture recorded 2,992 synthetic provider requests, a maximum of two in flight and zero unexpected requests. Each of the five timed probes reached the provider exactly once. Classification and hide took 115, 329, 543, 657 and 1,306 ms. Show restored the first four probes in 3–5 ms. The final Pause restored all 200 posts in 285 ms, within the 500 ms cross-tab target. This single pause exceeded 100 ms and cannot establish a p95.

Both 120-frame traces had a 6.2 ms p95 frame interval. Across the captured renderer main threads, the longest task was 0.896 ms before installation and 9.213 ms while filtering. The page reported zero long tasks during sustained filtering. After Pause, the listener count returned to six, the installed-but-disabled baseline. The garbage-collected JavaScript heap was 2,199,408 bytes after Pause versus 1,439,640 before enabling. The report includes the DOM counts and heap sizes, browser/package identity and SHA-256 of each local trace.

At the end of the run, entering the feed from Jobs and reloading took 4,249 ms to classify a fresh post. A second fresh post after the 120-node burst took 6,737 ms. Both exceeded the 2 s classification target and stayed within the 10 s deadline. All 20 sponsored posts remained visible and Pause removed every extension-owned node. These measurements used a 100,000-request test limit to exercise sustained traffic, compared with the default daily limit of 200.

Six additional disposable Chrome profiles compared the same ZIP with 150 or 3,000 synthetic requests already in its usage history. At 150 entries the median time from insertion to hide was 314 ms after a reload and 1,325 ms after a burst. At 3,000 entries it was 2,362 ms and 3,665 ms respectively. Each burst had nine competing fixture requests ahead of the measured post. Most of the extra delay occurred before the local provider received that post. The timing includes feed discovery, scheduling and budget accounting. [Six runs and measurement method](../../experiments/browser-feasibility/evidence/chrome-history-timings.json)

## November 21, 2026 — installed Firefox on a synthetic home feed

The 200-card run exposed a discovery bug when more cards arrived than the pending queue could process. The walker now pauses until there is room. A [200-post regression test](../../packages/linkedin-adapter/tests/adapter.test.ts) checks that every card reaches the intersection observer.

| Measurement                                             | Samples |  Median |     p95 | Maximum |
| ------------------------------------------------------- | ------: | ------: | ------: | ------: |
| No-extension scroll frame interval                      |     120 | 6.06 ms | 6.06 ms | 6.08 ms |
| Enabled-extension scroll frame interval                 |     120 | 6.06 ms | 6.06 ms | 6.08 ms |
| Reveal button handler through visible layout            |      20 |    2 ms |    4 ms |    4 ms |
| Pause from settings through restoration in the feed tab |      20 |   34 ms |   64 ms |  104 ms |

The pause and reveal p95 values met the 100 ms target on this host. One pause took 104 ms. The Firefox frame samples describe one short headless scroll. A sustained Firefox run, heap-retention analysis and live API timing remain open.

**Environment.** Temporary installation in headless Firefox 160.0.1, Windows 10.0.26300, Intel Core i7-13650HX, 23.7 GiB RAM, 1366 × 683 CSS pixels at DPR 1. Built with Node 24.22.3. Firefox ZIP SHA-256 was `201b970fbe7dbe354c655a1daca2f107dcfe2f55bddee7cc70cee088e1e6894f`. The TypeSafe adapter used `jev-1.14.0` with local deterministic responses and the preview thresholds. The timing run sent 244 synthetic requests across initial filtering and repeated pause/resume, representing 168 distinct organic texts. No sponsored text reached the fixture.

### Reproduce the exercise

1. Build the Firefox package. Use a disposable profile and a loopback-only HTTP CONNECT proxy serving local HTTPS fixtures for `www.linkedin.com` and `api.typesafe.ai`. Reject all other destinations and disable direct proxy failover. Trust the test certificate only in this profile. Use a dummy key.
2. Serve a standard HTML page at `/feed/?sort=recent` with a single `main > [role="feed"]` element containing 200 `article.feed-shared-update-v2` cards. Give each a unique activity URN and a short, uniquely numbered sentence inside `.update-components-text`. Mark every tenth card with `.update-components-actor__sub-description` containing “Promoted”. Give cards and placeholders a minimum height of 104 CSS pixels.
3. Before installing the extension, scroll the foreground tab from top to bottom in 120 equal viewport-position steps, one per `requestAnimationFrame`. Record adjacent callback timestamps. Install the package, allow the TypeSafe host and Firefox data permissions in the disposable profile, configure the dummy session key, select **Hide** for Product launch, and explicitly consent and enable. Set a high synthetic request budget to allow repeated restores. For each local System One request, use the requested model name and answer the sufficiency and product-launch questions with a noul score of 1 and all other questions with 0. Return integer dummy token counts. Repeat the same scroll with the extension enabled.
4. Scroll to 20 evenly spaced positions. At each, wait for a visible placeholder. Record `performance.now()`, activate its Show button, synchronously read the original article's `offsetHeight`, require a visible result, and record elapsed time. This measures handler plus layout time.
5. For each of 20 pause cycles, return to the top, wait for at least two hidden articles, and attach a feed-tab mutation observer for changes to `hidden`. From the separate settings tab record `performance.timeOrigin + performance.now()` immediately before sending the normal pause command. Record the corresponding feed timestamp when the observer first finds zero hidden articles, then resume. Calculate median and p95 with nearest ranks. Inspect the fixture's request log for sponsored text.
