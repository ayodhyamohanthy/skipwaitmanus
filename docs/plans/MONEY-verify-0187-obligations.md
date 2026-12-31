# MONEY-verify-0187-obligations: migration 0187 changed billing-review rows and nobody has read the counts (#5399)

| Field | Value |
|---|---|
| Task / tier | `MONEY-verify-0187-obligations` / Tier 2 |
| Lane / branch | `money-verify-0187-obligations` / `agent/queue/money-verify-0187-obligations` |
| Packet | `docs/plans/MONEY-verify-0187-obligations.md` |
| Row file | `docs/plans/rows/1000000000000000000000000000000-MONEY-verify-0187-obligations.json` |
| Checked | main `74e131eecd`, D-1000000000000000000000000000000 |
| Depends on | none |

## Why

Migration [`drizzle/deploy/0187_one_obligation_per_event.sql`](../../drizzle/deploy/0187_one_obligation_per_event.sql)
(merged in PR #5282, `afaec7423`) changes rows in `billingReviewOutbox`. A provider event
(`ev_16Bl2NVeO6l702cEJ`) had produced two obligations: the webhook keyed its row on the provider event, while the
0182 backfill keyed its row on the activity-log row (`SHA2('backfill:unmatched-invoice:216412', 256)`), so a
normal Chargebee redelivery wrote a second row that looked like a second charge. 0187 tombstones the duplicate
(`obligationKey = SHA2(CONCAT('superseded:', id), 256)`, `status = 'resolved'`, `resolution` naming the duplicated
event) and moves the surviving row onto the provider event key (`SHA2` of
`["billing-review-v1","chargebee","live","skipwait","event",eventId]`).

Issue [#5399](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5399) (24 Dec 2026, unlabelled) says plainly:
"0187 changes rows, so a green deploy is not evidence it did what it says." It names the three checks that would
prove the migration ran as written:

1. exactly one row should carry a `SHA2('superseded:<id>')` obligationKey, and its resolution should name the
   duplicated event (`ev_16Bl2NVeO6l702cEJ` was the observed duplicate);
2. the surviving row for that event should be keyed on the event key — `SHA2` of
   `["billing-review-v1","chargebee",environment,site,"event",eventId]` for the live/skipwait pair — not on the
   activity-log key the 0182 backfill used;
3. a re-run should change nothing, because once every row that carries an event id is either on its event key or
   tombstoned, the candidate set is empty.

"Completion without counts is the failure mode this migration is most likely to fail in." The event key is built
by hand in SQL (`CONCAT`, not `JSON_ARRAY`, because MySQL renders `JSON_ARRAY` with `, ` separators and
`billingReviewKey` in `server/billingReviewOutbox.ts:55` hashes `JSON.stringify` output without them at `:60`). A
re-typed key with spaces would look correct, never collide, and quietly bring the duplicate back.

What exists today (code, tests and migration read 31 Dec 2026, main `74e131eecd`):

- `drizzle/deploy/0187_one_obligation_per_event.sql` is on main since #5282 (`afaec7423`); it re-keys only rows on
  the live/skipwait pair (`wrangler.jsonc:109` `BILLING_ENV: "live"`, `:112` `CHARGEBEE_LIVE_SITE: "skipwait"`).
- **No path returns the row counts.** `GET /api/admin/billing/review-outbox`
  (`server/adminBillingReviewOutbox.ts:37`) returns nine status fields per row and deliberately never
  `obligationKey` or `resolution` (`reviewOutboxRowView` at `:22`); it carries no 0187 summary.
  `scripts/verify-billing-review-schema.mjs` (`verifyBillingReviewSchema`) checks the table's structure only.
  `server/billingReviewOutbox.mysql.test.ts:10` applies the schema and tests worker races on an isolated fixture
  (opt-in `D067_ISOLATED_MYSQL_URL`), not the 0187 row effect. The route is wired once in
  `server/_core/index.ts:794` (import `:165`).
- No row, packet, decision or other open pull request covers it on 31 Dec 2026: `docs/plans/rows/`,
  `docs/decisions/` and every open pull request's files and titles were checked. Issue #5399 carries no label, so
  the bug-issue picker does not queue it (D-1244). The 25 Dec registration PR #5627 is stale in the pre-D-1267
  format (`docs/plans/assignments.json` + `docs/plans/tasks/1471-MONEY-verify-0187-obligations.json`), used the
  already-taken id D-1273, and never landed; it is superseded by this registration.

**The person's moment (D-454).** A Chargebee webhook was redelivered and one provider event produced two
obligations — one event looked like two charges. The owner's payments bar says every money path must be solid and
reconciled. An operator looking at a quiet outbox cannot tell whether 0187 actually tombstoned the duplicate or
silently missed it.

**The principle.** No silent failure (AGENTS.md): a migration that changes money rows is trusted only when its own
invariant counts are read back and recorded. "Completion without counts" is the failure this row closes.

## What to build (`owns`)

**`server/billingReviewOutbox.ts`: the read-only summary query.**

- Add `listBillingReview0187Summary(database?)` returning counts (or `undefined` when the database is unavailable),
  computed with SQL aggregates over `billingReviewOutbox`; never select or return `payload`, `envelope`, subject,
  recipient, obligation key or free text:
  - `tombstoned`: rows whose `obligationKey = SHA2(CONCAT('superseded:', id), 256)`, `status = 'resolved'`, and
    `resolution` carrying the migration's exact prefix
    (`superseded: one provider event is one obligation; this row duplicated event %`);
  - `survivingOnEventKey`: non-tombstoned rows on the live/skipwait pair whose `obligationKey` equals
    `SHA2(CONCAT('["billing-review-v1","chargebee","live","skipwait","event","', eventId, '"]'), 256)` for
    `payload.evidence.eventId` — the exact scheme `billingReviewKey` produces (`server/billingReviewOutbox.ts:55`);
  - `candidatesRemaining`: live/skipwait rows carrying an `evidence.eventId` that are neither tombstoned nor on
    their event key (the set a re-run of 0187 would change; **must be 0**);
  - `duplicateLiveEventIds`: live/skipwait event ids appearing on more than one non-tombstoned row (**must be 0**);
  - `tombstonedEventIds`: the duplicated event id(s) the tombstoned resolutions name (Chargebee event ids are not
    personal data), bounded to the tombstoned rows.
- Do not change `listBillingReviewOutboxRows` or its nine-field row shape.

**`server/adminBillingReviewOutbox.ts`: one additive admin-only read.**

- Add `GET /api/admin/billing/review-outbox/0187-verification` returning `{ generatedAt, ...summary }`, admin-only
  (403 `"Administrator access is required"` exactly as the existing read), `Cache-Control: private, no-store`,
  read-only, no payload, subject, recipient, obligation key or resolution text. A sibling route keeps the existing
  rows response contract exact.
- Extend `AdminBillingReviewOutboxDeps` with the summary loader; wire it in `server/_core/index.ts` beside the
  existing `registerAdminBillingReviewOutboxRoutes` call (`:794`).

**Red-first tests.**

- `server/adminBillingReviewOutbox.test.ts`: non-admins and anonymous callers get 403 on the new read without
  touching the database; admin gets 200 with exactly the summary counts; existing nine-field row assertions stay
  unchanged; no payload, subject, obligationKey or resolution text appears anywhere in the response.
- `server/billingReviewOutbox.migration0187.test.ts` (new): pin the hand-built event-key hash byte-for-byte against
  `billingReviewKey({ reason: "unsupported_plan", eventId })` under `BILLING_ENV=live` and
  `CHARGEBEE_LIVE_SITE=skipwait`; an isolated-MySQL test (opt-in `D067_ISOLATED_MYSQL_URL`, same guard as
  `server/billingReviewOutbox.mysql.test.ts:10`) seeds the duplicate `ev_16Bl2NVeO6l702cEJ` pair (activity-log key
  plus event-key row), applies `0187_one_obligation_per_event.sql`, and asserts the summary reads `tombstoned: 1`,
  `survivingOnEventKey: 1`, `candidatesRemaining: 0`, `duplicateLiveEventIds: 0`; running the SQL a second time
  leaves the summary and the row count unchanged.

**Live readback (acceptance).**

- Signed in through the admin-QA demo on production, read the new admin endpoint and record the four counts (plus
  the tombstoned event id(s)) with the served API sha in this packet's Status. If `candidatesRemaining > 0` or
  `duplicateLiveEventIds > 0`, record the finding and do not rewrite or re-run anything: the repair is a new
  reviewed migration. No data mutation, no migration re-run on production.

Read-only verification only: no money movement, ledger, balance, price or payment change; no schema, migration,
switch, environment key, dependency, login, identity, privacy or legal change. Merge current main normally;
`server/adminBillingReviewOutbox.ts` was last changed by PAY-billing-review-outbox-read (D-1090) — keep its
nine-field row contract unchanged.

## 10/10 precheck (D-437)

- **Truth (D-153):** the counts are read from rows, not inferred from a green deploy; a zero is a stated zero.
- **No data leak:** counts and Chargebee event ids only; never payload, envelope, subject, recipient, resolution
  body or obligation keys in a response.
- **No mutation:** read-only queries; a failing invariant is reported as a finding, never fixed by rewriting rows.
- **Any entry path:** one admin read for operator and admin-QA; 403 for everyone else; the existing admin read's
  loading/empty/error shapes stay as they are.

## Acceptance

- Red-first tests fail before the summary query and route exist and pass after; `pnpm check`, design-token audit,
  migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- The admin read is reached live as the admin-QA demo and the four counts are recorded in this packet with the
  served sha.
- No payload, subject, recipient, obligation key or resolution text in any response; no mutation, migration,
  switch, environment key, dependency, price or money change.

## Sources

- Issue #5399; D-1000000000000000000000000000000, D-1090, D-065, D-019, D-153, D-437, D-434, D-200, D-085, D-1244;
  `drizzle/deploy/0187_one_obligation_per_event.sql`; PR #5282 (`afaec7423`); `server/billingReviewOutbox.ts`;
  `server/adminBillingReviewOutbox.ts`; `scripts/verify-billing-review-schema.mjs`.

## Status

- MONEY-verify-0187-obligations: todo — registered by CEO review (D-1000000000000000000000000000000, session DeepSeek · 96d3) — 2026-12-31; supersedes the stale 25 Dec registration PR #5627 (D-1273, pre-D-1267 format).
- MONEY-verify-0187-obligations: in progress — DeepSeek · 685d — 2026-12-31 — branch agent/queue/money-verify-0187-obligations
- MONEY-verify-0187-obligations: in progress — DeepSeek · 685d — 2027-01-01 — PR #7720: `listBillingReview0187Summary` in `server/billingReviewOutbox.ts` (SQL aggregates `tombstoned`, `survivingOnEventKey`, `candidatesRemaining`, `duplicateLiveEventIds`, `tombstonedEventIds`; live/skipwait event-key literal pinned byte-for-byte to `billingReviewKey`) and admin-only `GET /api/admin/billing/review-outbox/0187-verification` (403 non-admin, `Cache-Control: private, no-store`, 503 DB unavailable) wired in `server/_core/index.ts`; red-first `server/adminBillingReviewOutbox.test.ts` 10/10 and `server/billingReviewOutbox.migration0187.test.ts` literal pin pass; opt-in `D067_ISOLATED_MYSQL_URL` test passed 2/2 on isolated MySQL 8.0.46 (`127.0.0.1:34879`: duplicate `ev_16Bl2NVeO6l702cEJ` pair → applies `0187_one_obligation_per_event.sql` → `tombstoned: 1`, `survivingOnEventKey: 1`, `candidatesRemaining: 0`, `duplicateLiveEventIds: 0`, `tombstonedEventIds: [ev_16Bl2NVeO6l702cEJ]`; second run unchanged); `pnpm check`, design-token audit, migration lint, deploy-trigger check, `pnpm build` pass; full local vitest 37,871 passed / 11 failed in 10 unrelated files (3 known macOS script tests + 7 files passing 192/192 serially); unverified: live admin-QA readback after deploy.
- MONEY-verify-0187-obligations: todo — verification re-sync, GPT-6 · 4605 — 2027-01-01 — build PR #7720 merged as `ae4b2cb58c`; exact-head CI [53027042486](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53027042486) passed on `d2b2e03936`. Production `/api/health/ready` at 2026-12-31T20:18:43+00:00 (UTC) served `9683ebdb8a2249b41038e9b2af068dfae974668c`, which does not contain `ae4b2cb58c` (ancestry check failed). Live acceptance is held until the summary is deployed: the authenticated admin-QA GET must still record all four counts, `tombstonedEventIds`, `generatedAt` and served API sha; none is inferred from CI or the isolated fixture. Existing Live QA modes do not call this endpoint. Row stays open on fresh carrier `agent/queue/money-verify-0187-obligations-20270101`; no rebuild or production SQL re-run.
