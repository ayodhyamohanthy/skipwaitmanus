# ASK-presence-no-referrer proof (D-832)

Session: `new-provider-18/deepseekv4.1-flash-1214 · 4896`
Branch: `agent/queue/ask-presence-no-referrer`
Packet: `docs/plans/ASK-presence-no-referrer.md`

## What was captured

Synthetic 1280 and 390 captures of the ask drawer on the company page, from the production build
(`dist/public`) with every API response intercepted by `capture.mjs`:

- `drawer-google-none-{1280,390}.png` — `/explore/google` with `referrerPresence: "none"`: the drawer
  shows `Only verified Google employees can see it`, then the dot-and-text line
  `Request now · goes to Google employees as they join` and the explainer
  `Send your request now. It goes to verified Google employees as they join SkipWait, and nothing is spent until one can see it.`
- `drawer-tcs-present-{1280,390}.png` — `/explore/tcs` with `referrerPresence: "present"`: the drawer
  shows the `Only verified TCS employees can see it` mark only, with no as-they-join line and no explainer.

The script asserts before each screenshot: the verified mark is present; the as-they-join line and
explainer appear only for `none`; no presence line appears for `present`; zero horizontal overflow
(`document === viewport`); zero unmocked API calls; zero page errors. `manifest.json` records each
scenario, viewport, facts and optional 404 reads.

## Reproduce

```bash
pnpm build
node design/goal-ui/captures/ask-presence-no-referrer/capture.mjs
```

Result: 4 scenarios, 4 screenshots, all assertions passed.

## Focused tests (red first, then green)

- `client/src/pages/exploreDrawer.test.tsx` — `ask drawer presence (D-832)` (3 tests): the company door
  drawer with `referrerPresence: "none"` shows the as-they-join line and the explainer; `present` and
  `undefined` keep the mark only.
- `client/src/pages/ask.test.tsx` — `Ask composer presence (D-832)` (4 tests): `/ask` with a company
  detail `referrerPresence: "none"` shows the line and explainer; `present`, a loading detail and a
  failed detail read keep the mark only.
- Existing `exploreDrawer.test.tsx` (27 tests) and `ask.test.tsx` (26 tests) stay green; related ask and
  company suites (`askDrawer.share`, `companyDirectory.snapshot`, `exploreCompany.lazyDrawer`,
  `companySeo`, `askCta`, `askHostedLink`, `askSignIn`, `explore.bonusLine`) 60 tests pass.

## Unverified

- Canonical live readback after deploy (`/explore/google` and `/explore/tcs` ask drawer at 1280/390, and
  `/ask` with a Google company) — pending landing and deploy.
- Screen-reader/axe audit and real-device journeys; the captures are synthetic fixtures, not production data.
