# Verification record

## December 8 launch candidate

The public extension release is **on hold**. The [release ledger](release/gates.json) lists each outstanding decision. The following checks used local builds and synthetic posts.

| Area | Evidence |
| --- | --- |
| Security | Budget changes and removing the final hide rule cancel outstanding work. Replacing a key with malformed input preserves the existing consent and credential. Provider failure diagnostics contain allowlisted fields only. Workspace, production and Mozilla validator dependency audits returned zero known advisories on December 8. |
| Extension UX | The native Chrome toolbar popup displayed setup status. Two open packaged settings tabs saved different rules, preserved an unsaved draft, and retained both edits after reopening. The popup explains the reload needed for some same-document navigations and the spending cap that blocks unpriced requests. Chrome 158 and Firefox 161 saved, reopened and reset settings in disposable profiles. [Chrome upgrade](../experiments/browser-feasibility/evidence/chrome-upgrade.json) · [Firefox upgrade](../experiments/browser-feasibility/evidence/firefox-upgrade.json) |
| Website accessibility | Nine production-build pages and both extension page layouts had zero automated WCAG violations across 33 Chrome scans. Keyboard reveal and reflow passed on both demos at five widths from 320 to 1440 CSS pixels. Native screen-reader acceptance and the rest of the browser matrix remain open. [Scan results and limitations](../tests/accessibility/README.md) |
| Website performance and SEO | Compared with `a1ec39d`, the homepage image response fell from 43,230 to 22,240 bytes on mobile and 24,114 to 12,690 on desktop. The stylesheet fell from 18,679 to 15,258 bytes. Median LCP over three cold loads per build fell from 1,536 to 1,460 ms on mobile and 1,656 to 1,528 ms on desktop using local Chromium, Fast 3G and 4× CPU throttling. Both demos scored 100 on local mobile Lighthouse SEO and accessibility checks. Production and preview builds passed their separate crawl checks. Hosted indexing and field performance remain open. |
| Feed performance | Initial discovery of 200 fixture cards took 1,000 computed-style reads, down from 6,500. A separate append-only regression visited all 330 cards and returned to earlier posts. Native intersection registrations follow the host's connected posts. Extraction and identity state stay bounded at 250, with viewport work processed in batches of 20. [Adapter regressions](../packages/linkedin-adapter/tests/adapter.test.ts) |
| Firefox feed behavior | The Firefox 161 temporary package loaded a 200-post home feed over a loopback-only proxy. The fixture granted optional permissions in its disposable profile. Ten organic posts were hidden before reveal, and pausing from settings restored every post. The fixture rejected sponsored text and saw zero unexpected requests. [Firefox package digest, request count and observations](../experiments/browser-feasibility/evidence/firefox-feed-smoke.json) |
| Classifier evidence | The evaluation CLI records the input digest and checks confidence bounds. Version 2 distinguishes simulated outputs from recorded provider runs. A release-quality held-out evaluation still requires independently adjudicated labels and provider outcomes. [Evaluation instructions](testing-and-evaluation.md) |

Independent review found that a large feed update could suspend filtering until reload. The packaged regression reproduced the failure on the earlier candidate. The corrected Chrome build recovered after one update added 120 unrelated elements, classified one fresh organic post in 1,088 ms and restored it with Show in 8 ms. A second fresh post was restored by Pause, leaving all 200 posts visible. Pause and consent withdrawal also cancel pending recovery in the integration suite. [Packaged check](../experiments/browser-feasibility/feed-soak.mjs) · [Integration regressions](../tests/integration/content-session.test.ts)

## November 21 opt-in extension checks

- Chrome 157.0.8103.80 on Windows ran the packaged onboarding and home-feed workflow against offline fixtures. Two organic posts were collapsed, a sponsored post stayed visible, and pausing restored posts in two tabs. The test made one sample request and two classification requests to the loopback provider. [Archive hash, observations and reproduction steps](../experiments/browser-feasibility/evidence/chrome-feed-onboarding.md)
- Firefox 160.0.1 on Windows ran two disposable-profile tests against the temporary ZIP with SHA-256 `989be92b386c7fd246084ca088041a4385d35e8b9c3c896ded4272f525db6b74`. The native dialog presented the selected provider origin, authentication information and website content permissions. Denial kept key entry disabled. After granting access and saving a dummy key, revoking either the host or the website-content permission cleared the key and disabled entry. Both profiles entered and exited the synthetic setup demo. The network observer recorded zero attempts to contact LinkedIn or a provider.
- Both browsers saved a category change, retained it when reopening options and restored the defaults after confirmed reset. Live LinkedIn markup, paid provider responses and signed Firefox installation across a browser restart still need verification. [Release ledger](release/gates.json)

## November 20 development audit

| Area | Verified in the development build |
| --- | --- |
| Repository | 282 package/evaluation tests, 19 script tests, and 57 integration tests passed. One opt-in live provider test was skipped. Lint, formatting, types, nine static pages, and browser ZIP/build parity passed. |
| Extension settings | Chrome 157.0.8103.80 and Firefox 160.0.1 on Windows saved a category rule, retained it after reopening options, and restored defaults after a confirmed reset. Credential entry stayed disabled. |
| Website | Headless Chrome checked the homepage and demo at 320, 360, 768, and 1440 CSS pixels using the packaged content security policy. Keyboard reveal restored focus. Dark mode was checked at 768 pixels and reduced motion at all four widths. |
| Demo size | Computing the fixed outcomes at build time reduced uncompressed client JavaScript from 105,026 to 1,402 bytes. The demo covers 12 categories with 14 synthetic posts. |
| Storage timing | With 200 synthetic ledger entries, five warmups, and 50 measured reads per version, reusing the timezone formatter reduced median public-status read time from 12.1 ms to 1.3 ms in Node. |
| Feed behavior | Synthetic integration tests cover recycled posts, stale replies, same-generation preference changes, cancellation, placeholder tracking, and restoration on pause. |

The earlier browser probe tested session isolation and background termination with a dummy credential. Persistent-install restart and interactive permission grant, denial, and revocation still need evidence. [Chrome probe results](../experiments/browser-feasibility/evidence/chrome-windows.json) · [Firefox probe results](../experiments/browser-feasibility/evidence/firefox-windows.json)

Live-feed compatibility, accepted provider configurations, independently calibrated thresholds, manual accessibility acceptance, and long-running packaged performance remain open. Track owners and decisions in the [release ledger](release/gates.json). Use the [test guide](testing-and-evaluation.md) to reproduce checks.
