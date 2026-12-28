# REFER-inbox-home-stepup capture proof (D-901, D-057, D-153)

The in-session work-email step-up is now rendered on the two signed-in referrer review surfaces for a
personal-login session (`code_required`):

- **`/inbox`** (`client/src/pages/goal/inbox/GoalInbox.tsx`): renders `GoalWorkEmailStepUp` above the
  page content for `access.status === "code_required"` and skips the seeker next-step block ("Find a
  referrer"), while the seeker side stays available; the Referring side and its filter stay hidden
  until the code is confirmed, then open in place.
- **`/referrer-home`** (`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx` and
  `client/src/components/referrer-home/referrerData.ts`): `fetchReferrerHome` carries
  `codeRequired` from the access verdict without touching the gated inbox reads, and the page renders
  `GoalWorkEmailStepUp` in place of the load error and its unreachable "Try again"; the home re-reads
  and opens in place after the code is confirmed.

Fictional account and data only; every `/api` call is answered over loopback by `capture.mjs`
(no real account, database or message).
Reproduce: `pnpm build && node design/goal-ui/captures/refer-inbox-home-stepup/capture.mjs`.

| State | 1280 | 390 | Checks |
|---|---|---|---|
| `/inbox` as a verified referrer in a personal-login session | `inbox-stepup-1280.png` | `inbox-stepup-390.png` | Step-up "Confirm you still work at Wipro with a code to your work email." and "Send code" visible; no "Find a referrer" link; no Referring filter before the code; scrollWidth = clientWidth |
| `/referrer-home` as the same session | `referrer-home-stepup-1280.png` | `referrer-home-stepup-390.png` | Step-up and "Send code" visible; no "We could not load your referral home." and no "Try again" button; scrollWidth = clientWidth |

`results.json`: 4/4 screens at 1280 and 390 with `errors: []`, `unmocked: []` and
`scrollWidth === clientWidth` (zero horizontal overflow).

Focused test suites at the same source state: 16 files / 313 tests green (red first: 6 new tests
failed before the implementation; 83/83 in `fetchReferrerHome.test.ts`, `inboxGoal.test.tsx` and
`referrerHomeGoal.test.tsx` after). `pnpm check`, `node scripts/design-token-audit.mjs`,
`bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and
`pnpm build` pass.

Unverified until deploy: the live signed-in personal-login journey (code confirmation on `/inbox`
and `/referrer-home` opening the referring side and home) and the canonical exact-release check;
both follow the deployed merge (D-547).
