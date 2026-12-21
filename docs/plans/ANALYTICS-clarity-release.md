# ANALYTICS-clarity-release: the built Microsoft Clarity replay is never loaded because the repository secret `VITE_CLARITY_PROJECT_ID` is absent (D-881)

| Field | Value |
|---|---|
| Task / tier | `ANALYTICS-clarity-release` / Tier 2 |
| Lane / branch | `analytics-clarity-release` / `agent/queue/analytics-clarity-release` |
| Depends on | none (`AUDIT-analytics-consent` is done; the owner step is the Clarity project id) |
| Tracked issue | none (D-490 A5, D-881) |
| Checked | main `1dd6811f5`, D-881 |

## Why

D-481 asks for every unbuilt or switched-off feature to be opened; D-881 is the CEO review
(D-481 focus: a switched-off feature with no finishing row). The consent-gated Microsoft Clarity
session replay was wired by `AUDIT-analytics-consent` (D-490 A5, `done`, PR #2632, `d1342e53e`):
the CSP allows Clarity's hosts, the cookie notice offers the two-choice form when an analytics id
is built in, and `VITE_CLARITY_PROJECT_ID` is read from the Pages build env. But it is dead in
production because the repository secret `VITE_CLARITY_PROJECT_ID` is not set, so the build
embeds no project id.

- `client/src/lib/clarityConfig.ts:10-21` — `clarityProjectId()` reads
  `import.meta.env.VITE_CLARITY_PROJECT_ID` (and `process.env` for the prerender step) and returns
  `null` when it is unset, blank or whitespace; `isClarityConfigured()` is false without one.
- `client/src/lib/clarity.ts:73-88` — `initClarity()` returns `false` when `!projectId` (or on a
  sensitive path), before `Clarity.init(projectId)`; `isClarityActive()` stays false.
- `client/src/main.tsx:37,39` — `initClarity()` runs at boot and
  `applyAnalyticsConsent(readCookieConsent())` applies the stored choice.
- `client/src/components/CookieConsent.tsx:50-61,186` — `applyAnalyticsConsent` calls
  `Clarity.consentV2({ ad_Storage: "denied", analytics_Storage: choice === "all" ? "granted" : "denied" })`
  only when Clarity is active; `essentialOnly = !isClarityConfigured() && !isMixpanelConfigured()`
  renders the essential-cookies notice with no "Accept all" choice.
- `.github/workflows/deploy-pages.yml:93` — the `Build web app` env carries
  `VITE_CLARITY_PROJECT_ID: ${{ secrets.VITE_CLARITY_PROJECT_ID }}`; `.env.example:274` keeps
  `VITE_CLARITY_PROJECT_ID=` blank.
- `functions/_middleware.ts:209,226-227` — the enforced CSP already allows `https://*.clarity.ms`
  and `https://c.bing.com` in `script-src` and `connect-src`.
- `client/src/pages/TrustPrivacy.tsx:58,68` — the Privacy Policy already describes Clarity and the
  analytics cookie choice.

Live on 20 Dec 2026 (`https://skipwait.me/`, main `1dd6811f5`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/` | bundle `assets/index-EscqVnfy.js` (1,170,119 bytes) |
| Deployed bundle | contains the Clarity SDK code (`clarity.ms/tag/`) but no project id is built in (`VITE_CLARITY_PROJECT_ID` is absent from the embedded env) |
| `GET https://skipwait.me/` HTML | the cookie notice is the essential-only line "Essential cookies only: they keep you signed in and the site working." — no "Accept all" choice |
| `gh secret list` | no `VITE_CLARITY_PROJECT_ID` repository secret |

No row or open pull request carries it:

- `docs/plans/assignments.json` has no Clarity release row; `AUDIT-analytics-consent` is `done` and
  its note records the owner report: "the owner adds it from clarity.microsoft.com → Settings →
  Overview and the banner returns to the two-choice form. Live Clarity collection with an
  owner-added id remains unverified."
- `docs/plans/FINAL-open-all.md` §5 does not name it. The D-619, D-724, D-766 and D-823 recounts
  scanned `*_ENABLED = false` constants, Worker/`.env.example` string switches, `"true"` `VITE_*`
  flags and the Mixpanel token; this switch is a `VITE_*` value read from a repository secret that
  was never added, so it stayed uncovered.

## What to build (`owns`)

- **`.github/workflows/deploy-pages.yml`**: keep
  `VITE_CLARITY_PROJECT_ID: ${{ secrets.VITE_CLARITY_PROJECT_ID }}` in the `Build web app` env and
  add the comment beside it:
  ```yaml
  # ANALYTICS-clarity-release (D-490 A5/D-481/D-881); the public Clarity project id comes from the owner's
  # repository secret; an unset secret expands empty and Clarity never loads. Rollback: remove the secret or the line.
  VITE_CLARITY_PROJECT_ID: ${{ secrets.VITE_CLARITY_PROJECT_ID }}
  ```
  Do not add a project-id literal, a secret value, or a Worker/container pass-through.
- **`server/configContract.test.ts`**: add a focused test beside the existing analytics contract
  tests: `.env.example` keeps `VITE_CLARITY_PROJECT_ID=` blank; the Pages `Build web app` env
  carries `VITE_CLARITY_PROJECT_ID: ${{ secrets.VITE_CLARITY_PROJECT_ID }}`; `wrangler.jsonc`/
  `wrangler.toml` and `workerPassthroughKeys()` never carry it; no Clarity secret key is declared.
- **`docs/qa/clarity-release.md`**: record the release evidence.
  - Agent-verifiable on the exact head (no Clarity login needed): the config pin passes; a build
    with an empty variable yields a bundle whose `clarityProjectId()` is null and the essential-only
    notice; a local build with a test id contains the id, `initClarity()` succeeds,
    `applyAnalyticsConsent("all")` grants analytics storage and `"essential"` denies it, and the
    sensitive-path exclusion still holds.
  - Owner step (D-434 (3)): copy the project id from clarity.microsoft.com → Settings → Overview
    and add it as the GitHub repository secret `VITE_CLARITY_PROJECT_ID` (Settings → Secrets and
    variables → Actions → Secrets). The id is public (embedded in the page); never put it in the
    repo.
  - Live proof after the owner adds the secret: the banner returns to the two-choice form
    ("Accept all" / "Essential only"); after "Accept all" Clarity requests answer 2xx with no CSP
    report; after "Essential only" no analytics storage; sensitive paths excluded.
- **`docs/plans/ANALYTICS-clarity-release.md`** and **`docs/plans/assignments.json`**: this packet
  and the row.
- **`docs/plans/FINAL-open-all.md`**: add §5.6 with this recount.

No schema, migration, switch constant, API, dependency, price, money-rule, login, identity,
privacy-text, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any session** sees the two-choice cookie banner once the owner adds the id: Clarity loads only
  with consent, and the essential-only notice stays when no analytics id is configured.
- **Truth:** the banner offers an analytics choice only when an analytics project id is built in;
  the Privacy Policy's Clarity paragraph matches what loads.
- **First page and other inputs unchanged:** the CSP hosts, the sensitive-path exclusion, the
  Mixpanel consent path and every other `VITE_*` switch stay as today.
- **Failure stays honest:** a missing or blank id keeps the essential-only notice; a Clarity script
  failure is best-effort and never blocks the page.
- **No new cost or risk:** workflow comment, config pin, QA record and docs only; no provider,
  dependency, table, key or paid service.

## Acceptance

- Red-first `server/configContract.test.ts`; affected suites pass; `pnpm check`, design-token audit,
  migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head
  (D-082).
- After the owner adds the repository secret and the next Pages deploy: the cookie banner shows
  "Accept all" / "Essential only"; after "Accept all" Clarity requests answer 2xx with no CSP
  report; after "Essential only" no analytics storage.
- No schema, migration, switch constant, API, dependency, price, money-rule, login, identity,
  privacy-text, legal-text or ranking-order change.

## Sources

- Live reads 2026-12-20 (main `1dd6811f5`): `GET https://skipwait.me/` (bundle
  `assets/index-EscqVnfy.js`, essential-only cookie notice), `gh secret list` (no
  `VITE_CLARITY_PROJECT_ID`), `gh variable list`.
- `client/src/lib/clarityConfig.ts:10-21`; `client/src/lib/clarity.ts:73-88`;
  `client/src/main.tsx:37,39`; `client/src/components/CookieConsent.tsx:50-61,186`;
  `.github/workflows/deploy-pages.yml:93`; `.env.example:274`; `functions/_middleware.ts:209,226-227`;
  `client/src/pages/TrustPrivacy.tsx:58,68`; `docs/plans/GAPS-dec9.md` (AUDIT-analytics-consent);
  `docs/plans/assignments.json`.
- D-490, D-481, D-715, D-153, D-437, D-434, D-200, D-085.

## Status

- ANALYTICS-clarity-release: done — 2ae9a90f0 — deepseek-v4.1-flash · 3eb4 — 2026-12-21 — branch agent/queue/analytics-clarity-release. `.github/workflows/deploy-pages.yml` `Build web app` env keeps `VITE_CLARITY_PROJECT_ID: ${{ secrets.VITE_CLARITY_PROJECT_ID }}` with the D-490 A5/D-481/D-881 release/rollback comment; `server/configContract.test.ts` pins the single secret line, `.env.example` blank, no Clarity secret and no Worker/container pass-through (red before the comment, 45/45 after); empty-id build embeds empty env objects and the essential-only notice, test-id build inlines the id and the two-choice banner; clarity/CookieConsent suites 42/42; proof in `docs/qa/clarity-release.md`; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; required CI on the exact head is the landing gate. Owner step (repository secret `VITE_CLARITY_PROJECT_ID` from clarity.microsoft.com → Settings → Overview) and the post-secret live banner/Clarity-request proof remain unverified.
