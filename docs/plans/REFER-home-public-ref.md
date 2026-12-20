# REFER-home-public-ref: the referrer home waiting list shows a sequential Ref-<1000+id> instead of the server's HMAC public ref the queue shows

| Field | Value |
|---|---|
| Task / tier | `REFER-home-public-ref` / Tier 2 |
| Lane / branch | `refer-home-public-ref` / `agent/queue/refer-home-public-ref` |
| Packet | `docs/plans/REFER-home-public-ref.md` |
| Checked | main `583ae51dd`, D-879 |
| Depends on | none |

## Why

The referrer home's "Referral requests waiting for your review" list shows a sequential
`Ref-<1000+id>` (e.g. `Ref-1031` for request 31), while the referral queue's detail pane shows the
server's HMAC public ref `R-XXXXX` (e.g. `R-8F3K2`) for the same request.

- `server/privateReferralRoutes.ts:1630` — `loadInbox` adds `publicRef: publicAskRef(id)` to every
  inbox row (the same helper feeds `/api/company-referrals/inbox` and the home bundle's `inboxNew`).
- `server/askRef.ts:5,17` — `publicAskRef` returns the HMAC `R-XXXXX` ref: "Referrers quote this
  instead of the sequential database id, which leaks volume and ordering."
- `client/src/pages/MyCompanyInbox.tsx:58,485` — the queue reads `item.publicRef` and the preview's
  `publicRef` and renders it as the detail pane's ref (`refId={preview?.publicRef ?? item.publicRef}`).
- `client/src/components/referrer-home/referrerData.ts:29-48` — `inboxRowSchema` has no `publicRef`
  field, so Zod strips the server's ref from the home payload.
- `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:107` — the waiting row computes
  `Ref-<GoalNum>{1000 + item.id}</GoalNum>` instead of showing the server's ref.
- `client/src/pages/referrerHomeGoal.test.tsx:172,399,405,407-408,422,426-427` — pins `Ref-1031`
  for id 31.
- `design/goal-ui/pick/referral-queue.html` — the approved comp uses `R-8F3K2`.
- `docs/KIT_V4_AUDIT.md:224` — the kit audit already flagged the `Ref-####` suffix ("Drop the
  Ref-#### suffix from RequestRow").

What a referrer hits: on `/referrer-home` the waiting list shows `Ref-1031`; opening the same
request in `/queue` shows `R-XXXXX`. A referrer quoting the home's ref to the seeker or support
gives a number the product never uses, and the sequential id leaks volume and ordering.

The signed-out `/referrer-home` shows the sign-in state (live read 20 Dec 2026, web `6c6d5c739`),
so the signed-in waiting row is evidenced by the code and the component tests above.

No open row or pull request covers it: `REFER-home-share-profile-link` (D-871, PR #3988) is the
empty-state share link, `REFER-review-link-dead-end` (D-637, PR #3474) is the email review link,
`REFER-conversation-back-link` (D-853) is the conversation back link, and the other open referrer
rows cover other surfaces (board and open PRs checked 20 Dec 2026).

## What to build (`owns`)

- **`client/src/components/referrer-home/referrerData.ts`**: add an optional `publicRef` string to
  `inboxRowSchema` (e.g. `publicRef: z.string().regex(/^R-[0-9A-HJKMNP-TV-Z]{5}$/).optional()`, or
  `z.string().min(1).optional()`), so the server's `publicRef` survives the edge parse; keep it
  optional so an older server that omits it still parses.
- **`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:107`**: render the server's
  `item.publicRef` in the `goal-referrer-row-ref` span and omit the ref entirely when it is absent —
  never compute `1000 + item.id` or show a sequential id. Keep the ref first in the metadata line
  and visible at 390 (the R2 layout assertions).
- **`client/src/pages/referrerHomeGoal.test.tsx`** (red first): add `publicRef` to the `ask()`
  fixture (e.g. `publicRef: "R-8F3K2"` for id 31) and update the R2 assertions from `Ref-1031` to
  the server's `publicRef`; add a case where `publicRef` is absent and the row shows no sequential
  ref.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Keep every other home row field, link, countdown, empty state and copy unchanged. No server, API
shape, schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer:** the home and the queue show the same public ref for the same request; a
  referrer can quote one ref everywhere.
- **Truth:** the ref is the server's own `publicRef`; no sequential id is shown or derived.
- **Privacy:** no sequential id leaks volume or ordering.
- **Failure stays honest:** an older server without `publicRef` shows no ref rather than a made-up
  one; loading, empty and error states stay unchanged.
- **No new cost or risk:** client-only parse and render; no provider, dependency, table, key or
  paid service.

## Acceptance

- Red-first `client/src/pages/referrerHomeGoal.test.tsx`; affected referrer-home suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, a signed-in referrer home readback shows the server's `R-XXXXX` ref in the waiting
  row matching the queue detail pane; 1280/390 captures.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 20 Dec 2026 (main `583ae51dd`): `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:107`;
  `client/src/components/referrer-home/referrerData.ts:29-48`; `server/privateReferralRoutes.ts:1630,2028`;
  `server/askRef.ts:5,17`; `client/src/pages/MyCompanyInbox.tsx:58,485`;
  `client/src/pages/referrerHomeGoal.test.tsx:172,399,405,407-408,422,426-427`;
  `design/goal-ui/pick/referral-queue.html`; `docs/KIT_V4_AUDIT.md:224`.
- D-089, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-home-public-ref: done — 0b30edfbd — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · be52 — 2026-12-20 — branch agent/queue/refer-home-public-ref. `inboxRowSchema` now parses optional `publicRef` and `GoalReferrerHome` renders it first in `goal-referrer-row-ref` (omitting the ref when absent, never `1000 + item.id`); red-first `referrerHomeGoal.test.tsx` plus the same-row pin `referrerHome.test.tsx` updated, 62/62 focused pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green; full local vitest 27228 passed / 70 skipped / 7 failed (3 known macOS host git-hook/path script tests, red-main supplyReward clock test fixed by PR #4009, 2 load flakes that pass alone); exact-head CI and the signed-in live readback follow deploy.
