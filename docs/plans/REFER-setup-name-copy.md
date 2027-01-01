# REFER-setup-name-copy: the referrer setup dialog says "Seekers see the company, not who refers." above "Identity shown after acceptance"

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-900000000000000000000000.md) · row `docs/plans/rows/900000000000000000000000-REFER-setup-name-copy.json` · branch `agent/queue/refer-setup-name-copy` · no dependencies.

**Human:** a signed-in referrer opens "Set up as a referrer" on `/referrer` (desktop or phone). Step 1 of 3, "Your private profile.", tells them "Your name is not listed publicly. Seekers see the company, not who refers." — and the card directly below it says "Identity shown after acceptance." Both cannot be true. The seeker does see the referrer's name and title once a request is accepted; the setup dialog is the first screen asking the referrer to hand over their work email and capacity, so this is the trust moment where the sentence is wrong.

## Evidence (31 Dec 2026; origin/main `0c521b81ee19c8636df22681ba47ccc6c7c86d2c`; code read)

- **The sentence and its contradiction on the same step.** `client/src/pages/goal/referrer/GoalReferrer.tsx:213-215` (`GoalSetupDialog`, step 1 of 3): heading `:213` "Your private profile."; paragraph `:214` "Your name is not listed publicly. Seekers see the company, not who refers."; card `:215` "Verified person inside · Identity shown after acceptance." The dialog is opened by the signed-in "Set up as a referrer" button at `:620` and by `/referrer?view=setup` (`:79`).
- **The same page states the qualified boundary elsewhere.** `:116` "Your identity stays private · Revealed only after you accept."; `:615` "keep your identity private until you accept."
- **What the product actually does.** `server/db.ts:4530` `REFERRER_REVEALED_STATUSES = ["approved", "intro_made", "interview", "offer", "closed"]`; `:4550` collects those referrer ids and `:4567` returns `referrerName` and `referrerTitle` to the seeker for exactly those statuses. The work email never appears to seekers.
- **The sibling surfaces already say it correctly.** `client/src/pages/goal/verify/GoalVerify.tsx:186`: "Your work email stays hidden from seekers; they see your name and title only after you accept one." `shared/referDoorContent.ts:50` (D-7000000) and `client/src/content/guides.ts` state the same boundary. D-100000000000000000000 (`REFER-coverage-invite-name-copy`, same focus) fixes the coverage-invite banner's "Your name and work email stay private." for the same reason.
- **Tests.** `client/src/pages/referrerGoal.test.tsx:117-253` opens the setup dialog (via "Set up as a referrer") and asserts its steps; `client/src/components/goal/customDialogBack.test.tsx:75-92` also opens it. No test pins the sentence or its contradiction (`client/src` searched for "Seekers see the company", "not who refers", "not listed publicly": only `GoalReferrer.tsx:214`).
- **Not covered** (31 Dec 2026, origin/main `0c521b81ee`; `docs/plans/rows/`, `docs/plans/`, `docs/decisions/` and every open pull request's files read): `REFER-coverage-invite-name-copy` (D-100000000000000000000) names this setup-dialog sentence in its own "Not in scope" and touches `CoverageInviteBanner.tsx` and three test files only; `REFER-otp-landing-repeat` (row 1441, `todo`, `needsAccess: testmail-inbox`) owns `GoalReferrer.tsx` for a different change (one-shot post-sign-in landing) and does not name this copy; `REFER-setup-dialog-capacity`, `REFER-setup-dialog-gate`, `REFER-setup-dialog-settings-error` are done and own other setup-dialog behaviour; no open pull request touches `GoalReferrer.tsx`; no row, packet or decision names "Seekers see the company, not who refers."
- **Shared-file overlap declared (D-314).** `REFER-otp-landing-repeat` (row 1441) also owns `client/src/pages/goal/referrer/GoalReferrer.tsx`. This row changes only the step-0 sentence at `:214` and adds pins in `client/src/pages/referrerGoal.test.tsx`; either may land first; re-read the current sentence before editing.

## What to build (`owns`)

`client/src/pages/goal/referrer/GoalReferrer.tsx`, `client/src/pages/referrerGoal.test.tsx`, this packet and its row file.

1. **`GoalReferrer.tsx:214`** — replace only the sentence "Your name is not listed publicly. Seekers see the company, not who refers." with the truthful boundary, for example: "Your name is not listed publicly. Seekers see your name and title only after you accept; your work email never appears to them." Keep the heading "Your private profile.", the card at `:215`, every other setup step and every other line of the page unchanged.
2. **`client/src/pages/referrerGoal.test.tsx`** (red first) — open the setup dialog and assert step 0 carries the after-accept boundary (`/name and title only after you accept/i` or the chosen wording) and carries neither `/Seekers see the company, not who refers/i` nor `/not who refers/i`; keep every existing setup-dialog test green.
3. This packet and its row file.

**Not in scope:** `server/db.ts` and the reveal rule, `shared/referDoorContent.ts`, `CoverageInviteBanner.tsx`, `GoalVerify.tsx`, `client/src/content/guides.ts`, `MyCompanyInbox.tsx`, every other setup-dialog step, server/API logic, schema, migration, switches, environment keys, dependencies, prices, money, login rule, identity, privacy text, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any referrer on desk and phone:** the first setup step states the same boundary as `/verify` and the overview, on the same screen that asks for their work email; the rest of the dialog is unchanged.
- **Truth (D-153):** "Seekers see the company, not who refers." is gone; the sentence matches the reveal rule (`server/db.ts:4530,4550,4567`) and the card beside it.
- **Privacy:** no new data; the sentence now matches what is actually revealed and when.
- **No new cost or risk:** one copy string and its test pins; no behaviour change.

## Acceptance

Red-first pins fail on current main and pass after; `client/src/pages/referrerGoal.test.tsx` and `client/src/components/goal/customDialogBack.test.tsx` stay green; `pnpm check` and required CI on the exact head pass (D-082). Diff limited to the `owns` list.

## Sources

- Code on origin/main `0c521b81ee`: `client/src/pages/goal/referrer/GoalReferrer.tsx:79,116,213-215,615,620`; `client/src/pages/goal/verify/GoalVerify.tsx:186`; `server/db.ts:4530,4550,4567`; `shared/referDoorContent.ts:50`; `client/src/components/referrer/CoverageInviteBanner.tsx:23`.
- Tests: `client/src/pages/referrerGoal.test.tsx:117-253`; `client/src/components/goal/customDialogBack.test.tsx:75-92`.
- Decisions and rows: D-900000000000000000000000, D-100000000000000000000, D-13000000, D-7000000, D-153, D-437, D-434, D-200, D-085, D-515, D-314; row 1441 `REFER-otp-landing-repeat`.

## Status

- REFER-setup-name-copy: todo — registered by CEO review (D-085, D-515 stand-in — referrer journey: sign-in, review, accept on desktop and phone), 31 Dec 2026, origin/main `0c521b81ee`, session DeepSeek · 5201.
- REFER-setup-name-copy: in progress — DeepSeek V4.1 Flash 1214 · 4848 — 2026-12-31 — branch agent/queue/refer-setup-name-copy
- REFER-setup-name-copy: done — fc566260e9 — DeepSeek V4.1 Flash 1214 · 4848 — 2026-12-31 — branch agent/queue/refer-setup-name-copy. `client/src/pages/goal/referrer/GoalReferrer.tsx:214` now reads "Your name is not listed publicly. Seekers see your name and title only after you accept; your work email never appears to them." — matches the reveal rule (`server/db.ts:4530,4550,4567`), the card beside it ("Identity shown after acceptance") and `/verify` (`GoalVerify.tsx:186`); heading, card and every other setup step unchanged. Red-first pin in `client/src/pages/referrerGoal.test.tsx` failed at `4cad676c4a` (missing after-accept boundary) and passes at `fc566260e9`; `referrerGoal.test.tsx` 44/44 and `customDialogBack.test.tsx` 4/4 green; `pnpm check`, `pnpm build`, token audit, migration lint and deploy-trigger check pass.
