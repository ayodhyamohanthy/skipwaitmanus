# REFER-setup-dialog-capacity: the /referrer setup dialog promises a monthly capacity choice but only offers a Function select

| Field | Value |
|---|---|
| Task / tier | `REFER-setup-dialog-capacity` / Tier 2 |
| Lane / branch | `refer-setup-dialog-capacity` / `agent/queue/refer-setup-dialog-capacity` |
| Packet | `docs/plans/REFER-setup-dialog-capacity.md` |
| Checked | main `ce0968bf9`, D-945 |
| Depends on | none |

## Why

The `/referrer` page's "Set up as a referrer" dialog (`GoalSetupDialog`,
`client/src/pages/goal/referrer/GoalReferrer.tsx:141-223`) is the quick three-step setup for a
verified referrer. Its step 2 ("Choose your lane.") tells the referrer:

- `client/src/pages/goal/referrer/GoalReferrer.tsx:205-206` — heading "Choose your lane." and copy
  "Pick the kinds of roles you can assess and how many referral requests you want to receive."
- `client/src/pages/goal/referrer/GoalReferrer.tsx:207-209` — the step renders only a Function
  `<select>` (`WORK_FUNCTIONS`); there is no capacity control.
- `client/src/pages/goal/referrer/GoalReferrer.tsx:149-155` — the save mutation sends only
  `saveReferrerPreferences(fetchToken, { preferAreas: orderAreas(area, saved) })`; `finish`
  (`:169-173`) calls `save.mutate(settings.data.areas)`. `referralCapacity` is never sent.
- `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:121-134` and
  `client/src/components/referrer/capacitySettingsData.ts:13-14,27,58,69-73` — the full
  `/referrer-setup` wizard and the `/referrer?view=setup` capacity form both offer the 1–15 monthly
  capacity control (`CAPACITY_MIN`/`CAPACITY_MAX`, aria-label "Monthly referral capacity") and save
  `referralCapacity`; `saveReferrerPreferences` accepts `referralCapacity` in
  `ReferrerPreferencesPatch` (`client/src/components/referrer-home/referrerData.ts:53-60,73,170-172`).
- `client/src/pages/referrerGoal.test.tsx:169-180` — the dialog test clicks Finish and asserts the
  PUT body includes `"preferAreas"`; it never checks capacity.

What a referrer hits: a verified referrer opens "Set up as a referrer" on `/referrer`, reaches
"Choose your lane.", reads that they can choose how many referral requests they want to receive,
and finds only a Function select; pressing Finish saves the lane and leaves their monthly capacity
at whatever it was before (the default 3), so the dialog's promise is untrue (D-153) and the
referrer has to find `/referrer-setup` or `/referrer?view=setup` to change capacity.

No open row or pull request covers it: `REFER-setup-gate` (D-936, open PR #4117) gates
`/referrer-setup` on the referrer verdict; `REFER-password-signin-landing` (D-913) is the `/referrer`
dialog's password landing; `REFER-phone-referrer-home-link` (D-894) is the phone nav link;
`REFER-wall-link-gate` (D-935) and `REFER-find-candidates-gate` (D-933) are other referrer surfaces
(board and open PRs checked 21 Dec 2026).

## What to build (`owns`)

- **`client/src/pages/goal/referrer/GoalReferrer.tsx`**: in `GoalSetupDialog` add a `capacity`
  state (`useState<number | null>(null)`) and derive
  `const capacityValue = Math.min(CAPACITY_MAX, Math.max(CAPACITY_MIN, capacity ?? settings.data?.capacity ?? 3));`
  so the control shows the saved capacity once settings load and never overwrites a saved value
  with the default 3 before load. In step 2 render a labelled range input
  (`aria-label="Monthly referral capacity"`, `min={CAPACITY_MIN}`, `max={CAPACITY_MAX}`,
  `value={capacityValue}`, `onChange={event => setCapacity(Number(event.target.value))}`) with a
  visible line showing `{capacityValue} referral requests each month`; include
  `referralCapacity: capacityValue` in the `saveReferrerPreferences` PUT body beside `preferAreas`.
  Correct the step 2 copy to "Pick the main kind of role you can assess and how many referral
  requests you want to receive." Keep steps 0 and 1, the `/verify` link, the Finish behavior and the
  existing `preferAreas` contract unchanged.
- **`client/src/pages/referrerGoal.test.tsx`** (red first): a test that step 2 shows the "Monthly
  referral capacity" control, changing it to 7 and pressing Finish sends `referralCapacity: 7` in
  the `/api/referrer-preferences` PUT body alongside `preferAreas`; a test that a saved capacity
  other than 3 (for example 6) shows as 6 before any change, so the dialog never overwrites a saved
  value with the default; the existing "shows verification as done and saves the chosen lane
  through the real preferences contract" test stays green.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1295-REFER-setup-dialog-capacity.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any verified referrer on desktop or phone:** the quick setup dialog lets them choose the same
  1–15 monthly capacity the full setup offers, and the copy matches what the dialog does.
- **Truth:** the dialog no longer promises a capacity choice it does not offer; the saved value is
  the server's own `referralCapacity` field, and a saved capacity is shown as saved.
- **Keyboard and screen reader:** the range input has a label and shows its current value; the
  dialog's focus trap and Escape behavior stay unchanged.
- **Failure stays honest:** the existing save error and settings error messages stay as they are.
- **No new cost or risk:** one client control and one existing preferences field.

## Acceptance

- Red-first `client/src/pages/referrerGoal.test.tsx`; affected referrer suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green
  on the exact head (D-082).
- After deploy, a verified referrer on `/referrer` opens "Set up as a referrer", reaches "Choose
  your lane.", changes "Monthly referral capacity" and presses Finish; the PUT body carries the
  chosen `referralCapacity` and the saved value shows on `/referrer-setup` and `/referrer?view=setup`.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `ce0968bf9`):
  `client/src/pages/goal/referrer/GoalReferrer.tsx:141-223,226-275`;
  `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:121-134`;
  `client/src/components/referrer/capacitySettingsData.ts:13-14,27,58,69-73`;
  `client/src/components/referrer-home/referrerData.ts:53-60,73,170-172`;
  `client/src/pages/referrerGoal.test.tsx:169-180`.
- D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-setup-dialog-capacity: done — 3e9f37213 — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · b3af — 2026-12-21 — branch agent/queue/refer-setup-dialog-capacity. Built: the `/referrer` "Set up as a referrer" dialog step 2 now shows a labelled 1–15 "Monthly referral capacity" range (default 3, seeded from the saved `capacity` so a saved value shows before any change) with a "{N} referral requests each month" line, includes `referralCapacity` in the `saveReferrerPreferences` PUT beside `preferAreas`, and uses the corrected copy "Pick the main kind of role you can assess and how many referral requests you want to receive." Red-first `referrerGoal.test.tsx` (slider absent before the fix): changing to 7 and Finish sends `referralCapacity: 7` with `preferAreas`, a saved capacity of 6 shows and is sent as 6; `referrer.otp.test.tsx` body expectation updated; affected referrer suites 8 files 150/150; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` OK on the branch merged with main `baea85aeb`; required CI and live verified-referrer check pending.
