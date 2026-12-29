# ENTRY-wall-link: the public referrals link page is live but no in-app entry reaches `/referrer/wall-link` (D-481, D-568)

| Field | Value |
|---|---|
| Task / tier | `ENTRY-wall-link` / Tier 2 |
| Lane / branch | `entry-wall-link` / `agent/queue/entry-wall-link` |
| Depends on | none |
| Tracked issue | none open (D-481 focus finding, filed with this packet) |
| Checked | main `63d82eb96` evidence (files unchanged at `d42575021`), live API `0b1be7b9c`, web `1210a3618`, D-928 |

## Why

D-481 ("open anything which is not built yet") and D-153 (intent reaches users faster; zero dead links)
mean a live feature a signed-in person cannot reach is not open. `WALL-referrer-link` (D-568 (3)(c), (4))
shipped: the opt-in, revocable public page for a verified employee's open referral posts is live, but no
in-app path reaches its management page `/referrer/wall-link`.

Live 20 Dec 2026 (web `1210a3618`, API `0b1be7b9c`): `GET https://skipwait.me/referrer/wall-link` answers
200 and its route is in the live bundle `assets/index-BWcmkoWj.js`; `GET
https://skipwait.me/api/wall/referrer-link/me` answers 401 `{"error":"Sign in with your work email to
manage your public link"}` (the feature's route is deployed; an unknown session is refused, not a 404).
`functions/_middleware.ts:135` allow-lists the page.

At main `63d82eb96`:

- Route `client/src/App.tsx:239`; page `client/src/pages/goal/wall-link/GoalWallLink.tsx` (work-email-only
  sign-in/verify states at :83,:85, "Turn on my public link" at :93-94, "Your public referrals link"
  heading at :131).
- `grep -rn "referrer/wall-link" client/src server shared scripts functions` returns only `App.tsx:239`,
  the page's own sign-in links and `functions/_middleware.ts:135`. No client component links to it.
- The verified-referrer account menu, `client/src/components/AccountMenu.tsx:82-94`, lists Referrer home,
  My Company Inbox, My impact and Share a referral drive — no public link. Its Internal openings item
  (:114) goes to `/wall`; no account-menu item goes to `/referrer/wall-link`.
- `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:312-315` lists Verified work history and Share
  a referral drive for a verified referrer — no public link.
- `client/src/pages/goal/discovery/GoalWall.tsx:225-226` lists "Share an opening you can refer for" and,
  under the verified-referrer gate at :79, "Share a referral drive" — no public link.
- No email, notification or server path names `/referrer/wall-link`; the row `WALL-referrer-link` is done
  and no open row or pull request covers this entry.
- The separate D-919 review (now on main) registers the change to the page's signed-in unverified "Verify your
  work email" link to `/verify`; it does not add the entry.

What a person hits: a verified referrer who wants to turn on, copy, edit or revoke their public referrals
link sees no action in the account menu, referrer home or the wall. They must already know the URL. The
public link is the referrer-side viral loop for the wall; if the control is not discoverable, the loop
depends on a URL the product never gives them.

## What to build (`owns`)

- **`client/src/components/AccountMenu.tsx`**: add `Public referrals link` → `/referrer/wall-link` to
  `ReferrerMenuItems`, under the same `useReferrerAccess` `verified`/`code_required` gate as Referrer
  home. Use an existing Lucide icon (`Link2` or `Share2`); no new dependency.
- **`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`**: in the verified-referrer links paragraph
  (around :312-315), add a quiet `Public referrals link` link → `/referrer/wall-link` beside Verified work
  history and Share a referral drive.
- **`client/src/pages/goal/discovery/GoalWall.tsx`**: beside the existing referrer links (:225-226), add
  `Public referrals link` → `/referrer/wall-link` under the existing `canShareDrive` gate (:79).
- **Tests (red-first):**
  - `client/src/components/accountMenu.test.tsx`: a verified referrer (and a `code_required` referrer) sees
    `Public referrals link` and lands on `/referrer/wall-link`; an unverified or failed-check account does
    not.
  - `client/src/components/shellParts.goal.test.tsx`: add `["Public referrals link", "/referrer/wall-link"]`
    to `REFERRER_ITEMS`.
  - `client/src/pages/referrerHomeGoal.test.tsx`: the verified-referrer page shows the link →
    `/referrer/wall-link`.
  - `client/src/pages/goal/discovery/discovery.goal.test.tsx`: `/wall` shows the link for a verified or
    code-required referrer and hides it for an unverified visitor.
- **`design/goal-ui/captures/entry-wall-link/**`**: 1280 and 390 captures of the open account menu, the
  referrer-home links and the wall referrer links (D-437).
- **This packet**: status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files. No schema, migration, switch, environment key, dependency, price, money, login-policy,
identity, privacy or legal-text change; `/referrer/wall-link`, its API, the public `/w/:token` page and
the stores stay unchanged.

## 10/10 precheck (D-437)

- **Any signed-in referrer, keyboard and screen-reader users included:** the account menu is a Radix
  dropdown with labelled menuitems; the referrer-home and wall links are normal focusable links; the
  labels are visible.
- **Any device and entry path:** the account menu is in the goal shell on desktop and phone; referrer home
  and wall carry contextual links; `/referrer/wall-link` handles desktop and phone.
- **Truth:** the label names the page's own feature ("public referrals link"), which is opt-in, off by
  default and revocable; it promises no referral, outcome or count.
- **Empty, error and offline states:** the existing page already shows signed-out, verify, loading,
  load-error, save-error and off states (`GoalWallLink.tsx:83-94`); the entry never leads to a dead end.
- **Trust:** no dark pattern, no auto-enable and no new data collection; the public link keeps the existing
  name/company/privacy controls and the person can revoke it at once.

## Acceptance

- Red-first tests fail before the entries and pass after; the affected suites (`accountMenu`,
  `shellParts.goal`, `referrerHomeGoal`, `discovery.goal`) stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current
  `main`.
- Required CI green on the exact head; after deploy, a signed-in verified referrer opens the account menu
  on desktop and phone and reaches `/referrer/wall-link`, and the referrer-home and wall links reach it too
  (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or
  legal-text change.

## Sources

- Main `63d82eb96`, 20 Dec 2026: `client/src/App.tsx:239`;
  `client/src/pages/goal/wall-link/GoalWallLink.tsx:83,85,93-94,131`;
  `client/src/components/AccountMenu.tsx:82-94,114`;
  `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:304,312-315`;
  `client/src/pages/goal/discovery/GoalWall.tsx:78-79,225-226`; `functions/_middleware.ts:135`;
  `docs/plans/WALL-common.md`; D-568, D-481, D-153, D-891, D-898, D-437, D-434, D-085.
- Live reads 20 Dec 2026 (web `1210a3618`, API `0b1be7b9c`):
  `GET https://skipwait.me/referrer/wall-link` 200; `GET /api/wall/referrer-link/me` 401 "Sign in with
  your work email to manage your public link"; `GET /api/health` commitSha
  `0b1be7b9cc0004521e0134b6add5b69ec90ffea0`; page meta `git-commit`
  `1210a3618fac3205cb3cdf3cb1247807515f3dec`; route string in live bundle `assets/index-BWcmkoWj.js`.

## Status

- ENTRY-wall-link: done — 8f40f2198 — DeepSeek V4.1 Flash · b94b — 2026-12-21 — branch agent/queue/entry-wall-link. Evidence — ENTRY-wall-link — DeepSeek V4.1 Flash · b94b — 2026-12-21. Branch agent/queue/entry-wall-link @ 8f40f2198, merged with origin/main 6161855ba. Red first: 4 failing before the fix in accountMenu.test.tsx, shellParts.goal.test.tsx, referrerHomeGoal.test.tsx and discovery.goal.test.tsx. Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · focused vitest 143 passed · full vitest 28,384 passed / 70 skipped / 3 failed (branchHygiene + syncClone known macOS git-template hooks; companySeoRoutes 401-vs-400 under parallel load, passes alone 10/10) · build 0. Live: pending deploy; /referrer/wall-link signed-in readback pending. Left out / follow-ups: landing held while live release 1bec87b3 is red (D-212, D-520 (5)); live readback after deploy.
