# QA-verify-fixed-bug-issues: verify and close the open bug issues already fixed in code on live

| Field | Value |
|---|---|
| Task / tier | `QA-verify-fixed-bug-issues` / Tier 2 |
| Lane / branch | `qa-verify-fixed-bug-issues` / `agent/queue/qa-verify-fixed-bug-issues` |
| Depends on | none |
| Tracked issues | #3329, #3328, #3177, #3054, #3031, #2387, #2382, #1760, #1731, #1996, #2935, #2914, #2890, #2850 |
| Checked | main `51bcc2a80`, D-631 |

## Why

The CEO review focus "open GitHub issues labelled bug or incident that no queue row covers yet" found
that every remaining open bug issue is either covered by an open PR/row, an auto-closing live-QA
issue, or already fixed in code on main but still open because nobody verified the fix on the live
canonical release and closed it. The open bug list is therefore noisy: the bug-issue audit (D-591)
cannot tell a fixed-but-unclosed issue from a live regression.

Evidence inspected on main `51bcc2a80` and live (API `1341d952c`, web as served, 2026-12-19):

- **#3328** (company search swaps Zscaler → Scaler): fixed in `server/companyDirectoryRoutes.ts`
  (`#3328`: ask discovery about the name as typed before a correction stands); live
  `GET https://skipwait.me/api/companies/search?q=zscaler` answers `companies: []` with
  `discovered: [{ name: "Zscaler", domain: "zscaler.com" }]`, not Scaler.
- **#3054** (Ashby/Lever job titles open the application form): fixed in
  `server/jobSources/ashby.ts` (`job.jobUrl ?? job.applyUrl`) and `lever.ts` (`item.hostedUrl`);
  live `GET /api/companies/openai/jobs` returns posting URLs (`jobs.ashbyhq.com/openai/<id>`), not
  `/application`.
- **#3329** (Workday/hosted links suggest the employer): fixed in
  `server/jobLinkPreviewRoutes.ts` + `server/employerSuggestion.ts` (commit `da2de9af5`, BUG-3329);
  live preview returns `status: unreachable` with `companySuggestion` when the tenant resolves
  (NVIDIA's suggestion depends on discovery, which was `degraded`/`unavailable` at check time).
- **#3177** (63–64 char Idempotency-Key overflows the ledger key): fixed in
  `server/creditLedger.ts` `ledgerIdempotencyKey` (hashes long keys to `h:<sha256>#<n>` ≤ 64 chars).
- **#2387** (cookie card covers the landing Search button at 1366×768/1280×800) and **#2382**
  (/explore cookie notice 133px block on phones): fixed in `client/src/components/CookieConsent.tsx`
  (BUG-2387/BUG-2382); live Playwright at 1366×768, 1280×800, 390×664 and 320×568 shows the notice
  clear of the primary commit and 84px tall on phones.
- **#1760** (/plans phone first screen): live `/plans` at 390×664 shows the primary
  `Claim Mid to Senior` at y=441 within the first screen (page height 2,284 px, down from 3,756).
- **#1731** (/explore company with no referrer): live `/explore/stripe` shows
  "Request now · goes to Stripe employees as they join" and no "can't start an ask" text.
- **#1996** (Location filter one city under many spellings): live `GET /api/companies/stripe/jobs`
  has 76 location facets (down from 204) with one Chicago entry.
- **#3031** (Apply on the careers site competes with Ask for a referral): fixed in
  `client/src/pages/explore/UniversalSearchResults.tsx` (title as the posting link, "Ask for a
  referral" as the one action, owner Dec 17 2026).
- **#2935, #2914, #2890, #2850** (Google One Tap): fixed in
  `server/_core/googleOneTapIdentity.ts` (#2914: WorkOS identities endpoint), `DeviceAutoPrompt.tsx`
  (#2890: only an explicit close starts the 14-day quiet period; #2850: errors show a toast) and
  `e2e/one-tap-session.e2e.ts` (real verify → session cookie → `auth.me` path for #2935).

Covered elsewhere, not in this row: #3449 (PR #3451), #3396 (`JOBS-numbered-pages`), #2671/#2908
(PR #2906), #2879/#2661 (`PERF-explore-lcp`), #2823 (`FIX-red-main-install-bar-outcomes`), #2240
(`PROCESS-git-stdout-bounds`), #2239 (`GROWTH-perf-budget`), #2184/#2888 (auto-closing live-QA
issues, D-409), #3404/#2912 (`P0-seo-failing-source-reread`), #102 (owner-provisioned analytics).

## What to do (`owns`)

- **`docs/qa/fixed-bug-issues-verification.md`** (new): for each of the 14 issues above, record the
  exact live check (URL/command, response or measurement, release SHA, date), the code commit that
  fixed it, and the outcome: verified fixed → close the issue with the evidence comment; still
  reproduces → leave open and report the exact failing check so a fix row can be registered (do not
  close an issue that still fails).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No code, schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy or legal-text change. No issue is closed without a live check on the canonical release.

## Acceptance

- Every one of the 14 issues has a live check recorded in `docs/qa/fixed-bug-issues-verification.md`
  with its release SHA and date; each verified-fixed issue is closed with a comment linking the
  evidence; any issue that still reproduces stays open with the exact failing check and a reported
  block so a fix row can be registered.
- No issue is closed on code reading alone; no test, code or config file changes.
- `pnpm check` (docs-only), focused script tests and required CI green on the exact head.

## Sources

- Open issues #3329, #3328, #3177, #3054, #3031, #2387, #2382, #1760, #1731, #1996, #2935, #2914,
  #2890, #2850; live reads 2026-12-19 (API `1341d952c`); commits `da2de9af5`, `1ac4ff326`,
  `e2e/one-tap-session.e2e.ts`; D-591, D-409, D-434, D-085.

## Status

- QA-verify-fixed-bug-issues: in progress — Claude Code · 6f4d — 2026-12-19 — branch agent/queue/qa-verify-fixed-bug-issues: live verification recorded in `docs/qa/fixed-bug-issues-verification.md` (main `c0cb4d6ca`, live API `a9fe35884`, web `bdce7acda`); 10 of the 14 verified fixed on live and closed with that evidence (#3328, #3054, #3329, #3177, #3031, #2387, #2382, #1760, #1731, #1996); the four Google One Tap issues (#2935, #2914, #2890, #2850) need the owner's own Android account picker and stay open with the exact remaining check.
- QA-verify-fixed-bug-issues: registered — DeepSeek V4.1 Flash 1214 — 2026-12-19 — CEO review (D-633); live verification and issue closures pending.
- QA-verify-fixed-bug-issues: owner — D-921 (CEO review, 20 Dec 2026) — carrier PR #3472 merged `9508dc9a2` on 2026-12-19T02:23:36Z; 10 issues closed with live evidence; remaining condition: the owner confirms #2935 #2914 #2890 #2850 with the Google account picker on Android (`docs/qa/fixed-bug-issues-verification.md`).
- QA-verify-fixed-bug-issues: status correction — DeepSeek · fa78 — 2026-12-31 — #2890 and #2850 were closed on GitHub on 22 Dec 2026 19:26 UTC; the remaining condition is the owner's confirmation of #2935 and #2914 with the Google account picker on Android (`docs/qa/fixed-bug-issues-verification.md`); no issue was closed or edited by this build.
