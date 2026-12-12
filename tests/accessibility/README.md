# Packaged accessibility validation protocol

## December 12 keyboard and toolbar audit

The [offline Chromium check](check-chromium.mjs) exercised the production-mode website and unpacked Chrome build on Windows with Playwright Chromium 160.0.8195.19 and axe-core 4.14.1. All 93 scans completed with zero reported WCAG A/AA violations, zero horizontal overflows and zero blocked page requests. Nine scans marked color contrast for human inspection. Those were the draft preset at five widths and four forced-color cases on the homepage, installation and missing-page views.

| Surface                                             | Checks | Result                                                                                                                                                                                             |
| --------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| All 13 public routes, including the four docs pages | 65     | The first Tab reached the skip link. Enter focused the main content or named guide article.                                                                                                        |
| Homepage and full demo with active rules            | 10     | Keyboard reveal returned focus to the selected post. The full demo identifies the post in the button name.                                                                                         |
| Fresh settings, local Ads and preset drafts         | 15     | Focus followed enable, Pause, Resume, discard, save and reset. Live save feedback remained mounted.                                                                                                |
| Native toolbar                                      | 3      | Setup measured 360×288, active Ads 360×483 and paused Ads 360×462 CSS pixels. The action was visible and named in Chromium's accessibility tree. Enter paused filtering and focus moved to Resume. |

Before the fix, the native popup opened at 88×510 with 1,990 pixels of content. Every word could wrap without producing horizontal overflow. The check opens the actual toolbar action and requires a width of at least 320 pixels with the primary action in view. The website and settings runs use 320, 375, 768, 1024 and 1440 CSS pixels, reduced motion, forced colors at 320 and dark mode at 375. Manual screen-reader, native zoom and remaining OS/browser acceptance are still outstanding for these changes.

The tested Chrome ZIP had SHA-256 `6d39f764e6ecaa5bac8644b3491ed1395478b6ce33bf28ccb757148537995106`. The scanner hashes the sorted relative names and bytes of the unpacked extension (`5bfa2201c567d77ac9b56c2cbb3383c7a14cbe011ebb73bda7e842c3ac9261c3`) and website (`51ff05f27b5bc28536f9cf5a9000c346520b7d774a16172e068b37e1125b021c`). These measurements describe the development build tested on December 12. Repeat them on the final signed candidate.

### Reproduce offline

Use a preinstalled Playwright Chromium binary for playwright-core 1.66.0. Provide axe-core 4.14.1 and playwright-core 1.66.0 under `artifacts/accessibility/node_modules` or via `NODE_PATH`. These are separate local test tools. The audit never downloads a browser or dependencies.

From the repository root with `VERCEL_ENV=production`, run the following commands.

```sh
pnpm --filter @clearedin/website build
pnpm package:chrome
node tests/accessibility/check-chromium.mjs
```

The script creates a disposable profile, serves the built files from memory through browser request interception and blocks other HTTP(S) requests from pages. Each completed run writes `artifacts/accessibility/chromium-audit.json` with the browser version, bundle hashes, viewport measurements and findings. Review incomplete checks alongside the manual protocol below.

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
