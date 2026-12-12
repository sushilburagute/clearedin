# Browser feasibility probe

This isolated WXT extension uses a fixed dummy credential and a loopback feed. For the shipping extension’s settings checks, use the [packaged-browser instructions](../../docs/testing-and-evaluation.md#browser-checks).

## Run the probe

After the root frozen-lockfile install, run these from the repository root. The tooling reuses the extension’s locked dependencies through a local junction or symlink. Run the probe tests separately from `pnpm test`.

```sh
node experiments/browser-feasibility/tooling.mjs check
node experiments/browser-feasibility/tooling.mjs test
node experiments/browser-feasibility/tooling.mjs build
node experiments/browser-feasibility/tooling.mjs zip
node experiments/browser-feasibility/inspect-artifacts.mjs
node experiments/browser-feasibility/browser-runner.mjs chrome
node experiments/browser-feasibility/browser-runner.mjs firefox
```

Run the browsers sequentially. The fixture uses port 8765 and Firefox Marionette uses port 28765. Defaults use standard Windows browser paths. Pass an executable path after the browser name to override. Each run starts a disposable profile and writes results to the ignored `results/` directory. Exit 1 indicates a failed check and exit 2 indicates outstanding manual checks.

On Windows, Chrome 157.0.8103.51 and Firefox 160.0 isolated the seeded dummy from content scripts and retained it across background termination. Chrome used `TRUSTED_CONTEXTS`. Firefox used its native privileged-only session area. The local and sync areas stayed empty. [Chrome results](evidence/chrome-windows.json) · [Firefox results](evidence/firefox-windows.json) · [Artifact hashes](evidence/artifacts.json)

## Packaged Firefox feed

Run from the repository root with Firefox and OpenSSL installed. The driver also recognizes the OpenSSL bundled with Git for Windows.

```sh
pnpm package:firefox
node experiments/browser-feasibility/browser-runner.mjs firefox --ads-smoke
```

The driver verifies the disposable profile's proxy settings before temporarily installing the ZIP. Only the synthetic feed can connect to the local TLS fixture. Firefox accepts its generated certificate in this test profile only. The proxy denies all other destinations. The profile is removed on exit.

The [Firefox 162.0 run](evidence/firefox-ads-smoke.json) used the Windows package built from `2b2b00287e0189633db466a49d2e54878a45b506`. Both Sponsored and Promoted labels triggered a collapse. All 180 organic cards stayed visible, including one with “Sponsored” in its body. The test checks correction, Pause, Resume and reset across two tabs and fails on any provider connection attempt.

The report in `results/firefox-ads-smoke.json` includes the ZIP hash. It covers a temporary installation and synthetic markup. Signed restart, real feed compatibility and provider qualification remain open.

## Recovery and local AI

Use `chrome --upgrade` and `firefox --upgrade` with the same runner. In a disposable installation, the exercise saves a rule and seeds a v2 ledger containing 257 simulated attempts. The higher-version worker must report that count through the normal public status message, remain paused without provider consent and then clear the count on reset. Never test a downgrade against a real profile. Older builds cannot read compact histories.

The Chrome `--local-ai` flag queries availability only. With `chrome --upgrade --local-ai-smoke`, the runner disables background networking and component updates, blocks hostname resolution, marks the options page offline and requires the browser's Prompt API to report an installed model. Otherwise it skips inference. It never requests a model download. Each of eight fixed examples gets a fresh session. Only valid label sets, aggregate accuracy counts and timing are used. A technical label protects a post from a matching engagement-bait rule. The experiment is outside the shipped extension. It has no live input, no fallback provider and no release quality claim.

## Remaining manual gates

1. Run `node experiments/browser-feasibility/serve.mjs`. In a disposable profile, load the probe’s `.output/chrome-mv3` directory or `.output/firefox-mv3/manifest.json`. Seed the dummy in options, verify local and sync storage stay empty, and inspect the sanitized report at `http://127.0.0.1:8765/feed/`.
2. Use the options button to request the optional example.com host. Deny, grant, then revoke access, refreshing the snapshot to verify each state.
3. Use an installation that persists across a full browser restart. Seed the dummy, close every process for that profile, and reopen the same installation. Verify that the credential is absent and the trusted facility remains available. Reloading or reinstalling also clears session data and invalidates this check. Firefox requires a persistent signed test installation for this step.
4. Verify explicit clearing and record browser version and outcomes before making a production credential decision.
