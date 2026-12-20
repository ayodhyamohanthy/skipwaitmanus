# PROOF-entry-links: two live goal pages, `/referral-proof` and `/verified-history`, have no in-app entry link (D-481, D-153)

| Field | Value |
|---|---|
| Task / tier | `PROOF-entry-links` / Tier 2 |
| Lane / branch | `proof-entry-links` / `agent/queue/proof-entry-links` |
| Depends on | none |
| Tracked issue | none open (D-481 focus finding, filed with this packet) |
| Checked | main `4fd1ffc76` (live reads 2026-12-20), D-891 |

## Why

D-481 (owner, Dec 9 2026: "open anything which is not built yet") and D-153 (intent reaches users
faster; zero dead links) mean a built feature a signed-in person cannot reach is not open. Two
live goal pages are built, released and reachable only by typing the URL:

- `/referral-proof` — the participant page where a signed-in seeker or referrer creates, consents
  to and revokes a referral proof link (D-556, D-558, D-569; `REFERRAL-proof-link` done). Route
  `client/src/App.tsx:292`; page `client/src/pages/goal/referral-proof/GoalReferralProof.tsx`;
  `shared/referralProof.ts:15` `REFERRAL_PROOF_PAGE_PATH = "/referral-proof"` is never referenced
  in `client/src`. `grep -rn "referral-proof" client/src` returns only `App.tsx`, the page folder
  and its tests; `client/src/components/AccountMenu.tsx:205-216` lists Notifications, Direct
  messages, My requests, Groups, Skippy, Internal openings, Employer dashboard, Share
  skipwait.me, Settings, Language, Give feedback and Sign out — no proof link; no server email
  or notification names the path. D-889 already recorded: "The `/referral-proof` page has no
  in-app entry link today (only the route); that is a separate finding and stays out of this
  row."
- `/verified-history` — the person's private verified work history and its revocable, expiring
  share link (D-553; `VERIFIED-history` done). Route `client/src/App.tsx:295`; page
  `client/src/pages/goal/verified-history/GoalVerifiedHistory.tsx`;
  `shared/verifiedHistory.ts:13` `VERIFIED_HISTORY_OWNER_PATH = "/verified-history"` is never
  referenced in `client/src`. `grep -rn "verified-history" client/src` returns only `App.tsx`,
  the page folder and its tests; the account menu has no entry; no server email or notification
  names the path.

Both pages are live (`GET https://skipwait.me/referral-proof` and
`GET https://skipwait.me/verified-history` answer 200 on 20 Dec 2026, API `47fb0d200`, web
`cb156940c`), goal-native with loading, signed-out, empty, error and offline states
(`docs/plans/GOAL_UI_COVERAGE.md:98-99,147-148`; `docs/SYSTEM_MAP.md:17,92`). What a person
hits: a seeker who was referred or a referrer who referred has no way to find the proof page; a
referrer who proved a work email has no way to find their verified history or create its share
link. The features exist and work; the only missing piece is a way in.

## What to build (`owns`)

- **`client/src/components/AccountMenu.tsx`**: add two menu items for every signed-in person
  beside "My requests":
  - `Referral proofs` → `/referral-proof` (a Lucide icon already imported or the closest
    existing one, e.g. `ShieldCheck`);
  - `Verified work history` → `/verified-history` (e.g. `BadgeCheck`).
  Both pages handle the signed-out, empty, error and offline states honestly, so no server check
  is needed to show the items (D-153 zero dead links: the routes exist and work for every
  signed-in person).
- **`client/src/pages/conversation/SeekerConversation.tsx`** and
  **`client/src/pages/conversation/ReferrerConversation.tsx`**: on an accepted or referred
  request (stage `Accepted`, `Referred`, `Interviewing`, `Offer` or `Hired`), add a quiet
  `Share proof` link to `/referral-proof` beside the existing actions, so the person finds it at
  the moment they want proof.
- **`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`**: for a verified referrer, add a
  quiet `Verified work history` link to `/verified-history` beside the existing referrer links
  (the account menu entry is the required one; this is the contextual one).
- **Tests (red-first):**
  - `client/src/components/accountMenu.test.tsx`: the menu shows `Referral proofs` and
    `Verified work history` for a signed-in person and routes to `/referral-proof` and
    `/verified-history`.
  - `client/src/components/shellParts.goal.test.tsx`: add both items to `MENU_ITEMS` with their
    paths.
  - `client/src/pages/conversation/SeekerConversation.goal.test.tsx` and
    `client/src/pages/conversation/ReferrerConversation.goal.test.tsx`: the `Share proof` link
    appears on an accepted/referred request and not on a requested/declined one.
  - `client/src/pages/referrerHomeGoal.test.tsx`: the `Verified work history` link appears for a
    verified referrer.
- **`design/goal-ui/captures/proof-entry-links/**`**: 1280 and 390 captures of the open account
  menu with both items and the conversation/referrer-home links (D-437).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, switch, environment key, dependency, price,
money, login, identity, privacy or legal-text change; the pages, their routes and the stores stay
unchanged.

## 10/10 precheck (D-437)

- **Any signed-in person, keyboard and screen-reader users included:** the account menu is a
  Radix `DropdownMenu` with `role="menuitem"` rows and visible labels; both entries are reachable
  by keyboard and announced by name on desktop and phone.
- **Any device and entry path:** the account menu is in the goal shell on every signed-in surface
  (desktop and phone); the conversation link sits where the accepted/referred request is read;
  the referrer-home link sits beside the existing referrer links.
- **Truth:** the menu labels name the pages' own goal lines ("Share proof of a real referral." /
  "Your verified work history."); nothing promises an outcome or a referral.
- **Empty, error and offline states:** both pages already show honest signed-out, empty, error
  and offline states; the entries never lead to a dead end.
- **Trust:** a person can find the proof link and the verified history without knowing a URL;
  both stay private by default and revocable.

## Acceptance

- Red-first tests fail before the entries and pass after; the affected suites (`accountMenu`,
  `shellParts.goal`, `SeekerConversation.goal`, `ReferrerConversation.goal`,
  `referrerHomeGoal`) stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, a signed-in sandbox journey opens the
  account menu on desktop and phone, reaches `/referral-proof` and `/verified-history` from it,
  and the conversation/referrer-home links reach the same pages (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy or legal-text change.

## Sources

- Main `4fd1ffc76`, 20 Dec 2026: `client/src/App.tsx:80-84,292,295`;
  `client/src/components/AccountMenu.tsx:205-216`; `shared/referralProof.ts:15`;
  `shared/verifiedHistory.ts:13`; `client/src/pages/goal/referral-proof/GoalReferralProof.tsx`;
  `client/src/pages/goal/verified-history/GoalVerifiedHistory.tsx`;
  `docs/plans/GOAL_UI_COVERAGE.md:98-99,147-148`; `docs/SYSTEM_MAP.md:17,92`; D-553, D-556,
  D-558, D-569, D-889, D-481, D-153, D-437, D-434, D-085.
- Live reads 20 Dec 2026 (API `47fb0d200`, web `cb156940c`): `GET
  https://skipwait.me/referral-proof` 200; `GET https://skipwait.me/verified-history` 200; `GET
  https://skipwait.me/api/health` commitSha `47fb0d2009d57b06c929d75656ef3399380457b7`.
