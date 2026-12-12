# Data disclosures for store review

These are engineering inputs for the publisher. Confirm the shipping build, operator, markets, provider terms and retention before completing either store declaration.

| Trigger | Data and purpose | Destination and lifetime |
| --- | --- | --- |
| Install, open or pause | Local preferences, optional provider selection and consent state | Extension-local storage until reset or removal. Installation starts disabled. |
| Ads only | Inspect the visible sponsored label to collapse the matching card. Skip organic body extraction. | In the tab. Enabling replaces rules and withdraws provider consent. It keeps any existing session key and limits. |
| A post collapses or the user chooses Incorrect match | Increment category totals, counting repeat hides. Never save the post, link, identity or event time in the totals. | Privileged session storage until session end or reset. No provider feedback. |
| Save a provider key | Authenticate requests to that provider. No browser sync. | Privileged browser-session storage until disconnect, reset or session end. The selected provider receives the key for each authorized call. |
| Test connection | Send a packaged sample, classification instructions and authentication header. | Direct HTTPS to the chosen provider. A test is separate from permission to send feed text. Charges may apply. |
| Consent and enable other Hide rules | Classify eligible visible organic post text. Names and personal information in that text can be transmitted. Exclude author profile fields, comments, messages, ad text and local post identifiers. | Direct HTTPS to the selected provider, which can see the network address. Provider retention and account terms apply. Pause stops new requests. Clearing the browser does not delete provider records. |
| A provider attempt starts | Enforce limits with a generated request ID, provider, timing, accounting day, generation and available cost data. Failed attempts count. | Extension-local ledger for the current and previous accounting day, pruned on subsequent access. Disconnect keeps accounting. Reset clears it. |
| Review diagnostics | Recent sanitized diagnostic codes and classification cache stay in memory. | No automatic upload. Share only reviewed diagnostics. |

## Permission justifications

- **storage** holds preferences and accounting locally and credentials and activity totals in session storage.
- **Home feed** access is limited to the top frame of the supported desktop feed paths. The content script observes changes to apply and restore the user's rules.
- **Optional API origins** let a user grant access to their chosen recipient. Review the exact origins, model names and retention links in the accompanying manifest summary.
- **Firefox** declares no required data collection and requests optional authentication information and website content for provider operation. For Chrome review, include both authentication information and website content in the disclosure review. Assess any additional categories applicable to user-supplied post text and the operator's data handling.

Website analytics are a separate, opt-in website function. Do not attribute website analytics to the packaged extension. Record the operator, log access, retention and deletion contacts for hosting and analytics separately.
