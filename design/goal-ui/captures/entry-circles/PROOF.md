# ENTRY-circles capture proof (D-898, D-481, D-153)

Entry links added: `client/src/components/AccountMenu.tsx` (Circles → `/circles` for every
signed-in person, gated on `REFERRAL_CIRCLES_ENABLED`) and `client/src/pages/MyRequests.tsx`
(the quiet "Get referred by people you already know in your circles" link → `/circles` in the
requests empty state, both the open-referrals tabbed empty state and the no-open-referrals
`GoalEmptyState`, gated on `REFERRAL_CIRCLES_ENABLED`).

Fictional accounts and data only; every `/api` call is answered over loopback by `capture.mjs`
(no real account, database or message).
Reproduce: `pnpm build && node design/goal-ui/captures/entry-circles/capture.mjs`.

| State | 1280 | 390 | Checks |
|---|---|---|---|
| Account menu open as a signed-in seeker | `menu-1280.png` | `menu-390.png` | Circles menu item visible beside Referral proofs and Verified work history; scrollWidth = clientWidth |
| Requests empty state | `requests-empty-1280.png` | `requests-empty-390.png` | "Get referred by people you already know in your circles" link visible → `/circles`; scrollWidth = clientWidth |

`results.json`: 4/4 screens at 1280 and 390 with `errors: []`, `unmocked: []` and
`scrollWidth === clientWidth` (zero horizontal overflow).

Focused tests at the same source state: `client/src/components/accountMenu.test.tsx`,
`client/src/components/shellParts.goal.test.tsx` and
`client/src/pages/myRequests.empty.test.tsx` — 57 tests across the three files green (red first:
3 failed before the entries); `pnpm check`, `node scripts/design-token-audit.mjs`,
`bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and
`pnpm build` pass.

Unverified until deploy: the live signed-in journey (account menu → `/circles`; requests empty
state → `/circles`) and the canonical exact-release check; both follow the deployed merge (D-547).
