# REFER-verify-result-hidden-copy: the `/verify` verified-result panel says "Your name and address stay hidden until you accept one", but the seeker sees the name and title after acceptance and the work email never appears

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-13000000.md) · row `docs/plans/rows/13000000-REFER-verify-result-hidden-copy.json` · branch `agent/queue/refer-verify-result-hidden-copy`.

**Human:** a referrer who has just confirmed their work email at `/verify` reads "People whose referral requests you review see a verified badge at {company.name}. Your name and address stay hidden until you accept one." The first sentence is true; the second says the name and address are hidden only until acceptance, which implies the seeker is shown the address afterwards and says nothing of the name-and-title reveal. In fact the seeker sees the referrer's name and title after acceptance, the work email never appears to seekers, and the product's own guide FAQ says so. The copy must state that boundary plainly, as D-7000000 is doing on the sign-in door and `/refer`.

## Evidence (31 Dec 2026; origin/main `7f015d3b25`; live API `eda94951fa`, web `eda94951fa`)

- **The copy on the verified-result panel.** `client/src/pages/goal/verify/GoalVerify.tsx:186` (inside `VerifiedResult`, rendered after the work-email code confirms the company at `:414`) reads: `"People whose referral requests you review see a verified badge at {company.name}. Your name and address stay hidden until you accept one."` It is not a shared constant and no other page repeats the phrase (`grep` over `client/src`, `shared/` and `docs/` finds it only at `:186`); `client/src/pages/goal/verify/verifyGoal.test.tsx` has no pin on it.
- **What the product actually shows the seeker after acceptance.** `server/db.ts:4485` defines `REFERRER_REVEALED_STATUSES = ["approved", "intro_made", "interview", "offer", "closed"]`; `:4505` collects those referrer ids and `:4522` returns `referrerName` and `referrerTitle` on the seeker's own request rows for those statuses (not for `pending` or `declined`). `client/src/pages/ReferralConversation.tsx:198` builds `seekerSeesReferrer` from `request.referrerName`/`request.referrerTitle` when `isAccepted(request)` and passes it at `:210`; `client/src/pages/conversation/SeekerConversation.tsx:205-207` renders `"Your referrer <name>"` and `:225` greets the referrer by first name. No seeker-facing payload carries the referrer's work email (the only `referrerEmail` reads in `server/` are the admin ledger, `atsEmployerSubmit.ts` and `atsReferralProof.ts`); the accept step promises only names: `"You'll both see names, and you'll get the resume."` (`client/src/pages/conversation/ReferrerConversation.tsx:353`; `client/src/pages/MyCompanyInbox.tsx:777`). D-035 keeps `declined` outside the revealed set.
- **The product's own guide states the rule correctly.** `client/src/content/guides.ts:472` — "Will a seeker see my name?" — answers: "Not before you accept. Until then your name and work email stay hidden from the seeker. After you accept, the seeker sees your name and title so they know who is referring them." D-9900 records the same rule for the `/for-employees` FAQ ("name and title shown only after accept; work email never shown").
- **Live readback, 31 Dec 2026 (`https://skipwait.me`, API `eda94951fa8b11dde9d1d72426732c5a40d66cf4`, web `eda94951fa8b11dde9d1d72426732c5a40d66cf4`, builtAt `2026-12-30T21:11:14.498Z`).** Playwright at 1280 × 900 and 390 × 844: `GET /verify` answers 200 with the signed-out gate ("Refer someone at your company."), no console/page errors, no dead actions; the deferred verification chunk `assets/Verify-CJwMvj_H.js` (loaded on `/verify`, fetched and searched by Playwright) contains the exact sentence `stay hidden until you accept one`. The verified-result panel itself renders only after a work-email code confirms the company, so the panel is proven from the deployed chunk and main's source, not from a signed-in probe.
- **Not covered** (31 Dec 2026, origin/main `7f015d3b25`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): D-7000000 (`REFER-name-visibility-copy`, open row) owns `shared/referDoorContent.ts`, `client/src/pages/MyCompanyInbox.tsx`, `docs/TRUST.md` and `client/src/pages/goal/sign-in/referrerFears.test.tsx` only and does not name `GoalVerify.tsx`; D-1022 (`REFER-verify-gate-copy`) owns `client/src/pages/goal/referrer/GoalReferrer.tsx`'s verify gate; the rows that list `GoalVerify` in their `owns` (`AUTH-referrer-passkey-surfaces`, `PERF-referrer-routes-lcp`, `REFER-home-verify-inline-targets`, `REFER-home-reverify-context`, `REFER-verify-gate-return`, `REFER-colleague-invite-header-return`, `REFER-fears-signin`, `REFER-claimed-review-load-error`, `REFER-request-verify-return`, `REFER-colleague-invite-signed-out`) are all `done`; no open pull request touches `GoalVerify.tsx` or `verifyGoal.test.tsx`; no decision or packet mentions "name and address".

## What to build (`owns`)

`client/src/pages/goal/verify/GoalVerify.tsx`, `client/src/pages/goal/verify/verifyGoal.test.tsx`, this packet and its row file.

1. **`client/src/pages/goal/verify/GoalVerify.tsx:186`** — replace the sentence, keeping the rest of `VerifiedResult` and the panel unchanged:
   - old: `People whose referral requests you review see a verified badge at {company.name}. Your name and address stay hidden until you accept one.`
   - new: `People whose referral requests you review see a verified badge at {company.name}. Your work email stays hidden from seekers; they see your name and title only after you accept one.`
2. **`client/src/pages/goal/verify/verifyGoal.test.tsx`** — add a red-first test on the verified-result panel: it renders the qualified sentence (work email stays hidden from seekers; `name and title only after you accept`) and carries neither `/name and address/i` nor the unqualified `/stay hidden until you accept one/i`. Red first: the new assertion fails on current main and passes after the change.
3. This packet and its row file.

**Not in scope:** `shared/referDoorContent.ts`, `client/src/pages/MyCompanyInbox.tsx`, `docs/TRUST.md` and `client/src/pages/goal/sign-in/referrerFears.test.tsx` (open row `REFER-name-visibility-copy`, D-7000000), `client/src/pages/goal/referrer/GoalReferrer.tsx` (D-1022), `client/src/content/guides.ts` (already accurate), the `/verify` flow, fields, layout, `ReferrerPasskeySignInLink` or handlers, the `server/db.ts` reveal rule, server/API logic, schema, migration, switches, environment keys, dependencies, prices, money, login rule, identity, privacy text, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the panel states the product's actual boundary: the work email never appears to seekers; the name and title appear only after acceptance (`guides.ts:472`, `server/db.ts:4485,4522`).
- **Any visitor:** the sentence is plain text in the verified-result panel (prerendered and hydrated); no new control, step or field, at 1280 and 390.
- **Privacy and trust:** the newly verified referrer is told what the seeker will see, at the moment the badge is promised; the employer-sees line and five rules are untouched.
- **Empty, error, offline:** copy-only change; no new state or request.
- **No new cost or risk:** one sentence and one test pin; no runtime, data, money or provider change.

## Acceptance

- Red-first `client/src/pages/goal/verify/verifyGoal.test.tsx` fails on current main and passes after; the rest of `verifyGoal.test.tsx` and `client/src/pages/goal/verify/verifyRetirement.test.ts` stay green; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; required CI on the exact head (D-082).
- Live readback once released: the deployed `/verify` chunk carries the new qualified sentence and no "name and address"; `GET /verify` stays 200 at 1280 and 390 with no console/page error.
- No change to the `/verify` flow, fields, layout, handlers, the reveal rule, server/API logic, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy text, legal text or ranking order.

## Sources

- Code on origin/main `7f015d3b25`: `client/src/pages/goal/verify/GoalVerify.tsx:186,414`; `client/src/pages/goal/verify/verifyGoal.test.tsx`; `server/db.ts:4485,4505,4522`; `client/src/pages/ReferralConversation.tsx:198,210`; `client/src/pages/conversation/SeekerConversation.tsx:205-207,225`; `client/src/pages/conversation/ReferrerConversation.tsx:353`; `client/src/pages/MyCompanyInbox.tsx:777`; `client/src/content/guides.ts:472`.
- Live probes, 31 Dec 2026: `https://skipwait.me/api/health/ready` commit `eda94951fa8b11dde9d1d72426732c5a40d66cf4`; `/build-info.json` targetSha `eda94951fa8b11dde9d1d72426732c5a40d66cf4`, builtAt `2026-12-30T21:11:14.498Z`; Playwright on `/verify` at 1280 × 900 and 390 × 844; deployed chunk `assets/Verify-CJwMvj_H.js` contains `stay hidden until you accept one`.
- Decisions: D-7000000, D-1022, D-511, D-9900, D-035, D-019(e), D-012(3), D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-verify-result-hidden-copy: todo — registered by CEO review (D-085, D-515 stand-in, referrer journey: sign-in, review, accept on desktop and phone), 31 Dec 2026, origin/main `7f015d3b25e0c4b54cb0703ea714ca0c5ca0ef13`; live API/web `eda94951fa8b11dde9d1d72426732c5a40d66cf4` (builtAt `2026-12-30T21:11:14.498Z`).
- REFER-verify-result-hidden-copy: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · dd9e — 2026-12-31 — branch agent/queue/refer-verify-result-hidden-copy
