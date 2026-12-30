# HELP-open-slots-no-expiry: the live /help open-requests answer still says an expired referral request frees its slot, contradicting the no-expiry rule

Registered by CEO review D-550000 (D-085, D-515 stand-in, seeker journey: search, request, pay), 30 Dec 2026,
origin/main `95fdc460ba`, live web `2ea89988bb`, API `fbcb4b8640`. Tier 2, `syncedTo: D-550000`, `dependsOn: []`.

**Human:** a job seeker on `/help` checks how many referral requests they can have open and reads "An
answered, withdrawn or expired referral request frees its slot." — then the very next answer says a request
does not expire. Under D-174/D-193/D-411 nothing expires; a visible unanswered ask keeps its slot until it
is answered or withdrawn. The stale word sends a seeker to wait for an expiry that never comes.

## Evidence, 30 Dec 2026

- **The rule (D-174, D-193, D-411).** D-174 (owner, 23 Oct 2026) suspended the ask death clocks for launch;
  `shared/askNoExpiry.ts:15` sets `ASK_NO_EXPIRY_ENABLED = true` (code constant, coupled to
  `ASK_RECONFIRM_ENABLED` by D-193 (5)); `server/planGates.ts:43-64` builds the open-slot condition from it
  with no age windows when the flag is true, so a pending ask that has reached a referrer keeps its slot
  until answered or withdrawn (`:45-48` comment). `docs/plans/D-174-expiry-clock-removal.md` records that an
  unclaimed visible ask keeps its open-request slot because it no longer expires.
- **Live readback (30 Dec 2026, live web `2ea89988bb` — `/build-info.json` targetSha
  `2ea89988bb85d6d7d17bd0bc17c0374c1bd44070`, built 08:12:49Z; API `fbcb4b8640`, `/api/health/ready`
  commitSha `fbcb4b8640792c2b63233b5e234c82a952d13fba`):**
  cache-busted `GET https://skipwait.me/help` serves, back to back:
  - "How many referral requests can I have open? Free: 3 at a time. An answered, withdrawn or expired
    referral request frees its slot."
  - "Does my referral request expire? No. It stays open until a verified employee answers it or you
    withdraw it. Withdrawing before someone picks it up returns the charge."
  `scripts/prerender-public-pages.tsx:393` prerenders `HELP_ANSWERS`, so the stale sentence is in the HTML
  served without JavaScript (D-443).
- **Code positions (`origin/main` `95fdc460ba`).** `client/src/pages/goal/support/supportContent.ts:36`
  hardcodes the open-requests answer with "or expired", while `:38-41` gates the expiry Q&A on
  `ASK_NO_EXPIRY_ENABLED` (imported at `:23`); `FREE_PLAN.openRequests` is 3 (`shared/planCatalog.ts:125`).
  `shared/openAskSlots.ts:2-8` still describes the pre-no-expiry rule in a comment, but no rendered copy
  reads it.
- **Tests today:** `client/src/pages/goal/support/supportGoal.test.tsx:119-120` asserts only
  `/^Free: 3 at a time\./`; `client/src/pages/trustCluster.test.tsx:7-10` mocks `ASK_NO_EXPIRY_ENABLED:
  false` and asserts the same prefix (`:61-63`). Nothing pins the rest of the open-requests sentence.

## What to build (`owns`)

`client/src/pages/goal/support/supportContent.ts`, `client/src/pages/goal/support/supportGoal.test.tsx`,
this packet and its row file.

- **`client/src/pages/goal/support/supportContent.ts:36`:** state the open-requests answer from the same
  `ASK_NO_EXPIRY_ENABLED` binding the next answer reads. Add a small exported helper in the same file, e.g.
  `export function openRequestsAnswer(noExpiry: boolean = ASK_NO_EXPIRY_ENABLED): string` returning
  `Free: ${FREE_PLAN.openRequests} at a time. ` plus `An answered or withdrawn referral request frees its
  slot.` while the flag is true, and today's `An answered, withdrawn or expired referral request frees its
  slot.` while it is false; line 36 renders `openRequestsAnswer()`. Keep the category, question and
  "Free: N at a time." prefix; with the flag false the answer is byte-identical to today's.
- **Red-first pins in `client/src/pages/goal/support/supportGoal.test.tsx`:** `openRequestsAnswer()` (true
  on main) contains "An answered or withdrawn referral request frees its slot." and matches no
  `/expired|expire/i`; `openRequestsAnswer(false)` returns today's sentence; the rendered `/help` answer
  for "How many referral requests can I have open?" carries the no-expiry sentence and no "expired".
  Keep the existing prefix assertion and every other pin green.

## Red-first test (fails before the change)

- The new `supportGoal.test.tsx` cases fail on today's `supportContent.ts` (the answer contains
  "expired" and no helper exists); they pass after the change, and the false branch proves the rollback
  copy stays byte-identical.

## 10/10 precheck (D-437)

- **Truth (D-153):** the open-requests answer agrees with the next answer and the server's
  `ASK_NO_EXPIRY_ENABLED` slot rule; with the flag off nothing changes.
- **Any device and reader:** copy-only in an existing FAQ answer; the prerendered `/help` HTML carries the
  corrected sentence at 320, 390 and 1280; no layout or control change.
- **Accessibility and SEO:** the FAQ question, category and prerendered snapshot shape are unchanged.

## Acceptance

- The red-first pins fail before and pass after; `client/src/pages/goal/support/supportGoal.test.tsx`,
  `client/src/pages/trustCluster.test.tsx` and `scripts/prerenderPublicPages.test.ts` are green;
  `pnpm check` and required CI on the exact head pass (D-082).
- Live readback after release: `GET https://skipwait.me/help` answers "How many referral requests can I
  have open?" without the word "expired" and says "An answered or withdrawn referral request frees its
  slot."

## Out of scope

Support line 63 (the account-deletion answer, owned by row `2411-PRIVACY-self-serve-account-deletion`,
owner), `shared/openAskSlots.ts`, `client/src/components/plans/planCatalog.ts:188` (legacy `planFaqs()`,
owned by open row `150000-MONEY-free-card-claims`), `client/src/pages/Plans.tsx`,
`scripts/prerender-public-pages.tsx`, prices, plan contents, money rules, legal text, login, identity,
privacy, routes, API, server behaviour, schema, migrations, switches, environment keys, dependencies and
ranking order. The shared file `client/src/pages/goal/support/supportContent.ts` is also owned by the
owner-parked row `2411` for line 63; this row touches only line 36 and a helper beside it.

## Status

- HELP-open-slots-no-expiry: in progress — DeepSeek · 6ea2 — 2026-12-30 — branch agent/queue/help-open-slots-no-expiry.
- HELP-open-slots-no-expiry: verify — DeepSeek · 86e8 — 2026-12-30 — branch agent/architect/help-open-slots-no-expiry (verification re-sync, D-986; fresh carrier agent/queue/help-open-slots-no-expiry-20261230, D-1209). Merged code verified on main `0e1896f20c` (PR #7135, head `6f16282e5e`, pull-request CI run 52717410399 green with the journeys executed): `client/src/pages/goal/support/supportContent.ts` adds `openRequestsAnswer(noExpiry: boolean = ASK_NO_EXPIRY_ENABLED)` returning `Free: 3 at a time. An answered or withdrawn referral request frees its slot.` while the flag is true and the byte-identical `An answered, withdrawn or expired referral request frees its slot.` while false, rendered at the "How many referral requests can I have open?" answer; `client/src/pages/goal/support/supportGoal.test.tsx` pins both branches and the rendered /help answer (`answered or withdrawn`, no `/expired/i`); `vitest run supportGoal.test.tsx trustCluster.test.tsx prerenderPublicPages.test.ts` 118/118 passed. Live readback NOT passed: live API and web `9efdcecad0` (web `/build-info.json` builtAt 09:21:49Z) predate `0e1896f20c`, so cache-busted `GET https://skipwait.me/help` still serves "An answered, withdrawn or expired referral request frees its slot."; the deploy resolver still targets `9efdcecad0` because `0e1896f20c`'s own push CI failed on the pre-existing `server/adminReferralApproval.test.ts` pin (fixed on main by PR #7136 `d5fe7d8270`) and main CI at `57f959d4e6`/`70cb9aaa0b` failed on `scripts/decisionIdAssign.test.ts` (`docs/decisions/D-PENDING-d222-supersedes-d467.md` on main). Remaining leg: once main CI is green and a deploy ships a commit containing `0e1896f20c`, re-probe `GET https://skipwait.me/help` (expect "An answered or withdrawn referral request frees its slot." and no "expired") and mark done — <sha>; no other row owns the leg and nothing waits on the owner.
- HELP-open-slots-no-expiry: done — 0fa5dc3d9b — DeepSeek · 86e8 — 2026-12-30 — verification re-sync (D-986) of PR #7135 (merge `0e1896f20c`, head `6f16282e5e`, pull-request CI run 52717410399 green with the journeys executed): merged code verified — `openRequestsAnswer(noExpiry = ASK_NO_EXPIRY_ENABLED)` in `client/src/pages/goal/support/supportContent.ts` returns `Free: 3 at a time. An answered or withdrawn referral request frees its slot.` while the flag is true and the byte-identical old sentence while false, rendered at the "How many referral requests can I have open?" answer; `client/src/pages/goal/support/supportGoal.test.tsx` pins both branches, the rendered /help answer and no `/expired/i`; `vitest run supportGoal.test.tsx trustCluster.test.tsx prerenderPublicPages.test.ts` 118/118 passed. Live readback PASSED on live API and web `0fa5dc3d9b` (`/api/health/ready` commitSha, web `/build-info.json` targetSha and the `/help` `git-commit` meta are all `0fa5dc3d9b659a5b9ae1c8ac4d52e5ecdb26bdee`, built 10:29:04Z; it contains `0e1896f20c`): cache-busted `GET https://skipwait.me/help` answers "How many referral requests can I have open?" with "Free: 3 at a time. An answered or withdrawn referral request frees its slot." (the stale "An answered, withdrawn or expired referral request frees its slot." is absent), beside "Does my referral request expire? No. It stays open until a verified employee answers it or you withdraw it. Withdrawing before someone picks it up returns the charge." (the two "expired" words left on the page are the unrelated refund-balance answers). PR #7149 (merge `cb71edc32d`) recorded the pending verification and fresh carrier before this deploy. No runtime, test, contract, price, money, login, identity, privacy, legal or ranking change in this re-sync.
