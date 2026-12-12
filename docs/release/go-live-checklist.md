# ClearedIn go-live checklist

The website demo uses a synthetic feed. The desktop extension is a locally installable development preview. The [release ledger](gates.json) records the status, accountable role and evidence for each publication decision. [Public demo](https://clearedin.sush.dev/demo/) · [Install the local preview](../../README.md#install-a-local-preview)

## Website demo announcement

| Area | Repository evidence | Remaining work |
| --- | --- | --- |
| Demo and performance | The site builds a demo with 12 rules and 14 synthetic posts. Local browser checks cover layout, keyboard reveal and reduced motion. [Verification record](../completion-audit.md) | Recheck the hosted release candidate on desktop and mobile after a deployment. Review field LCP, INP and CLS when available. |
| Search and sharing | The production build checks canonicals, social metadata and the sitemap. Preview builds carry `noindex`. | Rerun `node scripts/check-deployment.mjs` after changes and inspect sharing cards. Review indexing after the owner verifies the Search Console property. |
| Privacy and accessibility | Production analytics requires opt-in. The footer allows withdrawal. Windows checks covered keyboard navigation, cross-tab withdrawal, Chrome forced colors and native 200% zoom in Chrome and Firefox. [Accessibility results](../../tests/accessibility/README.md) | Confirm deployed analytics traffic and disclosures against the approved configuration. Complete screen-reader and remaining browser and OS checks. |

The web and privacy owners confirm the public operator, monitored contact, markets, analytics configuration, and access and retention for analytics and hosting logs. The web owner approves the announcement and any production promotion. [Privacy notice](https://clearedin.sush.dev/privacy/)

## Desktop extension publication

[Distribution decision and authorization request](distribution.md) ? [Data flow and permission review](data-disclosures.md)

Ads only checks labels locally without a key. For organic Hide rules, the development build lets the user grant provider permission, save a session API key, test the connection with a synthetic example, choose rules and explicitly enable filtering. It sends eligible organic post text to the selected provider. The optional Ads rule uses recognized disclosures locally. Pausing restores collapsed posts. The product owner approved this opt-in workflow. Public distribution scope still requires a decision. [Security design](../security-and-privacy.md)

| Area | Repository evidence | Remaining work |
| --- | --- | --- |
| Feed and providers | The Chrome package exercised onboarding, inferred hides, sponsored exclusion, reveal and cross-tab pause on an offline feed. Firefox exercised permission denial, grant and revocation in disposable profiles. [Verification record](../completion-audit.md) | Qualify current LinkedIn markup and sponsored labels in the agreed locales. Run each shipping provider with an authorized, restricted key and record data sent, usage charges, failure behavior and recovery. |
| Classifier quality | The CLI scores held-out outcomes, checks the documented confidence bounds and ties the report to the input digest and declared run configuration. [Evaluation instructions](../testing-and-evaluation.md#evaluating-a-provider) | Assign two independent annotators, adjudicate the corpus and freeze the run configuration. Record held-out outcomes and review provenance, calibration and the numerical results. |
| Performance and accessibility | Chrome completed a 30-minute offline feed run. Firefox measured reveal and cross-tab restoration on 200 fixture posts. [Performance evidence](../../tests/performance/README.md) · [Accessibility protocol](../../tests/accessibility/README.md) | Qualify post-soak latency, retained memory, Firefox endurance, live latency and reference hardware. Complete the manual browser and assistive-technology matrix. |
| Security and privacy | Provider permission, explicit consent, privileged session storage, request limits and revocation controls are implemented. [Security design](../security-and-privacy.md) | Verify credential removal and restart on persistent installs. Recheck the release candidate's dependencies and outbound data against the approved provider and store declarations. |
| Store and recovery packages | Both browser ZIPs, reviewer source and local Mozilla validation have a documented build path. Both browsers retained and reset a rule in a local unsigned upgrade rehearsal. [Store reviewer notes](store-review.md) · [Release and recovery](README.md) | Apply approved identity and version. Build from the approved tag and verify digests. Exercise signed installation, upgrade and recovery. Finalize listings and submit through the authorized publisher accounts. |
| After store approval | The site provides a demo and local-preview installation instructions. | Verify the store listings and install flows, publish the approved install URLs, and monitor store notices and support reports. |

### Decisions and access the owners provide

- The product owner confirms public distribution scope, markets, target browsers and shipping providers, including the terms of user-paid provider usage. Arrange a supervised live check with an authorized LinkedIn session and restricted provider credentials entered directly in the extension.
- The evaluation and QA owners assign annotators and reviewers, arrange permitted data and test coverage, and record acceptance against the ledger evidence.
- The privacy owner approves the provider disclosures, retention and store declarations. The release owner selects the publisher, license and stable Firefox ID, completes account verification and authorizes submission. [Chrome submission](https://developer.chrome.com/docs/webstore/publish) · [Mozilla submission](https://extensionworkshop.com/documentation/publish/submitting-an-add-on/)
- The release owner assigns a support contact and incident responder, rehearses recovery with the release candidate and records acceptance before release.
