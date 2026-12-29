# PROFILE-inline-controls-target: the /profile inline text controls are 20 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4800.md) · `agent/queue/profile-inline-controls-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a phone opens `/profile`. The page's eight inline text controls — **Attach it to a referral request**, **View your public page and who can see it**, **Change your profile link**, **Review safety boundaries**, and the **More for your profile** links **Verify work email**, **Your work**, **Setup guide** and **Settings** — are 20 px-tall plain underlined controls, under the owner's 44x44 phone target rule, while the profile-type chips on the same page already carry `g-hit`.

## Evidence (28 Dec 2026, origin/main `dbd3e70ce`; local Vite dev server from main, mocked API, 390x844 and 1280x900; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route.
- **The eight controls.** `client/src/pages/goal/profile/GoalProfile.tsx:35` renders the seeker row link "Attach it to a referral request" as `<Link href="/ask" className="text-g-meta text-g-ink underline underline-offset-[3px] hover:no-underline">Attach it to a referral request</Link>`; `:160` renders "View your public page and who can see it" as `<Link href={`/p/${profile.handle}`} className="text-g-ink underline underline-offset-[3px] hover:no-underline">…</Link>`; `:161` renders the "Change your profile link" / "Choose your profile link" control as `<button type="button" className="text-left text-g-ink underline underline-offset-[3px] hover:no-underline" onClick={() => setLinkOpen(true)}>…</button>`; `:162` renders "Review safety boundaries" as `<Link href="/safety" className="text-g-ink underline underline-offset-[3px] hover:no-underline">Review safety boundaries</Link>`; `:170-173` renders the `<nav aria-label="More for your profile">` links "Verify work email" (`href="/verify?returnTo=%2Fprofile"`, from D-3100), "Your work", "Setup guide" and "Settings" as `<Link … className="underline underline-offset-[3px] hover:text-g-ink">…</Link>`. None carries `g-hit`, `min-h-11` or any `max-gdesk:` sizing; the profile-type chips at `:133-134` already use `GoalFilterChip` with `g-hit`.
- **Measured on the probe** (local Vite dev server from main, mocked `/api`: `auth.me` signed-in seeker; `/api/profile/me` `{ displayName: "Asha R.", profile: { headline: "Designer", currentTitle: "Product Designer", location: "Bengaluru", bio: "Bio", skills: "Figma", openTo: "[\"Product Designer\"]", company: null, workEmailDomain: null, workEmailVerifiedAt: null, handle: "asha-r", profileVisibility: "link" } }`; `/api/referrer-preferences` `{ preferences: { referrerVisibility: "named" } }`; `/api/company-referrals/access` unverified):
  - 390x844: "Attach it to a referral request" **173.9x20**, "View your public page and who can see it" **324x20**, "Change your profile link" **324x20**, "Review safety boundaries" **324x20**, "Verify work email" **104.3x20**, "Your work" **60.7x20**, "Setup guide" **73.3x20**, "Settings" **51.2x20**; every one has `::after` content `none` and no `g-hit` class;
  - 1280x900: the same heights and widths (the card links 298x20; the desktop boxes must stay unchanged by `max-gdesk:` classes or `g-hit`).
- **Not covered** (28 Dec 2026, origin/main `dbd3e70ce`; `docs/plans/rows/`, `docs/decisions/` and the files of the open pull requests checked): no row, packet, decision or open pull request names these eight controls for target sizes; `SEEKER-touch-targets` (D-1505), `REFER-journey-touch-targets` (D-1350), `EXPLORE-results-touch-targets` (D-1368), `SEEKER-request-inline-touch-targets` (D-1422) and `ALERTS-inline-buttons-target` (D-3501) are other surfaces; `REFER-verify-page-links-return` (D-3100, done) gave the `:170` link its `/verify?returnTo=%2Fprofile` href only; the open pull request touching `GoalProfile.tsx` (#4852, draft `agent/queue/mobile-focus-ring-chip`) changes only the profile-type chip group at `:129-135` (gap and focus ring), not these eight controls.

## What to build (`owns`)

`client/src/pages/goal/profile/GoalProfile.tsx`, `client/src/pages/profileWork.test.tsx`, `client/src/pages/profileGoal.test.tsx`, this packet and its row file.

- Give the eight inline text controls in `GoalProfile.tsx` (`:35` "Attach it to a referral request", `:160` "View your public page and who can see it", `:161` "Change your profile link" / "Choose your profile link", `:162` "Review safety boundaries", `:170` "Verify work email", `:171` "Your work", `:172` "Setup guide", `:173` "Settings") a 44 px phone hit area (`g-hit`, the same mechanism D-1368 used on the sibling `/explore` links and D-3501 used on `/alerts`, or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`), keeping labels, handlers, hrefs, surrounding copy and the desktop boxes unchanged.
- Red-first tests in `client/src/pages/profileWork.test.tsx` and/or `client/src/pages/profileGoal.test.tsx`: the named links and the profile-link button carry the phone hit-area class (fails before); keep the existing profile cases green.
- **Coordination:** open draft PR #4852 edits `GoalProfile.tsx:129-135` (the profile-type chip group) only; whoever lands second merges current main and keeps both. Do not edit `client/src/lib/referrerSignIn.ts`, `GoalVerify.tsx`, `GoalWork.tsx` or the server.
- **Not in scope:** no change to the server, API shape, copy, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the controls simply gain the phone hit expansion the sibling chips already have.
- **Any entry path and account:** the seeker and referrer profile views on 390, 320 and 1280; the desktop boxes stay unchanged.
- **Accessibility and phone rules:** each of the eight controls measures at least 44 px tall on a phone after the change, with the same label, role and handler.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in `client/src/pages/profileWork.test.tsx` and/or `client/src/pages/profileGoal.test.tsx` fail before (the controls have no phone hit-area class) and pass after; the suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the file, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows each named control at least 44 px tall (box or `g-hit`); a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Local Vite dev server probe 28 Dec 2026 at 390x844 and 1280x900 on origin/main content (`GoalProfile.tsx` sha256 `382b9552eb16`, unchanged from main `dbd3e70ce`; mocked API): `/profile` seeker view.
- Code on main `dbd3e70ce`: `client/src/pages/goal/profile/GoalProfile.tsx:35,160,161,162,170,171,172,173`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- D-3501, D-1350, D-1368, D-1193, D-1422, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- PROFILE-inline-controls-target: registered — DeepSeek V4.1 Flash · d834 — 2026-12-28 — branch docs/ceo-review-profile-inline-targets-20261228
- PROFILE-inline-controls-target: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 5d09 — 2026-12-28 — branch agent/queue/profile-inline-controls-target
- PROFILE-inline-controls-target: done — 313595eed — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 5d09 — 2026-12-28 — branch agent/queue/profile-inline-controls-target; the eight /profile inline controls in GoalProfile.tsx (:35 Attach it to a referral request, :160 View your public page and who can see it, :161 Change/Choose your profile link, :162 Review safety boundaries, :170-173 Verify work email, Your work, Setup guide, Settings) now carry g-hit (44px phone hit area) with labels, hrefs, handlers, copy and desktop boxes unchanged. Red-first profileGoal.test.tsx: the two new pins failed before (no g-hit) and pass after; focused profileWork.test.tsx + profileGoal.test.tsx 51/51; pnpm check, design-token-audit, lint-deploy-migrations, check-deploy-triggers and pnpm build pass; local Vite probe at 390x844 shows all eight ::after hit areas 44px tall (boxes unchanged, scrollWidth 390, no page errors) and 1280x900 desktop boxes unchanged (card links 298x20; others 173.9/104.3/60.7/73.3/51.2x20); full vitest 34,861 passed / 7 failed (3 macOS /private/var path environment failures in scripts tests that fail in isolation, 4 parallel-load flakes that pass in isolation); exact-head CI and live readback pending.
