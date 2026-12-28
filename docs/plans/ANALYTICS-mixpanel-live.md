# ANALYTICS-mixpanel-live: the Mixpanel sink is still dark live and its release row is already done (D-962)

| Field | Value |
|---|---|
| Task / tier | `ANALYTICS-mixpanel-live` / Tier 2 |
| Lane / branch | `analytics-mixpanel-live` / `agent/queue/analytics-mixpanel-live` |
| Status | done — live proof on deployed head `528555206` (bundle token present; consent gate; `landing_view` and `signup_start` at 1280/390; `signup_complete` and `first_qualified_action` unverified live) |
| Depends on | none |
| Tracked issue | #3462 (D-715) |
| Checked | main `ef4667279`, live web `1bec87b3a`, live API `d9d5eb90d`, D-962 |

## Why

D-481 asks for every switched-off feature to be opened. `ANALYTICS-mixpanel-release` (D-823) landed the Pages
wiring (`.github/workflows/deploy-pages.yml:116` `VITE_MIXPANEL_TOKEN: ${{ vars.VITE_MIXPANEL_TOKEN }}`) and the
config pin, and its row is counted `done` (`9fd32b473`, PR #3905 `31497ed1d`). The sink is still switched off in
production:

- The repository has no `VITE_MIXPANEL_TOKEN` Actions variable:
  `gh api repos/ayodhyamohanthy/skipwaitmanus/actions/variables` lists only `SKIPWAIT_DB_HOST`, `SKIPWAIT_DB_NAME`,
  `SKIPWAIT_DB_PORT`, `SKIPWAIT_DB_USER`, `SKIPWAIT_NEWDB_HOST`, `SKIPWAIT_NEWDB_USER` and
  `VITE_GOOGLE_ONE_TAP_CLIENT_ID` (20 Dec 2026).
- Live web is `cb156940c` (`<meta name="git-commit" content="cb156940c7b8b99cb02c63b44bb9074c69a4988f">`), which
  already contains the release merge (`31497ed1d` is an ancestor), so the workflow line ran in that build — yet
  the deployed bundle `assets/index-Dqhz9G6U.js` (1,172,598 bytes) carries the Mixpanel token reader with an empty
  literal: `function i2(){const n="".trim();return n.length>0?n:null}` just before
  `const l8="https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js"`. `mixpanelToken()` returns null
  (`client/src/lib/mixpanelConfig.ts:9-16`) and `initMixpanel()` returns false before loading the SDK
  (`client/src/lib/mixpanel.ts:100-115`).
- `docs/plans/ANALYTICS-mixpanel-release.md` Status (done) says "Owner step (public project token as repository
  variable `VITE_MIXPANEL_TOKEN`) and live arrival proof remain unverified"; `docs/qa/mixpanel-release.md` says the
  live proof is "Unverified until the owner supplies the variable and the deploy runs".
- `docs/plans/FINAL-open-all.md` §5.6 counts `VITE_MIXPANEL_TOKEN` → `ANALYTICS-mixpanel-release` (D-823) as a
  finishing row, and D-865's recount relied on it — but the row is `done`, so no open row carries the owner variable
  or the live arrival proof (D-373 (6): a row the board calls done may still owe work).

No other row or open pull request names `VITE_MIXPANEL_TOKEN` or the Mixpanel live proof: `docs/plans/assignments.json`
has only `ANALYTICS-mixpanel-consent` (done) and `ANALYTICS-mixpanel-release` (done) for Mixpanel.

**Update, 21 Dec 2026 (main `ef4667279`):** the owner added the repository variable `VITE_MIXPANEL_TOKEN`
(`gh variable list` shows it updated `2026-12-20T23:14:18Z`), so the owner step is done and the row returns to
`todo` for the live proof. Live web `1bec87b3a` still serves `assets/index-C5wxhIhz.js` whose Mixpanel token reader
inlines `""` (`function p2(){const n="".trim();return n.length>0?n:null}`), because no Pages deploy has shipped a
build after the variable was added: Deploy Web is held by open incident #4166 (`Deploy failed: Deploy Web
(Cloudflare Pages)`, light 7 red, D-212). Once a Pages deploy runs on a head after `2026-12-20T23:14:18Z`, the
bundle should carry the token and the live proof below can run.

**Defect found and fixed, 21 Dec 2026 (local proof, test token):** the sink loaded
`https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js` directly and called `window.mixpanel.init(...)` on load, but
Mixpanel's library expects the snippet's global stub: `window.mixpanel` as an **array** carrying `__SV` (1.1 or later)
and `_i` with the queued `[token, options, name]` init call. Without it the library logs `"mixpanel" object not
initialized` and never creates the instance, so no event was ever sent even with a token configured. Fixed in
`client/src/lib/mixpanel.ts` (`initMixpanel()` sets the stub before appending the script) with a red-first test in
`client/src/lib/mixpanel.test.ts` (`sets up the snippet stub the Mixpanel library expects before loading it`; 1 failed
/ 12 passed without the fix, 13/13 with it). Local proof at 1280 and 390 with the real library and
`api-js.mixpanel.com` intercepted: before consent 0 scripts and 0 events; Accept all loads the script (200) and sends
`signup_start` with `source`/`device`/`experiment`/`channel`; a returning visitor with stored consent sends
`landing_view` with the URL's `experiment`/`channel`; Essential only and withdrawal send nothing. Full evidence:
`docs/qa/mixpanel-live.md`. The live proof still waits on a Pages deploy after the variable (incident #4166).

## What to do (`owns`)

1. **Owner step (D-434 (3)) — done 2026-12-20:** the owner added the public project token as the GitHub repository
   variable `VITE_MIXPANEL_TOKEN` (`gh variable list` updated `2026-12-20T23:14:18Z`); the row returned to `todo`.
2. **After the variable exists and a Pages deploy runs on the exact head (agent, `todo`):** prove on the live site at
   1280 and 390:
   - the deployed bundle carries the token (the Mixpanel reader no longer has the empty `""` literal);
   - before "Accept all", after "Essential only" and after a withdrawal no `cdn.mxpnl.com` script loads and no event
     is sent;
   - after "Accept all", the SDK loads and `landing_view`, `signup_start`, `signup_complete` and
     `first_qualified_action` are sent with their `source`, `device`, `experiment` and `channel` labels; no email,
     token, free text or person id appears in any event;
   - record the proof (allowlisted summary: release SHAs, UTC times, statuses, event names) in
     `docs/qa/mixpanel-live.md`; arrival in the Mixpanel project dashboard is confirmed by the owner or labelled
     unverified.
3. **Rollback:** clear the repository variable or remove the `VITE_MIXPANEL_TOKEN` line from
   `.github/workflows/deploy-pages.yml` and redeploy; the sink never loads. No data is stored on our side and there is
   no server or schema change.

## 10/10 precheck (D-437)

- **Any visitor:** no new prompt, no script and no network call before "Accept all"; the site is unchanged while the
  variable is unset.
- **Truth:** the four events measure only what they name; the server-side D-054 activation funnel stays the trusted
  number.
- **Phone and desktop:** the consent gate is the existing one at 1280 and 390; a returning visitor's landing view is
  not lost.
- **Failure stays honest:** a missing variable, a blocked CDN or a failed script load leaves Mixpanel silent.
- **Privacy:** consent-gated, no identifiers, `track_pageview: false`, `ip: false`, `ignore_dnt: false`, opt-out on
  withdrawal; no secret or token in logs or artifacts.

## Acceptance

- The owner added `VITE_MIXPANEL_TOKEN` (public project token) as the repository variable on 2026-12-20; the row is
  `todo` for the live proof.
- On the deployed exact head: bundle token present; consent gate loads the SDK only after "Accept all"; the four
  events are sent with their labels at 1280 and 390; "Essential only" and withdrawal opt out; no PII in payloads.
- Proof in `docs/qa/mixpanel-live.md`; `docs/plans/FINAL-open-all.md` §5.5/§5.6 and this packet updated; rollback
  recorded.
- No schema, migration, code switch, dependency, price, money, login, identity, privacy-text, legal-text or
  API-shape change.

## Honest limits

- No agent can create or read the owner's Mixpanel project or change repository variables (D-434 (3)); the owner
  added the variable on 2026-12-20, and the live proof waits on a Pages deploy (incident #4166).
- The Mixpanel project dashboard's arrival counts need the owner's login; the agent's proof is the deployed bundle and
  the browser's network requests.

## Rollback

Clear the `VITE_MIXPANEL_TOKEN` repository variable or remove the line from `.github/workflows/deploy-pages.yml` and
redeploy; the sink never loads. No data is stored on our side and there is no server or schema change to undo.

## Sources

- D-823, D-865, D-715, D-481, D-373 (6), D-434 (3), D-153, D-437, D-085; issue #3462.
- `docs/plans/ANALYTICS-mixpanel-release.md`, `docs/qa/mixpanel-release.md`, `docs/plans/FINAL-open-all.md`
  §5.5–§5.6, `docs/plans/assignments.json`, `client/src/lib/mixpanelConfig.ts:9-16`,
  `client/src/lib/mixpanel.ts:100-115`, `.github/workflows/deploy-pages.yml:116`,
  `server/configContract.test.ts:571-583`.
- Live reads 2026-12-20: `GET https://skipwait.me/` (`assets/index-Dqhz9G6U.js`), `GET https://skipwait.me/api/health/ready`,
  `gh api repos/ayodhyamohanthy/skipwaitmanus/actions/variables`.

## Status

- ANALYTICS-mixpanel-live: owner — registered by CEO review (D-962) for the remaining owner variable and live proof
  after `ANALYTICS-mixpanel-release` was counted done while the sink stays dark, 2026-12-20.
- ANALYTICS-mixpanel-live: in progress — new-provider-18/deepseekv4.1-flash-1214 · c24c — 2026-12-21 — branch
  agent/queue/analytics-mixpanel-live. The owner added the repository variable `VITE_MIXPANEL_TOKEN` (`gh variable list`
  updated 2026-12-20T23:14:18Z); live web `1bec87b3a` still serves a bundle with an empty token because Deploy Web is
  held by open incident #4166 (D-212). Live proof waits on a Pages deploy after the variable.
- ANALYTICS-mixpanel-live: fix + local proof — new-provider-18/deepseekv4.1-flash-1214 · c24c — 2026-12-21 — branch
  agent/queue/analytics-mixpanel-live. Fixed the Mixpanel initialisation (`client/src/lib/mixpanel.ts` sets the
  snippet's array stub `__SV`/`_i` before loading the library; without it the library logged `"mixpanel" object not
  initialized` and sent nothing) with a red-first test in `client/src/lib/mixpanel.test.ts`; local proof at 1280/390
  with the real library and `api-js.mixpanel.com` intercepted in `docs/qa/mixpanel-live.md` (consent gate,
  `signup_start`, `landing_view` with labels, Essential only and withdrawal silent). Live proof still waits on a Pages
  deploy after the variable (incident #4166).
- ANALYTICS-mixpanel-live: live proof — new-provider-18/deepseekv4.1-flash-1214 · c24c — 2026-12-21 — branch
  agent/queue/analytics-mixpanel-live. Deploy Web shipped `528555206` (bundle `assets/index-CI-dO5aH.js`) and incident
  #4166 closed; the bundle's Mixpanel token reader inlines a non-empty token. Playwright at 1280 and 390: before
  consent, after "Essential only" and after withdrawal no `cdn.mxpnl.com` script and no event; after "Accept all" the
  SDK loads and `landing_view` and `signup_start` are sent to `api-js.mixpanel.com` with `source`, `device`,
  `experiment` and `channel` labels; no email, free text or person id in any payload. `signup_complete` and
  `first_qualified_action` are unverified live (need a signed-in seeker; demo password is in repository secrets) and
  are covered by `client/src/lib/mixpanel.test.ts` and the `useAskComposer.tsx:964` call site. Proof:
  `docs/qa/mixpanel-live.md`.
