# SEEKER-request-inline-touch-targets: the seeker's own request screens still have text links under the 44x44 phone target rule

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1422.md) · `agent/queue/seeker-request-inline-touch-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** a seeker on a phone opens their requests page at the plan's open-request cap and taps **See plans** to get more slots, or opens an accepted or hired request and taps **Share proof**, **Thank <referrer>** or **Report or block**. Those links are 16-20px tall (measured at 390x844), under the owner's 44x44 phone target rule, while the referrer conversation's identical **Report or block** and **Share proof** links already have 44px phone hit boxes (D-1311).

## Evidence (28 Dec 2026; main `47ba2763e`; local dev server fixture probe at 390x844 and 1280x900, mocked API)

- **`/requests` carries two plain text links.** `client/src/pages/MyRequests.tsx:337` renders the full-capacity nudge's `<Link href="/plans" className="text-g-ink underline underline-offset-[3px]">See plans</Link>` when `slots?.nextPlan` is present. `:415` (the open-referrals `Interested in you` tab empty state) and `:455` (the legacy empty state) render the circles link as `<Link href="/circles" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Get referred by people you already know in your circles</Link>`. None carries `g-hit`, `min-h-11` or any `max-gdesk:` sizing. Both branches are live: `OPEN_TO_REFERRALS_ENABLED = true` (`shared/openToReferrals.ts:9`) and `REFERRAL_CIRCLES_ENABLED = true` (`shared/clientRouteFlags.ts:7`).
- **`/conversation/:id` (seeker side) carries three more.** `client/src/pages/conversation/SeekerConversation.tsx:212` renders `Thank {referrerGreeting(…)}` (`/landed?request=…`, class `text-g-meta text-g-ink-2 underline underline-offset-2`) when the stage is Hired; `:213` renders `Share proof` (`/referral-proof`, same class) when proof is eligible (Accepted through Hired); `:307` renders `Report or block` (`/report` or `/report?request=<id>`, class `underline underline-offset-2`) in the money sentence. None carries `g-hit` or `min-h-11`.
- **The referrer conversation already fixed its twins (D-1311).** `client/src/pages/conversation/ReferrerConversation.tsx:481-482` renders the same `Report or block` and `Share proof` links with `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` — the `REFER-conversation-touch-targets` fix measured at 44px tall on a phone. The seeker conversation did not receive it.
- **Measured, 28 Dec 2026 (local dev server from the clone's main, mocked `/api`: signed-in seeker `auth.me`; `/api/company-referrals/mine` with slots `{ plan: "free", planLabel: "Free", open: 3, cap: 3, full: true, nextPlan: { id: "start", label: "Early to Mid", openRequests: 12 } }` and one request id 601; `/conversation/601` request status `approved` then `closed` with `referrerId: 55`, `referrerName: "Maya Rao"`; `/api/open-referrals/seeker/interests` `{ interests: [] }`):**
  - 390x844, `/requests` at the cap: the full-capacity status line reads `… get more slots with Early to Mid (12). See plans`; the `See plans` anchor measures **58.2x16** and `getComputedStyle(el,'::after').content === "none"`; the empty-tab circles link measures **330x16**.
  - 390x844, `/conversation/601` (status `approved`): `Share proof` measures **71.1x20**, `Report or block` **93x16**; with status `closed` (stage Hired) `Thank Maya` measures **73.7x20**, `Share proof` **71.1x20**, `Report or block` **93x16**.
  - 1280x900, `/requests`: `See plans` measures the same **58.2x16**, so the desktop presentation and box must stay unchanged (`max-gdesk:` classes or `g-hit`).
- **Not covered** (28 Dec 2026, main `47ba2763e`; `docs/plans/rows/` and open pull requests checked): `REFER-conversation-touch-targets` (D-1311, done) named `ReferrerConversation.tsx` only; `SEEKER-touch-targets` (D-1193) covered the `/explore` demand links, `/jobs` Roles, the cookie Privacy link, `/pricing` inline links and `/sign-in` Terms/Privacy links; `ASK-touch-targets` (done) is `/ask`; `REFER-journey-touch-targets` (done) is the referrer journey; no row, packet, decision or open pull request names these five seeker-side links or touches `MyRequests.tsx` / `SeekerConversation.tsx` for touch targets. The `/requests` "Finish setup" link (`:451`) sits only in the `openToReferralsEnabled === false` branch, off on the live flag, so it is not part of this row.

## What to build (`owns`)

- **`client/src/pages/MyRequests.tsx`** — give `See plans` (`:337`) and the circles link (`:415`, `:455`) a 44px phone hit area (`g-hit`, or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` where an inline-flex box fits the sentence; keep the surrounding paragraph and copy unchanged).
- **`client/src/pages/conversation/SeekerConversation.tsx`** — give `Thank <referrer>` (`:212`), `Share proof` (`:213`) and `Report or block` (`:307`) the same `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` classes the referrer conversation uses at `ReferrerConversation.tsx:481-482`.
- **`client/src/pages/myRequests.touchTargets.test.tsx`** (new; the `myRequests.openToReferrals.test.tsx` / `myRequests.test.tsx` harness) — red-first pins: at the cap with `nextPlan`, the `See plans` link's class carries the phone hit-area class (fails before); in the `Interested in you` empty state the circles link does too (fails before); the copy and `href`s stay `/plans` and `/circles`.
- **`client/src/pages/conversation/seekerConversation.touchTargets.test.tsx`** (new; the `SeekerConversation.goal.test.tsx` harness) — red-first pins: with status `approved`, `Share proof` and `Report or block` carry `max-gdesk:min-h-11` (fails before); with status `closed` and a referrer name, `Thank Maya` does too (fails before); existing `SeekerConversation.goal.test.tsx` stays green.
- **`docs/plans/SEEKER-request-inline-touch-targets.md`**, **`docs/plans/rows/1662-SEEKER-request-inline-touch-targets.json`** — row state only.

**Not in scope:** no change to `ReferrerConversation.tsx`, `ReferralConversation.tsx`, `GoalAppShell.tsx`, copy, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the existing links simply gain a phone hit box while keeping their visible size and hrefs.
- **Any entry path and account:** the `/requests` cap nudge and empty-tab state for a signed-in seeker; the accepted/hired/offer seeker conversation; desktop appearance unchanged.
- **Accessibility and phone rules:** every named target measures at least 44x44 on a phone after the change (`max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` or `g-hit`), with the same label and role.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in the two new test files fail before the classes and pass after; `client/src/pages/myRequests.openToReferrals.test.tsx`, `client/src/pages/myRequests.test.tsx` and `client/src/pages/conversation/SeekerConversation.goal.test.tsx` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the five files, `pnpm build` and required CI green on the exact head (D-082).
- Local fixture probe at 390x844 shows each named link at least 44x44 (box or `g-hit`); a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Local dev server fixture probe 28 Dec 2026 at 390x844 and 1280x900 on main `47ba2763e` (mocked API, synthetic signed-in seeker): `/requests` full-capacity nudge and empty `Interested in you` tab; `/conversation/601` status `approved` and `closed`.
- Code on main `47ba2763e`: `client/src/pages/MyRequests.tsx:337,415,451,455`; `client/src/pages/conversation/SeekerConversation.tsx:212,213,307`; `client/src/pages/conversation/ReferrerConversation.tsx:481-482`; `shared/openToReferrals.ts:9`; `shared/clientRouteFlags.ts:7`; `client/src/index.css:493-494` (`.g-hit`); `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- D-1311, D-1193, D-1350, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- SEEKER-request-inline-touch-targets: in progress — DeepSeek V4.1 Flash 1214 · 6a62 — 2026-12-28 — branch agent/queue/seeker-request-inline-touch-targets
- SEEKER-request-inline-touch-targets: done — 942217696 — DeepSeek V4.1 Flash 1214 · 6a62 — 2026-12-28 — MyRequests.tsx :337 See plans and :415/:455 circles links + SeekerConversation.tsx :212 Thank, :213 Share proof, :307 Report or block carry max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center; red-first 4/4 failing in myRequests.touchTargets.test.tsx and seekerConversation.touchTargets.test.tsx, 48 passed across the five focused files. Probe 390x844: See plans 61.3x44, circles 347.6x44, Thank Maya 75.7x44, Share proof 74x44, Report or block 97.2x44; 1280x900: See plans 61.3x16, Thank Maya 75.7x20, Share proof 74x20, Report or block 97.2x16 (unchanged). Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · build 0 · full vitest 34271 passed, 6 pre-existing macOS env failures (3 script files fail on origin/main too). No server/API/schema/switch/env/dependency/money/login/privacy/legal change.
