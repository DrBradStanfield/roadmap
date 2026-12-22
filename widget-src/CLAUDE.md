# widget-src/CLAUDE.md

Rules for the web widget. **Budget: ≤100 lines, one-in-one-out.** The root [CLAUDE.md](../CLAUDE.md) applies in full;
this file adds only what is specific to the web.

## Both clients, one engine

- Every UI change lands on the web and the iPhone app in the same task. Name the web twin (`widget-src/src/components/...`)
  and the iOS twin (`ios/HealthRoadmap/...`). Ship both, or say which side waits and why.
- Rules, words and maths live once, in health-core. A component draws what the engine gives it and adds no rule.

## Two builds, one source

- Shopify storefront (`build:shopify-prod`, both stores) and GitHub Pages (`build:pages`, bring your own key).
  `VITE_SHOPIFY_SURFACE` gates what needs Brad's server. Flags: [docs/deploy-runbook.md](../docs/deploy-runbook.md).
- The Pages build may call Brad's server for two things only, Google sign-in and reminders (README.md).

## Check the screen

- Look at the change in Chrome and in real WebKit (`tools/webkit-verify.mjs`). Chrome's mobile emulation is still Blink,
  so it misses iPhone Safari bugs.
- The store theme's CSS exists only on the live site: a layout that is right locally can still break there.
- jsdom has no layout. A test that depends on size, scroll or focus rings needs a browser check too.

## Silent traps

- The theme hides empty divs (`div:empty{display:none}`): hold a cell's space with a non-breaking space.
- The server already retries a failed lab read. Never add a client retry.

More: search [docs/gotchas.md](../docs/gotchas.md) for "theme", "Safari", "WebKit" and "widget".
