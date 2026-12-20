# ENTRY-circles: Trusted Referral Circles is live but a signed-in seeker with no circles yet cannot reach `/circles` (D-481, D-153)

| Field | Value |
|---|---|
| Task / tier | `ENTRY-circles` / Tier 2 |
| Lane / branch | `entry-circles` / `agent/queue/entry-circles` |
| Depends on | none |
| Tracked issue | none open (D-481 focus finding, filed with this packet) |
| Checked | main `192dc25eb` (live reads 2026-12-20), D-898 |

## Why

D-481 (owner, Dec 9 2026: "open anything which is not built yet") and D-153 (intent reaches users
faster; zero dead links) mean a built feature a signed-in person cannot reach is not open.
Trusted Referral Circles is built, released and live (`REFERRAL_CIRCLES_ENABLED = true` at
`shared/referralCircles.ts:6`, CIRCLE-release D-565; `GET https://skipwait.me/circles` answers 200
with title "Circles · skipwait.me" and h1 "Get referred by people you already know in your
circle."), but a signed-in seeker with no circles yet has no way to find it:

- Route `client/src/App.tsx:301,304` (`/circles/join/:code`, `/circles`); page
  `client/src/pages/goal/circles/GoalCircles.tsx`.
- `grep -rn "/circles" client/src` returns only `App.tsx`, `GoalCircles.tsx`,
  `CircleCoverage.tsx` and tests.
- The only link to `/circles` is `client/src/components/warm-first/CircleCoverage.tsx:86`
  ("Open Circles"), and `:65` returns `null` when `coverage.length === 0` — so it renders only
  for a signed-in person who already has a circle with coverage at that company. A person with
  no circles never sees it.
- `client/src/components/AccountMenu.tsx:206-218` lists Notifications, Direct messages, My
  requests, Referral proofs, Verified work history, Groups (flag), Skippy, Internal openings,
  Employer dashboard, Share skipwait.me, Settings, Language, Referrer items, Give Feedback and
  Sign out — no Circles.
- `client/src/components/goal/GoalShell.tsx:237-286` nav lists Find, Wall, Ask, Refer, Asks,
  Queue, Inbox, Radar, Warm paths and Agents — no Circles.
- `client/src/pages/goal/settings/` sections (Account, App, Find me, Notifications, Privacy,
  Region, Verified employers) have no Circles link.
- `grep -rn "/circles" server shared --include=*.ts` returns only the API routes and agent
  routes; no email or notification names the path.
- `AGENTS.md` records: "No navigation entry links `/circles` yet; people reach it by URL or an
  invite link."

What a person hits: a signed-in seeker who wants to get referred by people they already know
(the goal line of the page) has no entry in the account menu, shell nav, settings, requests or
any email; they must know the URL or receive an invite link. D-891 (ENTRY-live-pages) fixed the
same gap for `/referral-proof`, `/verified-history` and `/drives/new` and is done; `/circles` is
the remaining live goal page with no entry.

## What to build (`owns`)

- **`client/src/components/AccountMenu.tsx`**: add a `Circles` item → `/circles` for every
  signed-in person, beside "Referral proofs" and "Verified work history", gated on
  `REFERRAL_CIRCLES_ENABLED` (imported from `@shared/referralCircles`) so a rollback leaves no
  dead link (D-153). Use an existing Lucide icon (`Users` or `UserRound`).
- **`client/src/pages/MyRequests.tsx`**: in the empty state (`No referral requests yet.`, around
  line 434), add a quiet link "Get referred by people you already know in your circles" →
  `/circles` beside the existing "Explore companies" action, gated on
  `REFERRAL_CIRCLES_ENABLED`.
- **Tests (red-first):**
  - `client/src/components/accountMenu.test.tsx`: the menu shows `Circles` for a signed-in
    person and routes to `/circles`; hidden when `REFERRAL_CIRCLES_ENABLED` is false (mock the
    shared module or test the gate).
  - `client/src/components/shellParts.goal.test.tsx`: add `["Circles", "/circles"]` to the menu
    items list.
  - `client/src/pages/myRequests.empty.test.tsx`: the empty state shows the Circles link →
    `/circles`.
- **`design/goal-ui/captures/entry-circles/**`**: 1280 and 390 captures of the open account menu
  with the Circles item and the requests empty state link (D-437).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, switch, environment key, dependency, price,
money, login, identity, privacy or legal-text change; the page, its routes and the stores stay
unchanged.

## 10/10 precheck (D-437)

- **Any signed-in person, keyboard and screen-reader users included:** the account menu is a
  Radix `DropdownMenu` with `role="menuitem"` rows and visible labels; the entry is reachable
  by keyboard and announced by name on desktop and phone.
- **Any device and entry path:** the account menu is in the goal shell on every signed-in surface
  (desktop and phone); the requests empty-state link sits where a person with no requests lands.
- **Truth:** the label names the page's own goal line ("Get referred by people you already know
  in your circle."); nothing promises an outcome or a referral.
- **Empty, error and offline states:** `/circles` already shows honest signed-out, empty, error
  and offline states; the entry never leads to a dead end.
- **Trust:** a person can find Circles without knowing a URL; the page stays aggregate-only and
  never shows who works where.

## Acceptance

- Red-first tests fail before the entries and pass after; the affected suites (`accountMenu`,
  `shellParts.goal`, `myRequests.empty`) stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, a signed-in sandbox journey opens the
  account menu on desktop and phone, reaches `/circles` from it, and the requests empty state
  reaches `/circles` (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy or legal-text change.

## Sources

- Main `192dc25eb`, 20 Dec 2026: `client/src/App.tsx:301,304`;
  `client/src/components/AccountMenu.tsx:206-218`;
  `client/src/components/goal/GoalShell.tsx:237-286`;
  `client/src/components/warm-first/CircleCoverage.tsx:65,86`;
  `client/src/pages/goal/circles/GoalCircles.tsx`; `client/src/pages/MyRequests.tsx:434`;
  `shared/referralCircles.ts:6`; `AGENTS.md` (Trusted Referral Circles); D-476, D-565, D-553,
  D-481, D-153, D-891, D-437, D-434, D-085.
- Live reads 20 Dec 2026 (API `29163acb2`, web `194643ed1`): `GET
  https://skipwait.me/circles` 200 (title "Circles · skipwait.me", h1 "Get referred by people you
  already know in your circle."); `GET https://skipwait.me/api/health` commitSha
  `29163acb2e8f9a76d301fabab98bfe3acfcb4089`.

## Status

- ENTRY-circles: in progress — new-provider-18/deepseekv4.1-flash-1214 · b7bd — 2026-12-20 — Circles added to the account menu and the requests empty state (both the open-referrals tabbed empty state and the GoalEmptyState), gated on REFERRAL_CIRCLES_ENABLED; red-first 3 failed then 57 passed in accountMenu, shellParts.goal and myRequests.empty; 1280/390 captures in design/goal-ui/captures/entry-circles/PROOF.md; check, tokens, migrations, triggers and build pass; commits 5d2653672, ddfed3df2, 715e6a880 — live signed-in journey and exact-release check unverified until deploy.
