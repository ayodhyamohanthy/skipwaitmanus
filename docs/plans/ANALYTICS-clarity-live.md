# ANALYTICS-clarity-live: the Clarity replay is still dark live after ANALYTICS-clarity-release was counted done (D-1034)

| Field | Value |
|---|---|
| Task / tier | `ANALYTICS-clarity-live` / Tier 2 |
| Lane / branch | `analytics-clarity-live` / `agent/queue/analytics-clarity-live` |
| Packet | `docs/plans/ANALYTICS-clarity-live.md` |
| Status | `owner` — release condition: the owner adds the public Clarity project id as the repository secret `VITE_CLARITY_PROJECT_ID`; then the row returns to `todo` for the live 1280/390 proof |
| Depends on | none (`ANALYTICS-clarity-release` is done) |
| Tracked issue | none (D-490 A5, D-481, D-881) |
| Checked | main `ef8715fd9`, live web `7c7a3e437` (21 Dec 2026 18:29Z), D-1034 |

## Why

D-481 asks for every switched-off feature to be opened and finished. `ANALYTICS-clarity-release` (D-881)
merged PR #4215 (`2cd97c00cf408ccb8296d3b57906031253df61de`, 2026-12-21T08:39:53Z, head `1fef71c37`) and its
row is counted `done` (`syncedTo: D-881`), but the consent-gated Microsoft Clarity session replay is still
switched off in production:

- `gh secret list` on 21 Dec 2026 lists 19 repository secrets (BROWSERSTACK_*, CLOUDFLARE_*,
  QA_*, REVIEWER_*, SKIPWAIT_*, TESTMAIL_*, VITE_SENTRY_DSN) and none is `VITE_CLARITY_PROJECT_ID` (there
  is no Clarity secret at all); `gh variable list` has no Clarity project id either (only `SKIPWAIT_DB_*`,
  `VITE_GOOGLE_ONE_TAP_CLIENT_ID` and `VITE_MIXPANEL_TOKEN`).
- `.github/workflows/deploy-pages.yml:113` builds
  `VITE_CLARITY_PROJECT_ID: ${{ secrets.VITE_CLARITY_PROJECT_ID }}`; its own comment says an unset secret
  expands empty and Clarity never loads. `.env.example:274` keeps the key blank and
  `server/configContract.test.ts:620` pins the single Pages line and the absent secret key.
- Live 21 Dec 2026 18:29Z: `GET https://skipwait.me/` answers 200 (86,508 bytes) with
  `<meta name="git-commit" content="7c7a3e437355a9a755287325771621f66fa39770">` and bundle
  `assets/index-CVQ45jxe.js` (665,069 bytes). The bundle carries the Clarity loader
  `https://www.clarity.ms/tag/` and the project-id reader inlines `""`:
  `function AS(){const a="".trim();return a.length>0?a:null}function k4(){return AS()!==null}` — while the
  Mixpanel reader inlines the configured token `"3982532103638a9f2a1af7e810c77279"`. So `clarityProjectId()`
  returns null (`client/src/lib/clarityConfig.ts:10-21`), `initClarity()` returns false before
  `Clarity.init` (`client/src/lib/clarity.ts:73-76`), and Clarity never loads.
- Live web `7c7a3e437` is newer than the release merge `2cd97c00c`
  (`git merge-base --is-ancestor 2cd97c00c 7c7a3e437` true), so the release workflow line already ran in
  that build and expanded empty.
- The release packet Status (`docs/plans/ANALYTICS-clarity-release.md:131-133`) says the owner step
  (repository secret `VITE_CLARITY_PROJECT_ID` from clarity.microsoft.com → Settings → Overview) and the
  post-secret live banner/Clarity-request proof remain unverified, and `docs/qa/clarity-release.md:44-56`
  records the same. The QA doc's sentence "Until the secret exists the Pages build keeps expanding it empty
  and the banner stays essential-only" is now stale: the live banner offers "Accept all" because the
  Mixpanel token is configured (`client/src/components/CookieConsent.tsx:142`, `essentialOnly =
  !isClarityConfigured() && !isMixpanelConfigured()`), not because Clarity is configured.
- `docs/plans/FINAL-open-all.md` §5.10 (D-881) named `ANALYTICS-clarity-release` as the finishing row, and
  the §5.11 recount (D-481, D-865, main `a8ea85b03`) listed it among the finishing rows still open (todo,
  PR #4215). With PR #4215 merged the row is `done`, so no open row or pull request carries the owner
  secret or the live Clarity proof now (D-373 (6): a row the board calls done may still owe work).

No other row or open pull request names `VITE_CLARITY_PROJECT_ID`: `docs/plans/assignments.json` has only
`AUDIT-analytics-consent` (done) and `ANALYTICS-clarity-release` (done) for Clarity; an open-PR search for
`clarity` returns only the unrelated `PRIVACY-erasure-release` draft.

## What to do (`owns`)

1. **Owner step (D-434 (3)) — release condition:** copy the public project id from clarity.microsoft.com →
   Settings → Overview and add it as the GitHub repository secret `VITE_CLARITY_PROJECT_ID` (Settings →
   Secrets and variables → Actions → Secrets). The id is public (embedded in the page); never put it in the
   repo, `.env.example`, a workflow file or the Worker. No agent can read the owner's Clarity project or
   add the repository secret. Once the secret exists, the row returns to `todo` for the live proof.
2. **After the secret exists and a Pages deploy runs on the exact head (agent, `todo`):** prove on the live
   site at 1280 and 390:
   - the deployed bundle embeds the project id (the Clarity reader no longer inlines `""`);
   - before any choice and after "Essential only", no `clarity.ms` script loads, no Clarity request is made
     and analytics storage is denied;
   - after "Accept all", Clarity requests answer 2xx with no CSP report;
   - single-use link and sensitive paths stay excluded;
   - record the proof (release SHAs, UTC times, statuses, request hosts, no PII) in
     `docs/qa/clarity-live.md`; Clarity dashboard arrival is the owner's confirmation or labelled unverified.
3. **Keep the existing Pages line and config pin unchanged:** `.github/workflows/deploy-pages.yml:113`
   keeps `VITE_CLARITY_PROJECT_ID: ${{ secrets.VITE_CLARITY_PROJECT_ID }}` with its comment;
   `server/configContract.test.ts:620` keeps the pin; `.env.example:274` stays blank.
4. **`docs/plans/FINAL-open-all.md`** §5.10 state and §5.11 finishing-row correction;
   **`docs/plans/assignments.json`** row status/evidence only after the proof.
5. **Rollback:** remove the repository secret or the workflow line and redeploy; Clarity never loads.

No schema, migration, code switch, API, dependency, price, money, login, identity, privacy-text, legal-text
or ranking-order change.

## 10/10 precheck (D-437)

- **Any visitor:** nothing changes while the secret is unset; with the id and "Accept all" the existing
  consent gate decides whether Clarity loads.
- **Truth:** the Privacy Policy already describes Clarity; the banner's analytics choice matches what is
  configured and loads.
- **Phone and desktop:** the existing consent gate at 1280 and 390; no new prompt, script or network call
  before a choice.
- **Failure stays honest:** a missing secret keeps Clarity silent; a blocked script or failed init never
  blocks the page.
- **Privacy:** consent-gated, sensitive paths excluded, no identifiers beyond the existing Clarity config;
  no secret or token in logs or artifacts.

## Acceptance

- The owner adds the public Clarity project id as the repository secret `VITE_CLARITY_PROJECT_ID`; the row
  returns to `todo`.
- On the deployed exact head at 1280 and 390: the bundle embeds the project id; no Clarity load or request
  before a choice or after "Essential only"; Clarity requests answer 2xx with no CSP report after "Accept
  all"; sensitive paths excluded.
- Proof in `docs/qa/clarity-live.md`; `docs/plans/FINAL-open-all.md` §5.10/§5.11 and the row updated;
  rollback recorded.
- No schema, migration, code switch, API, dependency, price, money, login, identity, privacy-text,
  legal-text or ranking-order change.

## Honest limits

- No agent can create or read the owner's Clarity project or add repository secrets (D-434 (3)); the live
  proof waits for the owner's secret and a Pages deploy on the exact head.
- The Clarity dashboard's session counts need the owner's login; the agent's proof is the deployed bundle and
  the browser's network requests.

## Sources

D-490 A5, D-481, D-865, D-881, D-962, D-373 (6), D-434 (3), D-153, D-437, D-085; live reads 21 Dec 2026
18:29Z (`GET https://skipwait.me/`, bundle `assets/index-CVQ45jxe.js`, `gh secret list`, `gh variable list`);
`docs/plans/ANALYTICS-clarity-release.md:131-133`; `docs/qa/clarity-release.md:44-56`;
`docs/plans/FINAL-open-all.md` §5.10-§5.11; `.github/workflows/deploy-pages.yml:113`;
`client/src/lib/clarityConfig.ts:10-21`; `client/src/lib/clarity.ts:73-76`;
`client/src/components/CookieConsent.tsx:142`.

## Status

- ANALYTICS-clarity-live: in progress — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-22 — branch agent/queue/analytics-clarity-live — build-ahead of the owner hold (D-399): wrote `docs/qa/clarity-live.md` with the current unverified state (22 Dec 2026: no `VITE_CLARITY_PROJECT_ID` secret; live web `5851a809`, bundle `assets/index-By9cAKA7.js` 665,144 bytes, Clarity reader inlines `""` beside the `clarity.ms/tag/` loader; Mixpanel token configured so the live banner offers Accept all), the owner step (add the public project id as the repository secret), the exact 1280/390 proof procedure (bundle embeds the id; no Clarity load/request before a choice or after Essential only; Clarity requests 2xx with no CSP report after Accept all; sensitive paths excluded; record SHAs, UTC times, statuses, hosts, no PII), rollback and honest limits. No code, workflow, `.env.example`, config pin, schema, migration, switch, API, dependency, price, money, login, identity, privacy-text, legal-text or ranking-order change; the row stays at `owner` and this draft PR must never land until the owner adds the secret and the live proof is recorded.
