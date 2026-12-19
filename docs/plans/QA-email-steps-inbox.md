# QA-email-steps-inbox: live Testmail proof for the released step emails (D-060, D-516, D-619)

| Field | Value |
|---|---|
| Task / tier | `QA-email-steps-inbox` / Tier 2 |
| Lane / branch | `qa-email-steps-inbox` / `agent/queue/qa-email-steps-inbox` |
| Depends on | `FIRSTVISIT-email-steps-release`, `QA-test-inbox` (both done) |
| Packet | this file |
| Register | D-706 (CEO review, D-481 focus), D-516, D-619, D-547 |

## Why

`FIRSTVISIT-email-steps-release` (D-619; PR #3433, merge `beb7f700a`) flipped `FIRSTVISIT_EMAIL_STEPS_ENABLED` to `"true"` in `wrangler.jsonc`. Its proof on main covers focused suites (6 files / 96 tests), the extended reader contract (26 tests) and 1280/390 `/email-review/:token` captures. The real-inbox proof called for by D-516 did not run: `QA-test-inbox` finished before the step emails landed, and the manual `Live QA` `mode=inbox` dispatch needs the protected `TESTMAIL_API_KEY`/`TESTMAIL_NAMESPACE` and a fresh sandbox flow to read. So the real arrival of the newly released Referred seeker email, the allow-listed review summary link and the daily direct-message digest is unverified and no row carries that proof.

## What to build (`owns`)

- **Manual-only `inbox-steps` Live QA mode** in `.github/workflows/live-qa.yml` with CLI `scripts/live-qa-inbox.mjs` and pure helpers/tests in `scripts/liveQaInbox.mjs` / `scripts/liveQaInbox.test.ts` (reuse the existing reader; no second Testmail client).
  - Fail closed before any mutation without `TESTMAIL_API_KEY`, `TESTMAIL_NAMESPACE`, `REVIEWER_SEEKER_PASSWORD` and `REVIEWER_REFERRER_PASSWORD`, and without an exact ready release identity. Never print or store bodies, links, OTPs, emails, cookies, tokens, keys, HAR or sensitive traces; only an allowlisted summary and redacted 1280/390 captures reach logs or artifacts.
  - Sign in the two fixed D-393 demo accounts through `POST /api/auth/reviewer/sign-in`, create one QA-marked sandbox request through the normal API (resume attachment, note marked `QA email steps check`), accept it as the demo referrer with the normal confirmed accept, send one direct message / read its conversation, and mark it Referred (`progress intro_made`).
  - Read Testmail only for the deterministic role tags (`qa-seeker`, `qa-referrer`), correlate only new message ids inside a bounded run window and in-memory challenges, and prove:
    - the Referred seeker email arrives once with one direct `https://skipwait.me/conversation/:id` link and referral-only words (no "credit" or noun "ask"); a replay or another milestone sends nothing new;
    - the review email link opens `/email-review/:token` for the demo referrer and shows only role, company, note and locked-file count before Accept/Decline — never the seeker name or attachment filename — at 1280 and 390;
    - `dm-notification-digest` sends at most one count-only digest per recipient per UTC day with one `https://skipwait.me/messages` link (bounded wait across the hourly tick, or verify the day's single digest; no blind resend).
  - Record the redacted summary and captures under `live-qa/inbox-steps/`; clean up what the sandbox permits (a Referred request cannot be withdrawn, so note the one QA-marked sandbox request left for the demo accounts).
- Update `docs/qa/firstvisit-seeker-email-steps.md` (evidence and live result), `docs/plans/FINAL-dark-releases.md` (status line), `docs/plans/assignments.json` and `docs/DECISIONS.md` if a ruling is needed.

No new environment name (reuse the declared names), dependency, migration, route, switch, price, money, login, privacy or legal-text change. No real person, real card or real account; D-393 sandbox identities only. D-497: no date or waiting period gates the proof.

## Proof

- Unit tests for the new runner's configuration fail-closed paths, step correlation, redaction and API contracts; `pnpm check`, design-token audit where client files change, `pnpm build` and exact-head required CI.
- One manual `Live QA` dispatch of `mode=inbox-steps` on the deployed release with the protected secrets, with its redacted summary and 1280/390 captures recorded in `docs/qa/firstvisit-seeker-email-steps.md`; missing secrets or binding stay explicit and unverified, never faked.
