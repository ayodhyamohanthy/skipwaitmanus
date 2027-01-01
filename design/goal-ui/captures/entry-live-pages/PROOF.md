# ENTRY-live-pages capture proof (D-891, D-481, D-153)

Entry links added: `client/src/components/AccountMenu.tsx` (Referral proofs → `/referral-proof`,
Verified work history → `/verified-history`, Share a referral drive → `/drives/new` for a verified
referrer), `client/src/pages/conversation/SeekerConversation.tsx` and
`client/src/pages/conversation/ReferrerConversation.tsx` (Share proof → `/referral-proof` on an
accepted or referred request), `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`
(Verified work history and Share a referral drive), and
`client/src/pages/goal/discovery/GoalWall.tsx` (Share a referral drive for a verified referrer).

Fictional accounts and data only; every `/api` call is answered over loopback by `capture.mjs`
(no real account, database or message).
Reproduce: `pnpm build && node design/goal-ui/captures/entry-live-pages/capture.mjs`.

| State | 1280 | 390 | Checks |
|---|---|---|---|
| Account menu open as a verified referrer | `menu-1280.png` | `menu-390.png` | Referral proofs, Verified work history and Share a referral drive menu items visible; scrollWidth = clientWidth |
| Accepted seeker conversation | `conversation-1280.png` | `conversation-390.png` | Share proof link visible; scrollWidth = clientWidth |
| Verified referrer home | `referrer-home-1280.png` | `referrer-home-390.png` | Verified work history and Share a referral drive links visible; scrollWidth = clientWidth |
| Wall as a verified referrer | `wall-1280.png` | `wall-390.png` | Share a referral drive link visible beside the opening link; scrollWidth = clientWidth |

`results.json`: 8/8 screens at 1280 and 390 with `errors: []` and `scrollWidth === clientWidth`
(zero horizontal overflow).

Focused tests at the same source state: `client/src/components/accountMenu.test.tsx`,
`client/src/components/shellParts.goal.test.tsx`,
`client/src/pages/conversation/SeekerConversation.goal.test.tsx`,
`client/src/pages/conversation/ReferrerConversation.goal.test.tsx`,
`client/src/pages/referrerHomeGoal.test.tsx` and
`client/src/pages/goal/discovery/discovery.goal.test.tsx` — 163 tests across the six files, plus
the 29 related suites (445 tests) green; `pnpm check`, `node scripts/design-token-audit.mjs`,
`bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and
`pnpm build` pass.

Unverified until deploy: the live signed-in journey (account menu → `/referral-proof`,
`/verified-history`, `/drives/new`; conversation, referrer-home and wall links) and the canonical
exact-release check; both follow the deployed merge (D-547).
