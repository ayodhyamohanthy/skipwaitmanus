# REFER-policy-no-signin capture proof (D-1131)

Mounted surface: `/refer` (`client/src/pages/ReferDoor.tsx`, `client/src/components/refer/PolicyCheck.tsx`,
`client/src/components/goal/GoalStaticFrame.tsx`, `client/src/components/nav/PublicNav.tsx`).
Answering **No** to the employer-policy question now removes the main commit and every sign-in href on the
page, including the `Site` header link, through an explicit `hideSignIn` opt-in on `GoalStaticFrame` →
`PublicHeader`. Initial, Yes and Not sure keep their guidance and both work-email destinations unchanged.

Local captures from `node node_modules/vite/bin/vite.js` (one server at `origin/main` before the change,
one at the branch after it); Playwright chromium, `/refer`, keyboard focus on the `No` chip and `Enter`,
full-page screenshot. `evidence.json` records the DOM and focus reads for every row.

| State | 1280 | 390 | 320 | DOM read |
|---|---|---|---|---|
| Before (main) — No chosen | `before-1280.png` | `before-390.png` | `before-320.png` | `signInLinks=1`, `headerSignIn=true`, `commit=false`, `pass=true`, focus stays `No` |
| After (branch) — No chosen | `after-1280.png` | `after-390.png` | `after-320.png` | `signInLinks=0`, `headerSignIn=false`, `commit=false`, `pass=true`, focus stays `No` |
| After — keyboard change to Yes | — | — | — | `signInLinks=2`, `headerSignIn=true`, `commit=true`, focus stays `Yes`, hrefs `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` |
| After — return visit `/refer?returnTo=%2Fverify%3Fx%3D1` | — | 390 | — | initial header/commit href carries `%2Fverify%3Fx%3D1`; after No `signInLinks=0` |

Red first: `referDoor.test.tsx` and `goalStaticFrame.test.tsx` failed on the surviving header link and the
ignored `hideSignIn` prop (3 failed, 27 passed) and pass 42/42 across the three focused files after the fix.
The anchored tests cover initial links, No removing every sign-in href/action/keyboard target across the
document including `Site`, keyboard changes to Yes and Not sure, both destinations, safe and unsafe
`returnTo`, focus, event counts and no fetch. The prerendered `dist/public/refer.html` still has both
initial sign-in hrefs, all three guidance lines and the commit (no-JS initial HTML unchanged).

`pnpm check`, `pnpm build`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`
and `node scripts/check-deploy-triggers.mjs` pass. The full local suite had 4 failures: three are local
git-hook/path script tests (`branchHygiene`, `syncClone`, `syncTidy`), and
`server/seekerAgentCompanyAlerts.test.ts` passes 16/16 in isolation. Required CI is the authoritative run.

`Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8` — the door asks the policy question before any form,
answers it in one tap, honors No across the whole page without storing anything, and lets the employee
change their answer without losing their place (captures + `referDoor.test.tsx`).
`Agent: read 4 · act 4 = 4/4` — the prerendered HTML keeps the policy question, all three guidance
sentences and the initial links; the accessible Yes/Not sure/No controls and the work-email hrefs are
unchanged (prerender + `goalStaticFrame.test.tsx` + `referDoor.test.tsx`).

Unverified until deploy: the live readback at 1280/390/320 on the exact deployed web SHA for direct and
return visits.
