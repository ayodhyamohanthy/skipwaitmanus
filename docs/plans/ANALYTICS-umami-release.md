# ANALYTICS-umami-release: the optional Umami analytics loader is built and off with no finishing row (D-481, D-4702)

**Registration only · 28 Dec 2026 · `owner` (release) + `todo` (consent build) · Tier 2 · ROADMAP.** [Decision](../decisions/D-4702.md) · rows `ANALYTICS-umami-consent` (4720) and `ANALYTICS-umami-release` (4730) · release depends on consent. Implementation needs a separate assignment.

**Human:** A visitor's browser never loads the optional Umami analytics script today because the build carries no endpoint or website id. The loader is built and off with no row, and unlike Mixpanel and Clarity it is not consent-gated: if the two values were set today it would load on every page before "Accept all" and the cookie banner would still say "Essential cookies only". The owner decides whether to provision Umami (and approve the Privacy wording naming it) or remove the dead loader.

## Evidence (28 Dec 2026, origin/main `70f17fbd0`; code read, live HTML read, open pull requests checked)

- **The loader is built and off.** `client/index.html:282-301` is the inline Umami loader: `:289-290` read `%VITE_ANALYTICS_ENDPOINT%` and `%VITE_ANALYTICS_WEBSITE_ID%`, `:291` returns early when either is empty or still a placeholder, `:292` skips `/reset-password`, `:295` builds `endpoint + "/umami"`, `:296` sets `data-website-id` and `:297` sets `data-exclude-search="true"`. `vite.config.ts:162-164` `stripUnsetAnalyticsPlaceholders` replaces both placeholders with empty strings at build time, and `.env.example:282-285` declares both keys blank under "Analytics (optional)". `.github/workflows/deploy-pages.yml` sets every other live `VITE_*` switch and has no `VITE_ANALYTICS_ENDPOINT` or `VITE_ANALYTICS_WEBSITE_ID` line (its only `ANALYTICS` lines are the Clarity and Mixpanel comments at `:155` and `:194`).
- **Live on 28 Dec 2026 (`https://skipwait.me/`, web `1b0c31f15`).** The served HTML carries the loader with `var endpoint = ""; var websiteId = "";` (the built script at line 317 of the page), so `:291` returns before any script is appended; no Umami request is made. The page still contains the literal `umami` path in the inline script, so a grep for the loader alone does not show whether it is on.
- **No consent gate, and the banner does not know Umami.** `client/index.html:287-300` loads the script on every page except `/reset-password` with no consent check. `client/src/lib/cookieConsent.ts:9` stores the visitor's choice in `localStorage["skipwait:cookie-consent"]` as `"all"` or `"essential"`; `applyAnalyticsConsent` (`:41-55`) initialises Mixpanel and Clarity only on `"all"` and opts them out otherwise, but never touches Umami. `client/src/components/CookieConsent.tsx:182-184` computes `essentialOnly = !isClarityConfigured() && !isMixpanelConfigured()`, so with Umami configured and neither Clarity nor Mixpanel configured the banner would still say "Essential cookies only" and offer no "Accept all" choice while Umami loaded anyway. The Privacy Policy names Microsoft Clarity only (`client/src/pages/TrustPrivacy.tsx:58,69`); it does not name Umami.
- **No finishing row exists.** A grep of `docs/plans/rows/`, `docs/plans/` and `docs/decisions/` on main `70f17fbd0` finds Umami only in D-054 (superseded tool choice), D-204 (3) ("Web analytics: Umami (wired, optional)"), `docs/plans/ANALYTICS-dead-placeholder.md` (done; it removes the dead placeholders and says "keeps the optional loader working when the owner later sets the env"), `docs/plans/D-099-bonus-pages.md`, `docs/plans/seeker-passwords.md` (S-10), `docs/plans/SEARCH-legacy-url-redirects.md` and `docs/plans/FND-7-triage-result.md`; no row, packet or decision names the switch or a release row, and no open pull request (checked 28 Dec 2026) adds one or touches the Umami loader.
- **The recount blind spot.** §5.11–§5.23 recounted the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts` and every `VITE_*` flag the client reads through `import.meta.env`. The Umami values are `%VITE_ANALYTICS_*%` placeholders in `client/index.html` replaced by a Vite `transformIndexHtml` step, not `import.meta.env` reads, so the recount never saw them. The same blind spot was not covered by D-823 (Mixpanel token) or D-881 (Clarity project id), which are both `import.meta.env` reads.
- **Not covered by other rows or decisions.** D-204 (3) calls Umami "wired, optional" and D-054 was superseded; neither records a deliberate-off decision or a finishing row. `ANALYTICS-dead-placeholder` (D-603, done) explicitly left the loader optional and did not register a release row. No open PR names Umami or `VITE_ANALYTICS_*`.

## What to build

### `ANALYTICS-umami-consent` (Tier 2, `todo`)

**Owns:** `client/index.html`, `client/src/components/CookieConsent.tsx`, `client/src/lib/analyticsLoader.test.ts`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/configContract.test.ts`, this packet and `docs/plans/rows/4720-ANALYTICS-umami-consent.json`.

1. **Consent gate.** The Umami script loads only when the visitor's stored choice is `"all"` (`localStorage["skipwait:cookie-consent"]`, `client/src/lib/cookieConsent.ts:9`), never before a choice and never after `"essential"`; withdrawal stops future loads. Keep `/reset-password` and query strings excluded (`data-exclude-search="true"`). The builder may move the loader into `applyAnalyticsConsent` or add a consent check and a consent-change listener; the acceptance is the behaviour, not the mechanism. If the loader stays inline, it must read the same storage key and must not load on a page view before the choice is `"all"`.
2. **Pages build env.** Add `VITE_ANALYTICS_ENDPOINT: ${{ vars.VITE_ANALYTICS_ENDPOINT }}` and `VITE_ANALYTICS_WEBSITE_ID: ${{ vars.VITE_ANALYTICS_WEBSITE_ID }}` to the `Build web app` env in `.github/workflows/deploy-pages.yml` (the repository variables stay unset until the release row). `.env.example` keeps both keys blank. Add a config-contract pin in `server/configContract.test.ts` that the Pages build reads both repository variables and `.env.example` keeps both blank.
3. **Red-first tests.** In `client/src/lib/analyticsLoader.test.ts`, add cases: values set and no stored choice → no script; `"essential"` → no script; `"all"` → script with `data-exclude-search="true"`; `/reset-password` → no script; unset values → no script. Keep the existing tests green.
4. **Still off.** The repository variables are unset, so the build gets empty strings and the loader returns early; the live HTML still carries `var endpoint = ""; var websiteId = "";`. No Privacy text change in this row (owner-reserved, D-434 (3)).

### `ANALYTICS-umami-release` (Tier 2, `owner`)

**Owns:** `client/src/pages/TrustPrivacy.tsx`, `docs/qa/umami-live.md`, this packet and `docs/plans/rows/4730-ANALYTICS-umami-release.json`; only if the owner declines, also `client/index.html`, `vite.config.ts`, `client/src/lib/analyticsLoader.test.ts`, `.env.example`, `.github/workflows/deploy-pages.yml` and `server/configContract.test.ts`.

1. **Owner step (release condition).** The owner decides whether to provision Umami (endpoint + website id) or remove the dead loader. If provision: the owner approves the Privacy wording naming Umami (D-434 (3) legal text) and sets the repository variables `VITE_ANALYTICS_ENDPOINT` and `VITE_ANALYTICS_WEBSITE_ID`; the row then returns to `todo` for the Privacy update, the live proof and the readback. If decline: remove the dead loader from `client/index.html`, the two `.env.example` keys, the placeholder transform and its test, and the Pages env lines, and record the decision.
2. **Privacy wording (provision path).** Update `client/src/pages/TrustPrivacy.tsx` §05 and §07 with the owner-approved wording naming Umami beside Clarity, and keep the cookie-choice sentence accurate.
3. **Live proof (provision path, D-481, D-547).** At 1280 and 390 on the canonical origin: before any choice no Umami script is requested; after "Essential only" no script; after "Accept all" the script loads with `data-exclude-search="true"`; `/reset-password` never loads it; the cookie banner offers the two-choice form because Umami is configured. Record the readback in `docs/qa/umami-live.md`.
4. **Rollback.** Clear the two repository variables or remove the Pages env lines and redeploy; the loader returns early. If the owner declines, the removal is the rollback.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes until the owner approves the Privacy wording; the loader stays off until both values are set and the visitor chooses "Accept all".
- **Any visitor:** no script before "Accept all"; "Essential only" and withdrawal load nothing; `/reset-password` never loads it; query strings are excluded.
- **Privacy:** the consent gate is the D-087/D-490 A5 rule; the Privacy Policy names Umami only after the owner approves the wording.
- **Empty, error, offline:** unset values → the loader returns early; storage blocked → no consent → no script; a script failure is best-effort and never blocks the page.
- **Owner boundary:** provisioning, the repository variables and the legal text stay with the owner (D-434 (3)).

## Acceptance

- **Consent row:** red-first tests fail before and pass after; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `client/src/lib/analyticsLoader.test.ts` and `server/configContract.test.ts`, `pnpm build` and required CI on the exact head pass (D-082); the live build still has `var endpoint = ""; var websiteId = "";` and no script loads.
- **Release row:** the owner's decision is recorded in the Status line; if provision, the Privacy wording is approved and the live proof at 1280 and 390 is recorded; if decline, the dead loader and keys are removed and the live HTML carries no Umami loader; required CI on the exact head passes.
- No change to another switch, schema, migration, dependency, price, money, login rule, identity, ranking order or (before the owner's approval) legal text.

## Sources

- Code on main `70f17fbd0`: `client/index.html:282-301`; `vite.config.ts:156-164`; `.env.example:282-285`; `.github/workflows/deploy-pages.yml:155,194` (no `VITE_ANALYTICS_*` lines); `client/src/lib/cookieConsent.ts:9,18-24,41-55`; `client/src/components/CookieConsent.tsx:182-184`; `client/src/lib/analyticsLoader.test.ts:1-80`; `client/src/pages/TrustPrivacy.tsx:58,69`.
- Live `https://skipwait.me/` HTML (28 Dec 2026, web `1b0c31f15`): the inline loader with `var endpoint = ""; var websiteId = "";`.
- D-481, D-865, D-1505, D-823, D-881, D-204 (3), D-054, D-087, D-490 A5, D-434 (3), D-153, D-437, D-200, D-085, D-515.

## Status

- ANALYTICS-umami-consent: registered — DeepSeek V4.1 Flash 1214 — 2026-12-28 — branch docs/ceo-review-analytics-umami-20261228
- ANALYTICS-umami-release: registered — DeepSeek V4.1 Flash 1214 — 2026-12-28 — branch docs/ceo-review-analytics-umami-20261228 — row at `owner` for the owner's provision-or-remove decision
- ANALYTICS-umami-release: takeover review — DeepSeek V4.1 Flash 1214 · 5b73 — 2026-12-28 — nothing buildable without the owner's decision (D-399 build-ahead): the row is at `owner` for the provision-or-remove call and depends on `ANALYTICS-umami-consent` (`todo`, unbuilt, separate row); no code, Privacy wording, repository variable or live proof is in scope before the owner decides, and no draft PR is open from this takeover. Owner question: provision Umami (approve the Privacy wording naming it and set `VITE_ANALYTICS_ENDPOINT` and `VITE_ANALYTICS_WEBSITE_ID`) or decline and remove the dead loader?
