# ANALYTICS-clarity-live: the consent-gated Clarity replay is still dark live and its release row is already done (D-1023)

| Field | Value |
|---|---|
| Task / tier | `ANALYTICS-clarity-live` / Tier 2 |
| Lane / branch | `analytics-clarity-live` / `agent/queue/analytics-clarity-live` |
| Status | owner — waits for the owner's repository secret `VITE_CLARITY_PROJECT_ID`; then the row returns to `todo` for the live 1280/390 proof |
| Depends on | none |
| Packet | this file |
| Checked | main `3c6e67f4b`, live web `433200ca9`, D-1023 |

## Why

D-481 asks for every switched-off feature to be opened. The consent-gated Microsoft Clarity session replay (D-490
A5) is built and CSP-wired, and `ANALYTICS-clarity-release` (D-881) landed the Pages build line
`VITE_CLARITY_PROJECT_ID: ${{ secrets.VITE_CLARITY_PROJECT_ID }}`, its comment and the config-contract pin in PR
#4215 (merged 21 Dec 2026, `2cd97c00cf408ccb8296d3b57906031253df61de`), and its row is counted `done`
(`docs/plans/assignments.json`, `syncedTo: D-881`). The feature is still switched off in production:

- The repository has no `VITE_CLARITY_PROJECT_ID` Actions secret: `gh secret list` (21 Dec 2026) lists
  `BROWSERSTACK_ACCESS_KEY`, `BROWSERSTACK_USERNAME`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`,
  `QA_CHARGEBEE_TEST_API_KEY`, `QA_CHARGEBEE_WEBHOOK_SECRET`, `QA_LOCAL_DB_PASSWORD`,
  `REVIEWER_ADMIN_PASSWORD`, `REVIEWER_EMPLOYER_PASSWORD`, `REVIEWER_REFERRER_PASSWORD`,
  `REVIEWER_SEEKER_PASSWORD`, `SKIPWAIT_DB_PASSWORD`, `SKIPWAIT_NEWDB_PASSWORD`, `SKIPWAIT_QA_DB_PASSWORD`,
  `SKIPWAIT_QA_DB_USER`, `SKIPWAIT_QA_GATE`, `TESTMAIL_API_KEY`, `TESTMAIL_NAMESPACE`, `VITE_SENTRY_DSN` — no
  `VITE_CLARITY_PROJECT_ID`.
- Live web is `433200ca957bb8c7a0582398eaad2b12a0957dcb` (`<meta name="git-commit" content="433200ca...">`, a
  descendant of the release merge `2cd97c00c`, so the workflow line ran in that build). The deployed bundle
  `assets/index-DWuNt-Hq.js` (665,069 bytes) carries the Clarity SDK loader
  `https://www.clarity.ms/tag/<id>?ref=npm` but inlines an empty project id:
  `function AS(){const a="".trim();return a.length>0?a:null}function k4(){return AS()!==null}` followed by the
  sensitive-path list. So `clarityProjectId()` returns null (`client/src/lib/clarityConfig.ts`),
  `isClarityConfigured()` is false, `initClarity()` returns false before `Clarity.init` (`client/src/lib/clarity.ts`),
  and `CookieConsent.tsx` renders the essential-only notice (`"Essential cookies only: they keep you signed in and
  the site working."`) with only the dismiss choice and no "Accept all" / "Essential only" choice.
- `docs/plans/ANALYTICS-clarity-release.md` Status (done) says "Owner step (repository secret
  `VITE_CLARITY_PROJECT_ID` from clarity.microsoft.com → Settings → Overview) and the post-secret live
  banner/Clarity-request proof remain unverified."
- `docs/plans/FINAL-open-all.md` §5.10 still says the row is open with PR #4215 green and §5.11 lists
  `ANALYTICS-clarity-release` as `todo, PR #4215`; both are stale after the merge.
- No other row or open pull request names `VITE_CLARITY_PROJECT_ID` or the Clarity live proof:
  `docs/plans/assignments.json` has only `AUDIT-analytics-consent` (done) and `ANALYTICS-clarity-release` (done)
  for Clarity, so no open row carries the owner secret or the live proof (D-373 (6): a row the board calls done may
  still owe work). The Mixpanel precedent is `ANALYTICS-mixpanel-live` (D-962).

## What to do (`owns`)

1. **Owner step (D-434 (3)) — the release condition of this row:** copy the public project id from
   clarity.microsoft.com → Settings → Overview and add it as the GitHub repository secret
   `VITE_CLARITY_PROJECT_ID` (Settings → Secrets and variables → Actions → Secrets). The id is public (embedded in
   the page); never put the value in the repo or any doc. When the secret exists, set this row
   `status: "todo"` and `syncedTo` to the current decision so the picker hands out the live proof.
2. **After the secret exists and a Pages deploy runs on the exact head (agent, `todo`):** prove on
   `https://skipwait.me/` at 1280 and 390:
   - the deployed bundle inlines the project id (`clarityProjectId()` is not null);
   - before any choice no `clarity.ms` script loads; the banner shows the two-choice form ("Accept all" /
     "Essential only");
   - after "Accept all", the Clarity script loads from `https://www.clarity.ms/tag/<id>` and its requests answer
     2xx with no CSP violation, and `consentV2` grants analytics storage;
   - after "Essential only" no analytics storage is granted and no Clarity script loads; the sensitive-path
     exclusion still holds;
   - no PII (email, name, token, free text, person id) appears in any payload; Clarity hashes a person id
     client-side and only `identify` passes the internal id;
   - record an allowlisted summary (release SHAs, UTC times, statuses, script/event names — never the id or
     payloads) in `docs/qa/clarity-live.md`. Arrival in the owner's Clarity dashboard is the owner's confirmation
     or labelled unverified.
3. **Rollback:** remove the `VITE_CLARITY_PROJECT_ID` repository secret or remove the
   `VITE_CLARITY_PROJECT_ID: ${{ secrets.VITE_CLARITY_PROJECT_ID }}` line from
   `.github/workflows/deploy-pages.yml` and redeploy; Clarity never loads and the banner stays essential-only.
4. **Docs:** update `docs/plans/FINAL-open-all.md` §5.10/§5.11, this packet's Status and the row file/
   `docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **Any visitor:** no new prompt, script or network call before "Accept all"; the essential-only notice stays
  while the secret is unset.
- **Truth:** the banner offers an analytics choice only when a Clarity project id is built in; the Privacy Policy's
  Clarity paragraph already matches what loads.
- **Phone and desktop:** the existing consent gate at 1280 and 390; no layout change.
- **Failure stays honest:** a missing or blank id keeps the essential-only notice; a failed script load is
  best-effort and never blocks the page.
- **Privacy:** consent-gated, sensitive paths excluded, no secret or project id in logs or artifacts.
- **No new cost or risk:** one repository secret (free Microsoft Clarity account), no provider change, dependency,
  schema or paid service.

## Acceptance

- Owner added `VITE_CLARITY_PROJECT_ID` as a repository secret; the row moved to `todo` and then proved live on the
  deployed exact head at 1280 and 390: bundle id present, two-choice banner, Clarity loads only after "Accept all"
  with 2xx and no CSP report, "Essential only" grants no analytics storage, sensitive paths excluded, no PII in
  payloads.
- Proof in `docs/qa/clarity-live.md`; `docs/plans/FINAL-open-all.md` §5.10/§5.11, this packet Status and the row
  updated; rollback recorded.
- No schema, migration, code switch, dependency, price, money, login, identity, privacy-text, legal-text or
  API-shape change unless the live proof uncovers a defect inside this row's `owns`.

## Honest limits

- No agent can add or read repository secrets (D-434 (3)); only the owner can supply `VITE_CLARITY_PROJECT_ID`.
- The Clarity dashboard's replay/arrival counts need the owner's login; the agent's proof is the deployed bundle
  and the browser's network/consent state.

## Rollback

Remove the `VITE_CLARITY_PROJECT_ID` repository secret or remove the line from
`.github/workflows/deploy-pages.yml` and redeploy; Clarity never loads and the banner stays essential-only. No data
is stored on our side and there is no server or schema change to undo.

## Sources

- D-1023, D-481, D-490 A5, D-881, D-715, D-917, D-373 (6), D-434 (3), D-153, D-437, D-200, D-085.
- Live reads 21 Dec 2026: `GET https://skipwait.me/` (meta `git-commit` `433200ca957bb8c7a0582398eaad2b12a0957dcb`,
  bundle `assets/index-DWuNt-Hq.js`, 665,069 bytes, Clarity reader with empty string); `gh secret list` (no
  `VITE_CLARITY_PROJECT_ID`); `git merge-base --is-ancestor 2cd97c00c 433200ca9` true.
- `client/src/lib/clarityConfig.ts`; `client/src/lib/clarity.ts`; `client/src/components/CookieConsent.tsx`;
  `.github/workflows/deploy-pages.yml`; `functions/_middleware.ts` (CSP hosts); `client/src/pages/TrustPrivacy.tsx`
  (Clarity paragraph); `docs/plans/ANALYTICS-clarity-release.md`; `docs/qa/clarity-release.md`;
  `docs/plans/FINAL-open-all.md` §5.10/§5.11; `docs/plans/assignments.json`; PR #4215 (`2cd97c00c`).

## Status

- ANALYTICS-clarity-live: owner — D-1023 CEO review (D-515 stand-in, D-481 focus: a switched-off feature with no
  finishing row; D-490 A5, D-881, D-481, D-715, D-917, D-373 (6), D-434 (3), D-153, D-437, D-200, D-085) —
  2026-12-21 — branch agent/queue/analytics-clarity-live. Live web `433200ca9` serves bundle
  `assets/index-DWuNt-Hq.js` whose Clarity project-id reader inlines `""`; `gh secret list` has no
  `VITE_CLARITY_PROJECT_ID`; `ANALYTICS-clarity-release` is done (PR #4215, `2cd97c00c`) with its owner step and
  live proof unverified, and no open row carried them. Row registered at `owner`; release condition: the owner adds
  the public project id as the repository secret `VITE_CLARITY_PROJECT_ID` (clarity.microsoft.com → Settings →
  Overview; never the value in the repo); then the row returns to `todo` for the 1280/390 proof in
  `docs/qa/clarity-live.md`.
