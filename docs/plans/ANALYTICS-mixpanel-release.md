# ANALYTICS-mixpanel-release: the built Mixpanel sink is never loaded because the Pages build env sets no `VITE_MIXPANEL_TOKEN` (D-823)

| Field | Value |
|---|---|
| Task / tier | `ANALYTICS-mixpanel-release` / Tier 2 |
| Lane / branch | `analytics-mixpanel-release` / `agent/queue/analytics-mixpanel-release` |
| Depends on | none (`ANALYTICS-mixpanel-consent` is done; the owner step is the Mixpanel project token) |
| Tracked issue | #3462 (owner's 19 Dec 2026 "Use" direction, D-715) |
| Checked | main `d0c0e4a95`, D-823 |

## Why

D-481 asks for every unbuilt or switched-off feature to be opened; D-823 is the CEO review
(D-481 focus: a switched-off feature with no finishing row). The consent-gated Mixpanel journey
sink was built and merged by `ANALYTICS-mixpanel-consent` (D-715, `done`, PR #3542, commit
`ab64abbc6`), but it is dead in production because nothing sets its only control,
`VITE_MIXPANEL_TOKEN`.

- `client/src/lib/mixpanelConfig.ts:9-16` — `mixpanelToken()` reads `import.meta.env.VITE_MIXPANEL_TOKEN`
  and returns `null` when it is unset, blank or whitespace; `isMixpanelConfigured()` (`:19-21`) is
  false without one.
- `client/src/lib/mixpanel.ts:100-115` — `initMixpanel()` returns `false` when `!token`, before it can
  append `https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js` (`:123-128`). `MIXPANEL_SCRIPT_SRC`
  is at `:32`.
- `client/src/components/CookieConsent.tsx:50-54,186` — `applyAnalyticsConsent` calls `initMixpanel()`
  only on "Accept all" and `optOutMixpanel()` otherwise; without Clarity or Mixpanel configured the
  notice is essential-only.
- `client/src/lib/journeyEvents.ts:13-18` — the four events: `landing_view`, `signup_start`,
  `signup_complete`, `first_qualified_action`.
- `.env.example:275-277` — `VITE_MIXPANEL_TOKEN=` is declared blank with the public-project-token note;
  the Mixpanel secret is never in the repo.
- `.github/workflows/deploy-pages.yml:88-112` — the `Build web app` env sets every other live `VITE_*`
  switch (`VITE_COMPANY_TYPEAHEAD`, `VITE_BYOR_LINK`, `VITE_SHARE_IMPACT_CARD`, `VITE_COMPANY_CLAIM`,
  `VITE_BONUS_PAGES`, `VITE_ONE_TAP_PAY_SIGNIN`, `VITE_SHARE_WIN_CARD`,
  `VITE_COMPANY_RESPONSE_SIGNAL`, `VITE_GROUP_PLAN`) and has no `VITE_MIXPANEL_TOKEN` line.

Live on 20 Dec 2026 (`https://skipwait.me/`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/` | bundle `assets/index-CR8QIiom.js` (1,170,119 bytes) |
| Deployed bundle | contains the sink code (`cdn.mxpnl.com`, `api-js.mixpanel.com`, the `VITE_MIXPANEL_TOKEN` reader) with an empty embedded env (`const tfe={};var nfe={};`), so no project token is built in and `mixpanelToken()` returns `null` |

No row or open pull request carries it:

- `docs/plans/assignments.json` has one Mixpanel row, `ANALYTICS-mixpanel-consent` (`status: done`);
  its `owns` stop at `.env.example` and `server/configContract.test.ts` and never include
  `.github/workflows/deploy-pages.yml` or `wrangler.jsonc`.
- `D-715` recorded arrival proof as an owner step: "with the project token set as
  `VITE_MIXPANEL_TOKEN` (a build env value; never in the repo), a controlled desktop and 390 run
  shows each of the four events arriving in the Mixpanel project" — and no queue row owns that step.
- `docs/plans/FINAL-open-all.md` §5 does not name it. The D-619, D-724 and D-766 recounts scanned
  `*_ENABLED = false` constants, Worker/`.env.example` string switches and `"true"` `VITE_*` flags;
  this switch is a `VITE_*` value that is off when blank (`D-766`'s scan covered only flags whose on
  value is `"true"`), so it stayed uncovered.

## What to build (`owns`)

- **`.github/workflows/deploy-pages.yml`**: in the `Build web app` env, beside the other `VITE_*`
  switches, add the line and comment:
  ```yaml
  # ANALYTICS-mixpanel-release (D-715/D-481/D-823); the public project token comes from the owner's
  # repository variable; an unset variable expands empty and the sink never loads. Rollback: remove
  # the line or clear the variable.
  VITE_MIXPANEL_TOKEN: ${{ vars.VITE_MIXPANEL_TOKEN }}
  ```
  Do not add a token literal, a secret, or a Worker/container pass-through (`server/configContract.test.ts`
  already pins that the key never reaches the Worker).
- **`server/configContract.test.ts`**: add a focused test beside the existing Mixpanel contract test
  (`mixpanel consent-gated journey sink config contract (D-715)`): `.env.example` still has
  `VITE_MIXPANEL_TOKEN=` blank; the Pages `Build web app` env carries
  `VITE_MIXPANEL_TOKEN: ${{ vars.VITE_MIXPANEL_TOKEN }}`; `wrangler.jsonc`/`wrangler.toml` and
  `workerPassthroughKeys()` never carry it; no Mixpanel secret key is declared.
- **`docs/qa/mixpanel-release.md`**: record the release evidence.
  - Agent-verifiable on the exact head (no Mixpanel login needed): the config pinch passes, a build
    with an empty variable yields a bundle whose `mixpanelToken()` is null (no script, no calls),
    and a local build with a test token contains the token and loads the SDK only after "Accept all".
  - Owner step (D-434 (3)): create or confirm the Mixpanel project, copy its **public project token**
    from project settings, and add it as the GitHub repository variable `VITE_MIXPANEL_TOKEN`
    (Settings → Secrets and variables → Actions → Variables). The Mixpanel secret, service account
    and API key never enter the repo, `.env.example`, a workflow file or the Worker.
  - Live proof once the variable is set and the Pages deploy runs on the exact head: the deployed
    bundle carries the token; a consenting desktop and 390 visit loads `cdn.mxpnl.com` only after
    "Accept all" and each of `landing_view`, `signup_start` (seeker sign-up screen opens),
    `signup_complete` (after sign-in) and `first_qualified_action` (a send that reached employees)
    arrives in the Mixpanel project with its `source`, `device`, `experiment` and `channel` labels;
    before "Accept all", after "Essential only" and after a withdrawal no script loads and no event
    is sent; no email, token, free text or person id appears in any event. Anything that needs the
    owner's Mixpanel login is labelled unverified until the owner supplies that evidence.
- **`docs/plans/ANALYTICS-mixpanel-release.md`**, **`docs/plans/FINAL-open-all.md`** (§5.5) and
  **`docs/plans/assignments.json`**: this packet, its recount and the row state.

No schema, migration, code switch, dependency, price, money-rule, login, identity, privacy-text,
legal-text or API-shape change.

## 10/10 precheck (D-437)

- **Any visitor:** no new prompt, no script and no network call before "Accept all"; the cookie
  notice and the page are unchanged while the variable is unset.
- **Truth:** the four events measure only what they name; the server-side `D-054-activation-funnel`
  stays the trusted number and the request waiting for coverage is not a qualified action.
- **Phone and desktop:** the consent gate is the existing one at 1280 and 390; a returning visitor's
  landing view is held while the snippet loads and is not lost.
- **Failure stays honest:** a missing variable, a blocked CDN or a failed script load leaves Mixpanel
  silent with no retry loop or console promise; acceptance/opt-out still works.
- **Privacy:** consent-gated, no identifiers, `track_pageview: false`, `ip: false`, `ignore_dnt: false`,
  opt-out on withdrawal, CSP hosts only; no secret or token in logs or artifacts.
- **Trust and return:** nothing the visitor sees changes; the owner gets the journey numbers the
  experiments table needs, from real visits only.

## Acceptance

- Red-first config-contract pin fails before the workflow line and passes after; existing Mixpanel
  `client/src/lib/mixpanel.test.ts` and `shared/journeyDimensions.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI on the exact head pass.
- `.env.example` stays blank; no token, secret or credential enters the repo, workflow file, Worker,
  container or `.env.example`.
- After the owner adds `VITE_MIXPANEL_TOKEN` as a repository variable and the Pages deploy runs on
  the exact head: live bundle carries the token, script loads only after "Accept all", the four
  events arrive in the Mixpanel project, and "Essential only"/withdrawal opt out. Until then the live
  proof is labelled unverified in the packet status.

## Honest limits

- The release row can land the workflow line and the config pin, but the sink stays dark until the
  owner's Mixpanel project token exists as a repository variable; no agent can create the owner's
  Mixpanel project or read the owner's dashboard (D-434 (3)).
- `signup_complete` counts a completed seeker sign-in, not a first-ever account; the server-side
  funnel remains the source for true new-account counts.
- The token is a public project token; the Mixpanel secret and service account stay outside the repo.

## Rollback

Remove the `VITE_MIXPANEL_TOKEN` line from `.github/workflows/deploy-pages.yml` or clear the
`VITE_MIXPANEL_TOKEN` repository variable and redeploy; the sink never loads. No data is stored on
our side and there is no server or schema change to undo.

## Sources

- D-715, D-481, D-054, D-204 (3), D-466 (4), D-434 (3), D-437, D-085; issue #3462.
- `client/src/lib/mixpanelConfig.ts`, `client/src/lib/mixpanel.ts`, `client/src/lib/journeyEvents.ts`,
  `client/src/components/CookieConsent.tsx`, `.env.example:275-277`,
  `.github/workflows/deploy-pages.yml:88-112`, `server/configContract.test.ts:570-583`.
- `docs/plans/ANALYTICS-mixpanel-consent.md` (build row, done: PR #3542, `43dbac07b`, `ab64abbc6`).
- Live reads 2026-12-20: `GET https://skipwait.me/` and `assets/index-CR8QIiom.js`.

## Status

- ANALYTICS-mixpanel-release: done — 9fd32b473 — new-provider-18/deepseekv4.1-flash-1214 · a081 — 2026-12-20 — branch agent/queue/analytics-mixpanel-release. `.github/workflows/deploy-pages.yml` `Build web app` env sets `VITE_MIXPANEL_TOKEN: ${{ vars.VITE_MIXPANEL_TOKEN }}` (unset expands empty; rollback removes the line or clears the variable); `server/configContract.test.ts` pins the single vars line, `.env.example` blank, no Mixpanel secret and no Worker/container pass-through (42/42); `client/src/lib/mixpanel.test.ts` 9/9 and `shared/journeyDimensions.test.ts` 5/5; proof in `docs/qa/mixpanel-release.md`; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full vitest 26,693 passed / 70 skipped with 7 unrelated flakes (3 pre-existing macOS script tests failing on main too, 4 parallel-load server tests passing alone). Owner step (public project token as repository variable `VITE_MIXPANEL_TOKEN`) and live arrival proof remain unverified.
- ANALYTICS-mixpanel-release: takeover — new-provider-18/deepseekv4.1-flash-1214 · a081 — 2026-12-20 — branch agent/queue/analytics-mixpanel-release. Took over the built branch (8b97c99e3), merged origin/main (resolved the `VITE_GROUP_PLAN` conflict keeping D-826's `"false"` and the `VITE_MIXPANEL_TOKEN` line), re-ran the gate; landing now that the live release hold cleared.
- ANALYTICS-mixpanel-release: built — new-provider-19/deepseekv4.1-flash-1214 · 2680 — 2026-12-20 — branch agent/queue/analytics-mixpanel-release — `.github/workflows/deploy-pages.yml` `Build web app` env now sets `VITE_MIXPANEL_TOKEN: ${{ vars.VITE_MIXPANEL_TOKEN }}` (unset expands empty; rollback removes the line or clears the variable); `server/configContract.test.ts` pins the single vars line, `.env.example` blank, no Mixpanel secret and no Worker/container pass-through (red before the workflow line, 42/42 after); `client/src/lib/mixpanel.test.ts` 9/9 and `shared/journeyDimensions.test.ts` 5/5; empty-token build embeds `const cee={};var uee={};` so `mixpanelToken()` is null, test-token build inlines the token; proof in `docs/qa/mixpanel-release.md`; landing held by the live release's open incident light (D-212); owner step (public project token as repository variable `VITE_MIXPANEL_TOKEN`) and live arrival proof remain unverified.
- ANALYTICS-mixpanel-release: in progress — new-provider-19/deepseekv4.1-flash-1214 · 2680 — 2026-12-20 — branch agent/queue/analytics-mixpanel-release
- ANALYTICS-mixpanel-release: todo — registered by CEO review (D-823) for the built but unconfigured Mixpanel sink, 2026-12-20.
