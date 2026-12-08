# ClearedIn

ClearedIn is a development preview for a user-controlled LinkedIn home-feed filter. In desktop Chrome or Firefox, open the extension settings, select a provider, grant access, enter your own session key, and test the connection with a sample. Choose which categories to hide or protect, review the data disclosure and enable filtering. Set **Ads** to **Hide** to collapse posts labeled Sponsored or Promoted. Ad text stays in the browser. The [website demo](https://clearedin.sush.dev/demo/) uses 14 synthetic posts and works without a key. Store listings and classifier quality acceptance are pending.

## Run locally

Use Node **24.22.3** and pnpm **12.4.1**. From the repository root, install dependencies and start the app you want to work on.

```sh
pnpm install --frozen-lockfile
pnpm --filter @clearedin/website dev
pnpm --filter @clearedin/docs dev
```

For the extension, run `pnpm --filter @clearedin/extension dev` for Chrome or `pnpm --filter @clearedin/extension dev:firefox` for Firefox. Development and fixture tests require no API key. If your shell has a different Node version, prefix pnpm commands with `npx --yes --package=node@24.22.3 --package=pnpm@12.4.1`.

## Install a local preview

Use a disposable desktop browser profile. Build the package for your browser from the repository root.

| Browser | Build                  | Load locally                                                                                                                                                                                       |
| ------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chrome  | `pnpm package:chrome`  | Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select `apps/extension/.output/chrome-mv3`.                                                                   |
| Firefox | `pnpm package:firefox` | Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `apps/extension/.output/firefox-mv3/manifest.json`. Firefox removes this installation when it restarts. |

Open **ClearedIn Development** from the browser's extensions menu and choose **Set up feed filtering** on a fresh profile. Select **Explore synthetic UI demo (no provider connection)** in settings to try the controls with the built-in sample. Use the [packaged browser checks](docs/testing-and-evaluation.md#browser-checks) for a repeatable local test and the [store reviewer notes](docs/release/store-review.md) for ZIP verification.

## Deploy the website to Vercel

Import the repository with **Root Directory** set to `apps/website` and leave **Include source files outside of the Root Directory in the Build Step** enabled. The [Vercel configuration](apps/website/vercel.json) builds Astro and the [Fumadocs guides](apps/docs/content) using the pinned pnpm version. The combined output serves the guides at `/docs/`. The install skips lifecycle scripts because the root `prepare` script generates browser extension files. The demo and guides need no environment variables or API keys.

Edit the guides at `http://localhost:3000/docs/` using the docs dev command above. To check navigation between the website and the guides locally, run `pnpm --filter @clearedin/website build` and then `pnpm --filter @clearedin/website exec astro preview`.

The public demo runs at [clearedin.sush.dev](https://clearedin.sush.dev/). Its pages allow indexing when Vercel builds with `VERCEL_ENV=production`. Production `robots.txt` points to the canonical sitemap. Other builds disallow crawling, omit the sitemap, and carry a `noindex` directive. The 404 page always carries `noindex`. Production visitors can opt into Google Analytics or withdraw through the footer’s Analytics settings. All deployments apply the security headers and give Astro’s fingerprinted assets a one-year browser cache. When changing the workspace pnpm version, update both commands in `apps/website/vercel.json` as well.

## Commands

| Command                                            | Purpose                                                                          |
| -------------------------------------------------- | -------------------------------------------------------------------------------- |
| `pnpm lint`, `pnpm format:check`, `pnpm typecheck` | Check code, package boundaries, formatting, and types                            |
| `pnpm test`                                        | Run package, evaluation, and script tests                                        |
| `pnpm test:integration`, then `pnpm site:check`    | Build the website, exercise the synthetic runtime, and check the generated pages |
| `pnpm docs:check`                                  | Check documentation links and code fences                                        |
| `pnpm build`                                       | Build the static site and both browser extensions                                |

## Maintainer guides

- [Architecture and feed rules](docs/software-architecture.md) explains where to change extraction, classification, settings, or visibility.
- [UI and accessibility](docs/design-guidelines.md) covers the website, extension surfaces, and hidden-post controls.
- [Security and privacy](docs/security-and-privacy.md) describes consent, credential custody, and what may leave the browser.
- [Testing and evaluation](docs/testing-and-evaluation.md) covers packaged-browser checks, evaluation inputs, and acceptance criteria. The [verification record](docs/completion-audit.md) records what has been tested.
- [Release and recovery](docs/release/README.md) covers packaging, reviewer checks, and rollback. The [go-live checklist](docs/release/go-live-checklist.md) and [release ledger](docs/release/gates.json) track outstanding work and decisions.
