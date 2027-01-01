# ENTRY-wall-link capture proof (D-928, D-481, D-437)

Entries added:

- `client/src/components/AccountMenu.tsx` — `Public referrals link` → `/referrer/wall-link` in `ReferrerMenuItems`, under the existing `verified`/`code_required` referrer-access gate, with the existing Lucide `Link2` icon.
- `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx` — a quiet link beside Verified work history and Share a referral drive in the verified-referrer links paragraph.
- `client/src/pages/goal/discovery/GoalWall.tsx` — a quiet link beside Share a referral drive under the existing `canShareDrive` gate.

Fictional accounts and data only; every `/api` call is answered over loopback by `capture.mjs` (no real account, database or message).
Reproduce: `pnpm build && node design/goal-ui/captures/entry-wall-link/capture.mjs`.

| State | 1280 | 390 | Checks |
|---|---|---|---|
| Account menu open as a verified referrer | `menu-1280.png` | `menu-390.png` | `Public referrals link` menuitem visible in the viewport; scrollWidth = clientWidth |
| Verified referrer home | `referrer-home-1280.png` | `referrer-home-390.png` | `Public referrals link` link visible, href `/referrer/wall-link`; scrollWidth = clientWidth |
| Wall as a verified referrer | `wall-1280.png` | `wall-390.png` | `Public referrals link` link visible beside Share a referral drive, href `/referrer/wall-link`; scrollWidth = clientWidth |

`results.json`: 6/6 screens at 1280 and 390 with `errors: []` and `scrollWidth === clientWidth` (zero horizontal overflow).

Focused tests on the branch: `client/src/components/accountMenu.test.tsx`, `client/src/components/shellParts.goal.test.tsx`, `client/src/pages/referrerHomeGoal.test.tsx` and `client/src/pages/goal/discovery/discovery.goal.test.tsx` — 4 files / 143 tests passed. The new cases first failed for the missing `Public referrals link` label (4 failed / 139 passed).

`pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass. Full-vitest and required-CI results are in the pull request.

Unverified until deploy: the live signed-in journey (account menu → `/referrer/wall-link`, referrer-home and wall links) and the canonical exact-release check; both follow the deployed merge (D-547).
