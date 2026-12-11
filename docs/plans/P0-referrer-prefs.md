# P0: saved referral preferences are asked for again (D-492)

**Owner report, Dec 9 2026:** "referral preferences are already saved but it is not saved. it is again asking user". The screenshot shows the referrer home for a referrer verified at a company. It has a "Your next step" block saying "Set your roles and monthly capacity so people can find the right referrer" with a black **Set referral preferences** button, and the figures 0 waiting, 0 expiring and **8 / 8** monthly capacity.

## What the code does

- **The save works.** "8 / 8" is the saved `profiles.referralCapacity`; the default would be 3 (`server/db.ts:6615`). GET and PUT `/api/referrer-preferences` read and write the same `profiles` row by `identity.account.id` (`server/profileRoutes.ts:118,144`, `server/db.ts:423-467`), and the wizard refreshes `["referrer-home"]` and `["referrer-setup"]` after saving (`GoalReferrerSetup.tsx:219`).
- **The home never checks for saved preferences.** `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:207-213` picks the next step in this order:
  1. at capacity: "Review open referrals"
  2. any waiting: "Open referral queue"
  3. paused: "Review referral settings"
  4. otherwise: "Set referral preferences"

  Step 4 is the fallback. So every verified referrer with nothing waiting is told to set preferences, whether or not they have. The screenshot is that case.
- **The setup page always starts over.** Referrer sign-in lands on `/referrer-setup` by default (`client/src/lib/referrerSignIn.ts:7`). `GoalReferrerSetup.tsx:81,205-220` opens the four-step wizard at step 1, "Which roles can you judge?", for every verified referrer. The fields are pre-filled, but a returning referrer is still walked through setup on every sign-in.
- **`/verify` always ends with "Set up referring"** (`client/src/pages/goal/verify/GoalVerify.tsx:254`), even though it already loads the preferences (:87).

## Row: `P0-referrer-prefs-prompt` (Tier 2, P0)

**Owns:**
- `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`
- `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx`
- `client/src/components/referrer-home/referrerData.ts`
- `client/src/pages/goal/verify/GoalVerify.tsx` (the finish step only)
- `client/src/pages/referrerHomeGoal.test.tsx` and any new focused test beside them
- this packet

1. **Reproduce first.** Add a failing page test: a verified referrer with saved areas, nothing waiting, not paused and not at capacity. Today it shows "Set referral preferences".
2. **One definition of "set up".** `deriveReferrerHome` (`referrerData.ts:313-344`) returns `hasPreferences`: true when the saved preferences have at least one area. Both save paths always write at least one.
3. **Home.** Show "Set referral preferences" only when `hasPreferences` is false. When it is true and nothing else applies, the next step tells the truth, for example "You're set up. We'll email you when a referral request for <Company> arrives." Add an "Edit referral settings" text link to `/referrer-setup`. There is still one black commit at most (D-150). When there is nothing to do, the block may have no black button.
4. **Setup page.** When `hasPreferences` is true, open on a summary: roles, levels, monthly capacity and paused or open, each as plain text. Include an **Edit** button that starts the wizard and a **Go to referrer home** link. A referrer without preferences still gets the wizard at step 1. Do not change the sign-in destination or anything in `referrerSignIn.ts`; the login rule pins stay untouched (D-030).
5. **`/verify` finish.** With saved preferences, the finish step links to the referrer home instead of "Set up referring".
6. **Loading and errors.** While preferences load, show neither prompt. If loading fails, show the existing retry state, never "Set referral preferences" (D-153: no untrue sentence).
7. **Proof:**
   - Focused Vitest for each state: no preferences, saved preferences, paused, waiting, at capacity, loading, and error.
   - `client/src/pages/loginRule.test.tsx` and `signIn.test.tsx` stay green.
   - Captures at 1280 and 390 of the home and the setup summary, signed in as the demo referrer with saved preferences.

No server, schema or money change.

Gauge for the fixed home: intent (knows they are set up) · win (no repeated wizard) · trust (no untrue next step) · return (the email promise is real under D-060).

## Status

P0-referrer-prefs-prompt: in progress — GPT-6.1 Sol · b642 — 2026-12-11 — takeover on `agent/queue/p0-referrer-prefs-prompt` from [claim checkpoint 9384c1129](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/9384c1129); runtime repair, tests, signed-in 1280/390 captures, required CI and canonical release remain unverified.
