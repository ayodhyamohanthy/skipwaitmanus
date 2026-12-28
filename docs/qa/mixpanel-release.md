# Mixpanel release proof (D-823, D-715, D-481)

Released by `ANALYTICS-mixpanel-release`: the Pages `Build web app` env in
`.github/workflows/deploy-pages.yml` now reads the public project token from the repository
variable `VITE_MIXPANEL_TOKEN` (`VITE_MIXPANEL_TOKEN: ${{ vars.VITE_MIXPANEL_TOKEN }}`). An unset
variable expands empty, `mixpanelToken()` returns null and the consent-gated sink never loads.
`.env.example` keeps `VITE_MIXPANEL_TOKEN=` blank; no token literal, secret or Worker/container
pass-through is added. Rollback: remove the line or clear the repository variable and redeploy.

## Agent-verifiable proof (exact head)

- **Config pin:** `server/configContract.test.ts` — `mixpanel consent-gated journey sink config
  contract (D-715)` (42/42) pins `.env.example` blank, no `MIXPANEL_(SECRET|SERVICE_ACCOUNT|API_KEY)`
  key, the single Pages build-env line `VITE_MIXPANEL_TOKEN: ${{ vars.VITE_MIXPANEL_TOKEN }}`, and
  that `wrangler.jsonc`, `wrangler.toml` and `workerPassthroughKeys()` never carry the key. The new
  test failed before the workflow line (0 matching lines) and passes after.
- **Consent gate:** `client/src/lib/mixpanel.test.ts` (9/9) — no token means no script and no
  calls; the snippet is appended once and only when `initMixpanel()` is called; `track_pageview:
  false`, `ip: false`, `ignore_dnt: false`; pre-consent events are dropped; "Essential only" and
  withdrawal opt out and drop held events; a crawler's event is dropped. `CookieConsent.tsx:53`
  calls `initMixpanel()` only when the choice is `"all"`; `client/src/components/shellParts.goal.test.tsx`
  pins the "Accept all" / "Essential only" choices and `applyAnalyticsConsent`.
- **Empty-variable build:** `env -u VITE_MIXPANEL_TOKEN pnpm build` produced
  `dist/public/assets/index-ldiQRmFQ.js` with the sink code and an empty embedded env
  (`const cee={};var uee={};`), so `mixpanelToken()` returns null and `initMixpanel()` returns
  false before appending `https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js`.
- **Test-token build:** `VITE_MIXPANEL_TOKEN=test-public-token-not-a-real-project pnpm build`
  produced `dist/public/assets/index-BurgBQFI.js` with the token inlined
  (`const r="test-public-token-not-a-real-project".trim()`), so a configured build carries the
  token and the SDK still loads only from `initMixpanel()` after "Accept all".
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; required CI on the exact head
  passes.

## Owner step (D-434 (3))

Create or confirm the Mixpanel project, copy its **public project token** from project settings,
and add it as the GitHub repository variable `VITE_MIXPANEL_TOKEN` (Settings → Secrets and
variables → Actions → Variables). The Mixpanel secret, service account and API key never enter the
repo, `.env.example`, a workflow file or the Worker. No agent can create the owner's Mixpanel
project or read the owner's dashboard.

## Live proof once the variable is set and the Pages deploy runs on the exact head

Unverified until the owner supplies the variable and the deploy runs:

- The deployed bundle carries the token (not the empty `{}` env object).
- A consenting desktop (1280) and phone (390) visit loads `cdn.mxpnl.com` only after "Accept all",
  and each of `landing_view`, `signup_start` (seeker sign-up screen opens), `signup_complete`
  (after sign-in) and `first_qualified_action` (a send that reached employees) arrives in the
  Mixpanel project with its `source`, `device`, `experiment` and `channel` labels.
- Before "Accept all", after "Essential only" and after a withdrawal no script loads and no event
  is sent.
- No email, token, free text or person id appears in any event.

Anything that needs the owner's Mixpanel login is labelled unverified until the owner supplies
that evidence.

## Honest limits

- The release row lands the workflow line and the config pin, but the sink stays dark until the
  owner's Mixpanel project token exists as a repository variable.
- `signup_complete` counts a completed seeker sign-in, not a first-ever account; the server-side
  `D-054-activation-funnel` stays the trusted number.
- The token is a public project token; the Mixpanel secret and service account stay outside the
  repo.
