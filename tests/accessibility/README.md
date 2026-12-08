# Packaged accessibility validation protocol

## December 8 local results

Chrome 158.0.8127.108 on Windows ran axe-core 4.14.1 on the nine routes in the local production build plus the packaged options and popup page layouts. Each ran at 1440 pixels in light mode, 375 in dark mode and 320 in forced colors, with reduced motion enabled. The WCAG A and AA rule tags through WCAG 2.2 reported zero violations across 33 scans, and all pages fit the viewport. The scanner used a disposable profile and locally injected axe. The popup layout scan opened its URL as a tab. A separate native toolbar invocation verified the setup state. [Per-page scan results](chrome-axe.json)

The scanner requested further inspection of gradients and forced colors. Sampled foreground/background ratios on the primary action, preset, recruiting headline and select controls ranged from 5.69:1 to 21:1. Both demos passed keyboard shortcut, reveal and focus restoration checks. The role-card headline fits its text panel at 320 pixels.

At native 200% browser zoom on Windows, all nine website pages and the packaged settings page fit their viewport without horizontal scrolling. The first Tab reached the skip link on every website page, and Enter moved focus to its main content. [Chrome 158 results](chrome-zoom.json) · [Firefox 161 results](firefox-zoom.json)

Screen-reader acceptance, previous Chrome and Firefox ESR, and the supported macOS and Linux combinations remain open.

## Acceptance protocol

Record source SHA, package checksum, OS/browser and assistive-technology version for each run. Required matrix: Chrome stable/previous and Firefox stable/ESR on Windows/macOS, plus supported Linux smoke. Record unsupported combinations explicitly.

For extension onboarding, popup, settings and website at 320, 375, 768, 1024 and 1440 CSS pixels:

1. Use keyboard only to consent, change all category modes, pause/resume and reveal a post. Verify visible focus, labels, logical order and no traps.
2. Focus a link within a post when a hide result arrives. Confirm focus is preserved and the post is not collapsed around focused content. Reveal via keyboard and confirm exact restoration.
3. With a screen reader, inspect placeholder name/reason and button semantics; ensure status updates are understandable without repetitive announcements.
4. Test 200% zoom, forced colors and reduced motion, and check contrast and target sizes. Confirm controls and text remain usable without horizontal loss of content.
5. Run an automated accessibility scan on every page/state, retain its output, and manually review what it cannot establish.

Record pass/fail/pending per item, reproducible steps, expected/actual behavior, severity, component owner and verified-fix commit. Never label a source inspection or unit test as a packaged screen-reader pass.
