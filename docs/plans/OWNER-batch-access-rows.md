# OWNER-batch-access-rows: the 30 Dec owner batch page leaves 15 owner-bound rows off its one-batch list

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2000000.md) · `agent/queue/owner-batch-access-rows` · no dependencies. Implementation needs a separate assignment.

**Human:** the owner asked for one batch, not row-by-row questions (D-434 (3)). `docs/plans/OWNER-batch-20261230.md` (D-1000000) is that page: it lists 34 `status: "owner"` rows and says "these 34 rows are the only items the queue cannot start without him". On main `e95d853997` another 15 `todo` rows wait on the owner too — 10 carry `needsAccess` naming owner-held access (the picker skips them with `waits for <needsAccess>`, `scripts/nextTaskCore.mjs:1796`) and 5 depend on an owner row through `dependsOn` — and none of the 15 appears on the page. So the owner reading the batch sees no Testmail delivery question (which alone covers 3 rows), no admin live-readback ask, no demo-account or personal-login capture ask, no Play signing-fingerprint ask and no founder-device/referral-evidence ask. The page's closing line also says "all 33" over 34 listed rows.

## Evidence (30 Dec 2026; origin/main `e95d8539975de5dfbb289d74b02690ab40b5e65a`; register and code read, greps)

- **The page.** `docs/plans/OWNER-batch-20261230.md` was registered by D-1000000 (commit `c64375be23`, merged PR #7230 as `112bbd49fb`). Its two tables (`:11-53`) carry 34 distinct row ids: 16 in `(1) One-line decisions` and 18 in `(2) Owner account, credential or setting actions`. `Why one batch` (`:58-61`): "On main `e84d6b9dc` every open P0/P1 row that is not held by another session or waiting on a dependency is parked at `owner`: these 34 rows are the only items the queue cannot start without him. This page puts each ask, its outcome and its packet in one place so one owner read can free them." Closing line (`:68`): "its 7 rows are repeated above so one read covers all 33".
- **Ten `todo` rows carry `needsAccess` and appear nowhere on the page** (grep of the page for each id returns 0 on `e95d853997`; the picker skips them via `scripts/nextTaskCore.mjs:1796`; the board shows them as `needs-access` via `:2433`; status stays `todo` and `needsAccess` is the D-1028 model for "closure needs a credential or session no agent holds"). They are not `status: "owner"`, so D-1000000's count of 34 did not include them. The 8 `owner` rows that also carry `needsAccess` (`OFFER-early-bird-pricing-ui`, `GROUP-provider`, `GROUP-buyer-ui`, `JOBS-official-feeds-wire`, `P1-job-source-create-bounded`, `PROCESS-merge-group-queue-checks`, `SUSPENDED-signin-ios-form`, `PROCESS-decision-id-assign-push-blocked`) are already in the page's tables.
- **Five more `todo` rows wait on an owner row through `dependsOn` and appear nowhere on the page either** (grep 0 each; `dependsOn` walked on `e95d853997`): `SEARCH-universal` → `QA-device-cloud` (owner); `JOURNEY-seeker-10` → `SEARCH-universal`; `D-057-referrer-continuity.employment-release` → `D-057-referrer-continuity.release` (owner); `PAYFORWARD-ui-release` → `D-057-referrer-continuity.employment-release`; `PROCESS-decision-id-allocation` → `PROCESS-decision-id-assign-push-blocked` (owner).
- **Totals on `e95d853997`.** 55 open rows: 34 `owner` + 10 `todo` with `needsAccess` + 5 `todo` depending on an owner row = 49 owner-bound; the other 6 are in sessions' hands (`JOBS-workday-count-unobservable`, `AGENT-ACT-skippie-access`, `AGENT-ACT-agent-payment-grant`, `AGENT-ACT-referrer-search`, `AGENT-ACT-referrer-claim`, `MONEY-free-card-claims-landing-locales`). The batch page covers 34 of the 49.

## What to build (`owns`)

`docs/plans/OWNER-batch-20261230.md`, this packet and its row file. Docs only.

1. **Add `## (3) What waits on the owner's own access or on an owner row`** after table (2), before `Why one batch`, with two short tables using the rows' own `needsAccessReason` wording:
   - **Table 3a — the 10 `todo` rows carrying `needsAccess`** (`Row | needsAccess | What only the owner can supply | What it unblocks | Packet`):
     - `QA-test-inbox-signin` | `testmail-inbox` | Check the Testmail namespace plan/quota/delivery (`TESTMAIL_NAMESPACE` on the Worker and the Actions `TESTMAIL_API_KEY` read the same namespace; sends 200, poll sees 0 matches in 120 s since 24 Dec) | Live `inbox-signin` proof 8/8 | `docs/plans/FINAL-open-all.md` §4.2.2
     - `QA-test-inbox` | `testmail-inbox` | The same Testmail delivery check | `live-qa.yml mode=inbox` run and redacted summary | `docs/plans/FINAL-open-all.md` §4.2.3
     - `REFER-otp-landing-repeat` | `testmail-inbox` | The same delivery check (the fixed sandbox referrer's inbox receives a code) | Live same-tab check at 1280/390 after a work-email code sign-in | `docs/plans/REFER-otp-landing-repeat.md`
     - `JOBS-coverage-report` | `admin-session` | One administrator session on production and a test send of the Monday ops email | Signed-in live admin panel/API readback, account change/recovery, keyboard/screen-reader, 1280/390/320 captures, ops email | `docs/plans/JOBS-global-search.md` §4.7
     - `JOBS-company-registries-wire` | `admin-session` | One administrator session for the import preview readback; the Companies House key | `POST /api/admin/companies/import` registry-match readback; Companies House stays `no_key` until the key is set | `docs/plans/JOBS-company-registries-wire.md`
     - `AUDIT-chat-money-guard` | `demo-accounts` | The D-393 sandbox demo accounts (repository secrets) and a sandbox conversation | 1280/390 captures of the money-request notice and the one-tap report reaching the admin queue | `docs/plans/GAPS-dec9.md`
     - `OUTCOME-capture-wire` | `demo-accounts` | The live demo accounts (or a seeded due-stage conversation) | 1280/390 captures of the outcome-capture prompt at a due stage | `docs/plans/OUTCOME-capture-wire.md`
     - `REFER-inbox-home-stepup` | `demo-personal-login` | A personal-login verified-referrer account and credentials | Live 1280/390 step-up code and both surfaces open with the referring side visible | `docs/plans/REFER-inbox-home-stepup.md`
     - `JOURNEY-referrer-10` | `founder-device-and-referral-evidence` | The founder's own device for the real VoiceOver/TalkBack traversal, his work-inbox code and one genuine confirmed employer referral | Closure of the referrer 10/10 journey | `docs/plans/GROWTH-playbook.md`
     - `MOBILE-assetlinks-signing-keys` | `play-app-signing-fingerprint` | The two signing-certificate SHA-256 values (Play Console App integrity and the upload keystore) | Add the second fingerprint to `/.well-known/assetlinks.json` with a red-first pin | `docs/plans/MOBILE-assetlinks-signing-keys.md`
   - **Table 3b — the 5 `todo` rows waiting on an owner row** (`Row | Waits on | What it unblocks once that row frees | Packet`):
     - `SEARCH-universal` | `QA-device-cloud` (owner) | The remaining device evidence; nothing left to build ahead of it | `docs/plans/SEARCH-universal.md`
     - `JOURNEY-seeker-10` | `SEARCH-universal` → `QA-device-cloud` | The signed-in seeker 10/10 journey | `docs/plans/GROWTH-playbook.md`
     - `D-057-referrer-continuity.employment-release` | `D-057-referrer-continuity.release` (owner) | The release proof (switches already on) | `docs/plans/D-057-referrer-continuity-employment-release.md`
     - `PAYFORWARD-ui-release` | `D-057-referrer-continuity.employment-release` | The Pay-It-Forward card proof and `PAY_FORWARD_INSIDER_ENABLED` flip | `docs/plans/NETWORK-growth-and-zero-begging.md`
     - `PROCESS-decision-id-allocation` | `PROCESS-decision-id-assign-push-blocked` (owner) | The placeholder-on-main proof | `docs/plans/PROCESS-decision-id-allocation.md`
2. **Correct the two claims.** Rewrite the `Why one batch` sentence at `:59-61`: instead of "these 34 rows are the only items the queue cannot start without him", say the page covers all 49 owner-bound rows on `e95d853997` — the 34 `owner` rows in tables (1)–(2), the 10 `todo` rows with `needsAccess` in (3a) and the 5 `todo` rows waiting on an owner row in (3b) — so one read still covers every row the owner is holding. Change `all 33` to `all 34` at `:68` (tables (1)–(2) carry 34 distinct ids).
3. **Nothing else changes.** Tables (1)–(2), every other line of the page, `docs/plans/OWNER-batch-20261218.md`, every row file, packet, branch and PR stay byte-identical. No row leaves `owner`, no `needsAccess`, `status`, `dependsOn` or `syncedTo` changes.

## Red-first check (fails before the change)

Before the edit, a shell loop over the 15 ids (`QA-test-inbox-signin JOBS-coverage-report AUDIT-chat-money-guard QA-test-inbox JOURNEY-referrer-10 REFER-inbox-home-stepup OUTCOME-capture-wire JOBS-company-registries-wire REFER-otp-landing-repeat MOBILE-assetlinks-signing-keys SEARCH-universal JOURNEY-seeker-10 D-057-referrer-continuity.employment-release PAYFORWARD-ui-release PROCESS-decision-id-allocation`) grepping `docs/plans/OWNER-batch-20261230.md` returns `0` for each, and `grep -n "all 33" docs/plans/OWNER-batch-20261230.md` matches line 68. After the edit all 15 ids match the page at least once, the line says `all 34` and `all 33` is gone. Record both runs in the Status line.

## 10/10 precheck (D-437)

- **Truth (D-153):** the page says what is true today: 49 owner-bound rows of 55 open, each with its ask and packet; the count reads 34, matching the two tables.
- **Any reader:** one Markdown page; the same three tables render at any width and in a screen reader; no control, route or copy outside the page.
- **Privacy and truth:** no price, legal or privacy sentence; the rows' own `needsAccessReason` wording is used (never a new promise).
- **No new cost or risk:** one docs change; no runtime, data, provider or owner question.

## Acceptance

- The 15 ids are on the page after the edit (the red-first loop is green), `all 33` is gone and `34` matches the tables; tables (1)–(2) and every row file/packet/branch/PR are unchanged.
- `node scripts/queueJsonCanonical.mjs --check` and `node scripts/taskRows.mjs --check` pass; docs-only PR with every check green on the exact head (D-082).

## Sources

- `docs/plans/OWNER-batch-20261230.md:1,3,11-53,55-62,64-68`; `docs/decisions/D-1000000.md`; `docs/decisions/D-1028.md` (`docs/DECISIONS.md:1206`); `docs/decisions/D-434.md`; `docs/decisions/D-153.md`; `docs/decisions/D-437.md`; `docs/decisions/D-085.md`; `docs/decisions/D-515.md`.
- Row register on `e95d853997`: `docs/plans/rows/` (55 open rows; 34 `status: "owner"`; 10 `todo` with `needsAccess`; 5 `todo` transitively depending on an owner row; 6 in progress). Row files for the 15 rows; `scripts/nextTaskCore.mjs:55,1796,2433` (`needsAccess` field, picker skip, board state).
- Greps on `e95d853997`: each of the 15 ids 0 hits in `docs/plans/OWNER-batch-20261230.md`; `all 33` one hit at line 68.

## Status

- OWNER-batch-access-rows: in progress — DeepSeek V4.1 Flash 1214 · d662 — 2026-12-30 — branch agent/queue/owner-batch-access-rows.
- OWNER-batch-access-rows: done — b8f4abb307 — DeepSeek V4.1 Flash 1214 · d662 — 2026-12-30 — branch agent/queue/owner-batch-access-rows — added section (3) to `docs/plans/OWNER-batch-20261230.md` (3a: the 10 `needsAccess` rows; 3b: the 5 owner-dependency rows), corrected the `Why one batch` sentence to 49 owner-bound of 55 open on `e95d853997` and `all 33` to `all 34`; red-first grep loop returned 0 hits for all 15 ids before the edit and 1+ after; tables (1)–(2) and every other row file/packet unchanged; `queueJsonCanonical --check`, `taskRows --check` and `validateAssignments` pass; docs-only.
