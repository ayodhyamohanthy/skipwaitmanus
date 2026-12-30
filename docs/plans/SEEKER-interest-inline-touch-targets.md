# SEEKER-interest-inline-touch-targets: the seeker's interest panels still have inline controls under the 44x44 phone target rule

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1560.md) · `agent/queue/seeker-interest-inline-touch-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** a seeker on a phone opens `/requests` → **Interested in you**, taps **Accept & prepare request** on no resume and taps **Finish setup**, or sees the cost shortfall and taps **See plans**; or opens `/settings` → **Interested in you** and taps a failed read's **Try again**, **Finish setup**, **See plans**, or **Open request** on an accepted interest. Those seven controls are 16-20px tall plain inline links or text buttons, under the owner's 44x44 phone target rule, while the sibling controls on the same screens already carry `min-h-11` and the sibling inline links fixed by D-1422 and D-1311 carry `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`.

## Evidence (28 Dec 2026; origin/main `3deef9155`; code read)

- **`/requests` → "Interested in you" accept composer carries two plain inline anchors.** `client/src/pages/MyRequests.tsx:396` mounts `InterestedInYou` in the `Interested in you` tab while `OPEN_TO_REFERRALS_ENABLED = true` (`shared/openToReferrals.ts:9`). With the composer open and no resume, `InterestedInYou.tsx:177` renders `<a href="/onboarding" className="text-g-ink underline underline-offset-2">Finish setup</a>`; when the quote has a shortfall, `:213` renders `<a href="/plans" className="text-g-ink underline underline-offset-2">See plans</a>`. Neither has `min-h-11`, `g-hit` or a `max-gdesk:` box; the composer's `PRIMARY`/`OUTLINE`/`GHOST` buttons (`:24-26`) carry `min-h-11`.
- **`/settings` Privacy → "Interests in you" carries five.** `client/src/pages/goal/settings/PrivacySection.tsx:57` mounts `FindMeToggle`, which mounts `FindMeInterests` behind `REFERRER_SEARCH_ENABLED = true` (`shared/clientRouteFlags.ts:11`; re-exported `shared/referrerSearch.ts:10`). `FindMeInterests.tsx:149` (resumes load failure) and `:171` (quote load failure) render `<button type="button" className="underline underline-offset-2">Try again</button>` text buttons; `:152` renders `<Link href="/onboarding" className="underline underline-offset-2">Finish setup</Link>`; `:176` renders `<Link href="/plans" className="text-g-ink underline underline-offset-2">See plans</Link>`; `:240` renders `<Link href={`/conversation/${interest.referralRequestId}`} className="text-g-label font-semibold text-g-ink underline underline-offset-2">Open request</Link>`. None carries `min-h-11`, `g-hit` or a `max-gdesk:` box; the `GoalButton` accept/decline controls beside them do.
- **The same rule and fix shape already landed on sibling links.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 requires every interactive target at least 44x44 on a phone. `SEEKER-request-inline-touch-targets` (D-1422, done) gave the `/requests` `See plans` and circles links and `SeekerConversation`'s `Thank`, `Share proof` and `Report or block` `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`; `REFER-conversation-touch-targets` (D-1311), `SEEKER-touch-targets` (D-1193) and `REFER-password-form-touch-targets` (D-1350) used the same classes on their inline links.
- **Existing tests never pin the classes.** `client/src/components/requests/interestedInYou.test.tsx` and `client/src/components/offers/findMe.test.tsx` exercise these controls but assert no hit area; `findMe.test.tsx:161` only checks the `See plans` link exists.
- **Not covered** (28 Dec 2026, origin/main `3deef9155`; every row in `docs/plans/rows/` and the files of 101 open pull requests checked): no row owns `InterestedInYou.tsx`, `FindMeInterests.tsx` or `FindMeToggle.tsx`; no open pull request touches them; `SEEKER-request-inline-touch-targets` (D-1422, done) owns `MyRequests.tsx` and `SeekerConversation.tsx` only and names none of these seven controls; `OPEN-interest-inbox` (row 0295, done) built the inbox; `REFER-journey-touch-targets`, `ASK-touch-targets`, `EXPLORE-results-touch-targets`, `EXPLORE-company-touch-targets` and `PUBLIC-chrome-touch-targets` are other surfaces. `FindMeOptIn` above the list is not part of this row.

## What to build (`owns`)

- **`client/src/components/requests/InterestedInYou.tsx`** — give `Finish setup` (`:177`) and `See plans` (`:213`) `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`, keeping the paragraph, copy and hrefs unchanged.
- **`client/src/components/offers/FindMeInterests.tsx`** — give the two `Try again` text buttons (`:149`, `:171`), `Finish setup` (`:152`), `See plans` (`:176`) and `Open request` (`:240`) the same `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` classes, keeping the paragraphs, labels, handlers and hrefs unchanged.
- **`client/src/components/requests/interestedInYou.touchTargets.test.tsx`** (new; the `interestedInYou.test.tsx` harness) — red-first pins: in the composer with no resume, `Finish setup` carries `max-gdesk:inline-flex`, `max-gdesk:min-h-11` and `max-gdesk:items-center` with href `/onboarding`; with a quote shortfall, `See plans` carries the same classes with href `/plans`.
- **`client/src/components/offers/findMeInterests.touchTargets.test.tsx`** (new; the `findMe.test.tsx` harness) — red-first pins: the failed resumes and quote reads' `Try again` buttons carry the three classes; the no-resume composer's `Finish setup` (href `/onboarding`) and the shortfall `See plans` (href `/plans`) carry them; an accepted interest's `Open request` link (href `/conversation/<id>`) carries them; existing `findMe.test.tsx` stays green.
- **`docs/plans/SEEKER-interest-inline-touch-targets.md`**, **`docs/plans/rows/1720-SEEKER-interest-inline-touch-targets.json`** — row state only.

**Not in scope:** no change to `MyRequests.tsx`, `MyRequests` / `SeekerConversation` links, `FindMeOptIn.tsx`, `FindMeToggle.tsx`, `PrivacySection.tsx`, `GoalButton`, copy, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the existing controls simply gain a phone hit box while keeping their visible size and hrefs.
- **Any entry path and account:** the `/requests` "Interested in you" accept composer for a signed-in seeker; the `/settings` Privacy "Interests in you" list; desktop appearance unchanged.
- **Accessibility and phone rules:** every named control measures at least 44x44 on a phone after the change (`max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`), with the same label and role.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in the two new test files fail before the classes and pass after; `client/src/components/requests/interestedInYou.test.tsx` and `client/src/components/offers/findMe.test.tsx` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the four files, `pnpm build` and required CI green on the exact head (D-082).
- Local fixture probe at 390x844 shows each named control at least 44x44; a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `3deef9155`: `client/src/pages/MyRequests.tsx:396`; `client/src/components/requests/InterestedInYou.tsx:24-26,177,213`; `client/src/pages/goal/settings/PrivacySection.tsx:57`; `client/src/pages/goal/settings/FindMeToggle.tsx:18-29`; `client/src/components/offers/FindMeInterests.tsx:149,152,171,176,240`; `shared/openToReferrals.ts:9`; `shared/clientRouteFlags.ts:11`; `shared/referrerSearch.ts:10`; `docs/design/DEVICE_PRINCIPLES.md:31-33`.
- D-1422, D-1311, D-1350, D-1193, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- SEEKER-interest-inline-touch-targets: todo — registered by CEO review (D-085, D-515 stand-in, seeker journey: requests, settings), 28 Dec 2026, origin/main `3deef9155`; no implementation yet.
- SEEKER-interest-inline-touch-targets: in progress — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · db6d — 2026-12-28 — branch agent/queue/seeker-interest-inline-touch-targets
- SEEKER-interest-inline-touch-targets: done — aff5af740 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · db6d — 2026-12-28 — InterestedInYou.tsx :177 Finish setup and :213 See plans; FindMeInterests.tsx :149/:171 Try again, :152 Finish setup, :176 See plans, :240 Open request carry max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center; red-first 7/7 failing in interestedInYou.touchTargets.test.tsx and findMeInterests.touchTargets.test.tsx, 21 passed across the four focused files. Probe 390x844: /requests Finish setup 76.5x44 (href /onboarding), See plans 61.3x44 (href /plans); /settings Try again 58x44 (resumes), 58x44 (quote), Finish setup 76.5x44, See plans 61.3x44, Open request 93.2x44 (href /conversation/77); 1280x900: 76.5x16, 61.3x16, 58x20, 93.2x20 (unchanged); no horizontal overflow. Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · build 0 · focused vitest 21/21. No server/API/schema/switch/env/dependency/money/login/privacy/legal change.
