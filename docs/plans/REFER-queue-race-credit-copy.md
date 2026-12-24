# REFER-queue-race-credit-copy: the referrer queue's accept-race error says "Nothing was charged to your credits"

| Field | Value |
|---|---|
| Task / tier | `REFER-queue-race-credit-copy` / Tier 2 |
| Lane / branch | `refer-queue-race-credit-copy` / `agent/queue/refer-queue-race-credit-copy` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `70549e01b` (live web `bdce7acda`, live API `a9fe35884`), D-638 |

## Why

A referrer is never charged and never has credits (D-055: "Referrers stay unpaid by SkipWait;
no credits, passes, karma, money or perks for referring or for accepting asks"). User-facing
surfaces also use referral vocabulary only — no page says "credit(s)" (D-173, D-180; D-153
writing rule). The referrer queue's race error breaks both rules on the review/accept step.

When two verified employees open the same private request and one accepts a moment before the
other, the server answers `409 {"error":"This referral request is no longer available"}`
(`server/db.ts:3441`). `MyCompanyInbox.tsx:233` maps any message containing "no longer
available" to:

> Accept failed - Another employee accepted this request a moment earlier. Nothing was charged to your credits.

The same page's footer (`MyCompanyInbox.tsx:380`) says "Referrers are never charged." — the
race alert contradicts the page it appears on, tells the referrer they have credits, and uses
the retired internal word "credits" on a referrer surface. The test
`client/src/pages/myCompanyInbox.pendingStates.test.tsx:123` pins the wrong sentence.

Live evidence, 19 Dec 2026: the live web bundle `assets/MyCompanyInbox-B_iiLRV4.js` (web
`bdce7acdaf31af3c452577fda0f1c99e61671b46`) contains both "Nothing was charged to your credits"
and "Referrers are never charged". The live API is `a9fe35884e3b2ad9af6be93d81cb0a292bc3bc5f`.

What a referrer hits: they press Accept & connect on a request another employee just accepted,
and the alert says they were not charged credits — a money term that does not apply to them
and that the product retired from user-facing copy. The truthful message is that another
employee accepted the request a moment earlier and nothing was charged to them (referrers are
never charged).

## What to build (`owns`)

- **`client/src/pages/MyCompanyInbox.tsx`**: replace the race-error sentence with referrer-true
  copy that uses no money term, for example: `Accept failed - Another employee accepted this
  request a moment earlier. Nothing was charged to you.` Keep the "Accept failed" prefix, the
  race explanation and the queue-in-view behaviour unchanged.
- **`client/src/pages/myCompanyInbox.pendingStates.test.tsx`**: update the pinned race-copy
  assertion to the new sentence and add a guard that the referrer queue's race alert contains
  no "credit" word.
- **`docs/plans/REFER-queue-race-credit-copy.md`** and **`docs/plans/assignments.json`**: this
  packet and the row.

No other file changes. No server, schema, migration, route, API shape, switch, environment key,
dependency, price, money, login, identity, privacy or legal-text change.

## Proof

- Red-first: the updated `myCompanyInbox.pendingStates.test.tsx` fails on the old sentence and
  passes on the new one; the full focused file passes.
- `pnpm check`; the client component/route tests for the referrer queue; `pnpm build` for the
  bundle change; required exact-head CI green.
- Live readback after deploy: the live `MyCompanyInbox-*.js` chunk no longer contains
  "Nothing was charged to your credits" and still contains "Referrers are never charged".

## Never

- Do not change the accept flow, the two-step confirmation, the vouch choice, the server's
  409 message, or any other referrer copy.
- Do not add a money term or a "credit" word to a referrer surface.
- Do not weaken the race test: it must still prove the alert appears and the queue stays in view.

10/10 target: the referrer reads a true sentence with no money term they do not have, the
page's own "Referrers are never charged." line and the alert agree, and the race path still
keeps the queue in view.

## Status

- REFER-queue-race-credit-copy: done — 4406e84d6 — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 8260 — 2026-12-19 — branch agent/queue/refer-queue-race-credit-copy
