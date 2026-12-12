# Distribution decision

**Current scope** · The website offers a synthetic demo. Keep the extension in development. The repository has no written platform approval for a live trial or store distribution. The [platform policy](https://www.linkedin.com/help/linkedin/answer/a1341387) is a concern even when only the appearance changes locally.

| Path | What can proceed | What is still needed |
| --- | --- | --- |
| Website and offline fixtures | Exercise rules, review synthetic samples, inspect the package and test recovery. | The web owner confirms operator details and any public announcement. |
| Desktop Ads only | Verify label detection on local Chrome and Firefox fixtures with no API key. | Product owner obtains a decision covering access to the feed, reading labels and reversibly hiding cards. Obtain permission for any live test account and session separately. |
| Provider filtering | Review data flows and run synthetic adapter tests against fixtures. | Confirm permission for extracting and transmitting eligible organic text in addition to modifying the view. Each recipient needs its own approval, restricted test key, spending authorization, retention review and human evaluation. |

If the approved scope excludes provider processing, prepare a separate build without provider permissions, connection controls or network adapters. A switched-off setting in the current ZIP still leaves those capabilities present. If no modification is authorized, retain the stand-alone demo and offline fixtures. Keep installation links to approved stores absent until actual review and approval.

## Request draft for the product owner

> We are evaluating a desktop browser extension that changes the installing user's view of the home feed. It detects visible Sponsored or Promoted labels and lets users temporarily collapse or restore posts. An optional second mode sends selected visible organic post text to a model provider chosen by the user after consent. The extension does not automate posting or account actions. May we conduct a limited test of either mode? Please specify which actions, accounts, browsers, locales and data uses are permitted, the test period and any limits. Please address public distribution separately from a supervised test.

This draft has not been sent. Record the decision date, granting party, allowed scope and expiry, and a reference to a redacted approval in the [release ledger](gates.json). Keep credentials, cookies, private correspondence and real feed samples outside the repository.

## Live qualification once authorized

1. Record the approved build commit, ZIP digest, browser and OS versions, locale, date, tester and scope. Start in a clean test profile. Inspect the actual permissions before enabling.
2. Start with Chrome Ads only. Verify labeled and ambiguous examples, ordinary use of “Sponsored” in a body, expanded posts, corrected matches, Pause, route changes and reset. Check that no provider permissions are granted and no provider requests occur. Repeat on Firefox. Save counts and sanitized outcomes only.
3. If separately approved for a provider, set a restricted key and issuer-side spending limit for that recipient. Begin with one fixed connection test and reconcile the provider's usage record. Stop on unexpected charges, unexpected outbound data, persistent credentials after restart or a recipient mismatch. A request limit cannot bound a bill when per-request prices vary.
4. Only after permission and consent for feed processing, qualify the selected model and locale against the frozen review. Record attempt counts, actual cost when known, failures, latency and restoration. Keep key entry inside the extension, revoke the test key at the issuer and clear the profile afterward.

A temporary installation cannot prove signed-install persistence. Record the signed identity, prior and recovery versions, paused state, surviving preferences, budget and credential behavior on both browsers. Include the incident lead, backup and the test result before signing off recovery.
