# SEEKER-onboarding-settings-targets: the onboarding Skip button and two /settings controls are below the 44x44 phone target rule

| Field | Value |
|---|---|
| Task / tier | `SEEKER-onboarding-settings-targets` / Tier 2 |
| Lane / branch | `seeker-onboarding-settings-targets` / `agent/queue/seeker-onboarding-settings-targets` |
| Depends on | none |
| Tracked issue | none open (D-1540; measured live 28 Dec 2026) |
| Checked | main `928e9aa7f`, D-1350, D-1193, D-1422, D-1470, D-437, D-153 |

**Human:** On a phone, the seeker's setup screen opens with one checklist item in edit mode: a black **Done**, then **Skip for now**. The Skip control is a 24-px-tall text line, under half the 44 px box the owner's phone rule requires. On **Settings**, the **App** section tab is 40 px wide and the Region line's **Plans** link ("Billing from another country? Switch it on Plans.") is a 16-px-tall inline link; the same `InlineLink` draws the Privacy section's "Manage assistants" link.

## Why

- Rule: `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 — every interactive target is at least 44x44 CSS px, "including chips, icon buttons, the currency toggle and anything inside a list row", checked by measuring each target's box on the route and reporting the count. The phone-only mechanism is `.g-hit`, `min-h-11`, `min-w-11` and `max-gdesk:` classes; the recent rows keep the desktop box unchanged (D-1422, D-1470, D-1350).
- **`/onboarding` "Skip for now" — 74.6x24 at 390x844 and 360x780 (live, 28 Dec 2026).** `client/src/pages/goal/onboarding/GoalOnboarding.tsx:251`:
  `<button type="button" className="inline-flex min-h-6 items-center text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink" onClick={() => setFocus(READY_CHECKLIST_SKIP)}>Skip for now</button>`
  It sits beside Done in the active editor section (`:246-252`, `active >= 0`), which opens with the first incomplete item. `::after` is `none`, so the hit box is the 24 px box. `onboardingGoal.test.tsx:118-131` pins `min-h-6` as "a 24 px target": that came from `QA-onboarding-a11y` (row 0888, done 18 Dec 2026) for axe's WCAG 2.5.8 minimum, before the owner's 44 px phone rule (21 Dec 2026, D-1350). No later row revisited it.
- **`/settings` "App" tab — 40.1x44 at 390x844.** `client/src/pages/goal/settings/GoalSettings.tsx:93-101` renders five `Settings sections` buttons with `-mb-px min-h-11 shrink-0 border-b-2 px-1.5 text-g-label transition-colors gdesk:px-3 ...`. Measured at 390x844: Region 59x44, Notifications 98.2x44, **App 40.1x44**, Privacy 61.1x44, Account 69x44 (at 1280x900 App is 52.1x44 via `gdesk:px-3`). `px-1.5` leaves "App" 3.9 px short of 44 wide; the nav is `overflow-x-auto`, so a wider tab does not push the page.
- **`/settings` Region "Plans" — 32.8x16 at 390x844 (and 1280x900).** `client/src/pages/goal/settings/RegionSection.tsx:109` renders `Billing from another country? Switch it on <InlineLink href="/plans">Plans</InlineLink>.` `client/src/pages/goal/settings/settingsParts.tsx:34-36` is `<Link href={href} className="underline underline-offset-2 hover:no-underline">`. `::after` is `none`; measured 32.8x16. The same component renders "Manage assistants" at `client/src/pages/goal/settings/PrivacySection.tsx:61` for a signed-in account.
- **Not covered** (28 Dec 2026, main `928e9aa7f`; `docs/plans/rows/` through 1700 and 102 open pull requests checked): `SEEKER-touch-targets` (D-1193) named `/explore` demand links, `/jobs` Roles, the cookie notice Privacy link, `/pricing` and `/sign-in`; `SEEKER-request-inline-touch-targets` (D-1422) named `/requests` and `/conversation/:id` only; `REFER-journey-touch-targets` (D-1350) is the referrer journey; `ASK-touch-targets` is `/ask`; `EXPLORE-results-touch-targets` is `/explore`; `PUBLIC-chrome-touch-targets` is the public header/footer and cookie choices. No row, packet, decision or open pull request names the onboarding Skip button, the settings section tabs or the settings `InlineLink`.

## What to build (`owns`)

`client/src/pages/goal/onboarding/GoalOnboarding.tsx`, `client/src/pages/onboardingGoal.test.tsx`, `client/src/pages/goal/settings/GoalSettings.tsx`, `client/src/pages/goal/settings/settingsParts.tsx`, `client/src/pages/settingsGoal.test.tsx`, this packet and its row file.

- **`GoalOnboarding.tsx:251`** — add `max-gdesk:min-h-11` to the Skip button class (keep `inline-flex min-h-6 items-center` and every other class, the label, the click handler and its placement). Phone height becomes 44 px; desktop stays 24 px.
- **`GoalSettings.tsx:100`** — add `max-gdesk:min-w-11` to the section tab class so the "App" tab is at least 44 px wide on a phone; the other four tabs are already wider and the desktop box (`gdesk:px-3`) is unchanged.
- **`settingsParts.tsx:34-36`** — give `InlineLink` the phone hit-area classes the seeker conversation links carry: `underline underline-offset-2 hover:no-underline max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`. This covers the Region "Plans" link (`RegionSection.tsx:109`) and the Privacy "Manage assistants" link (`PrivacySection.tsx:61`) at phone widths with no desktop change.
- **Red-first tests**:
  - `onboardingGoal.test.tsx:118-131`: assert the rendered Skip button's class contains `max-gdesk:min-h-11` beside the existing `min-h-6` and `inline-flex` assertions (fails before: the class is absent); keep the aria-label and visible-text checks.
  - `settingsGoal.test.tsx`: assert every `Settings sections` tab button's class contains `max-gdesk:min-w-11` and that the rendered Region "Plans" link carries `max-gdesk:min-h-11` (fails before); keep the existing tab-order, label and signed-out Region/App checks green.
- No copy, href, route, handler, state, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change. Keep the desktop boxes unchanged (`max-gdesk:` only), matching D-1422 and D-1470.

## 10/10 precheck (D-437)

- **Truth (D-153):** every label, href and sentence stays as it is; only the phone hit area grows to the 44x44 rule the owner set.
- **Any device and entry path:** the onboarding Skip is reachable on `/onboarding` when an item editor is open (signed out and signed in); the settings tabs and Region link are reachable on `/settings` (signed out default section) and `/settings?section=privacy` for a signed-in account.
- **Phone and desktop:** at 390x844 and 360x780 all three targets measure at least 44 px in the constrained dimension; at 1280x900 the boxes stay as measured (74.6x24 Skip, 52.1x44 App tab, 32.8x16 Plans) and no layout shifts; 320x568 shows no horizontal overflow.
- **Empty, error and offline states:** unchanged — no state, fetch or error path is touched.
- **No new cost or risk:** class changes only; no new dependency, storage, network call or data read.
- **Would a person thank us:** a phone user taps Skip or Plans without missing the 16-24 px line; nothing about the product's words or behaviour changes.

## Acceptance

- Red-first tests fail before (no `max-gdesk:min-h-11` on Skip, no `max-gdesk:min-w-11` on the tabs, no `max-gdesk:min-h-11` on the Plans link) and pass after; `client/src/pages/onboardingGoal.test.tsx`, `client/src/pages/profileSetup.test.tsx`, `client/src/pages/settingsGoal.test.tsx`, `client/src/pages/goal/settings/regionSection.language.test.tsx` and all existing settings/onboarding suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI on the exact head pass (D-082).
- A 390x844 and 1280x900 measurement (or the repo's own component test plus the screenshot) shows the three targets at least 44 px on the phone and the desktop unchanged.
- No copy, href, route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Main `928e9aa7f`: `client/src/pages/goal/onboarding/GoalOnboarding.tsx:246-252,251,268`; `client/src/pages/onboardingGoal.test.tsx:118-131`; `client/src/pages/goal/settings/GoalSettings.tsx:93-101,100`; `client/src/pages/goal/settings/settingsParts.tsx:34-36`; `client/src/pages/goal/settings/RegionSection.tsx:109`; `client/src/pages/goal/settings/PrivacySection.tsx:61`; `client/src/pages/settingsGoal.test.tsx:128-129`.
- Rule and siblings: `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2; D-1350 `REFER-journey-touch-targets`; D-1193 `SEEKER-touch-targets`; D-1422 `SEEKER-request-inline-touch-targets`; D-1470 `REFER-invite-copy-target`; row `0888-QA-onboarding-a11y` (done); D-437, D-153, D-434, D-200, D-085, D-515.
- Live measurements, 28 Dec 2026 (https://skipwait.me, fresh Playwright Chrome contexts, 390x844 / 360x780 / 1280x900, signed out): `/onboarding` Skip 74.6x24 at all three, `::after` none; `/settings` App tab 40.1x44 at 390x844 (52.1x44 at 1280x900), other tabs 59-98.2x44; `/settings` Region Plans link 32.8x16 at 390x844 and 1280x900, `::after` none.

## Status

- SEEKER-onboarding-settings-targets: registered by CEO review (D-085, D-515 stand-in, seeker journey focus) as D-1540 on `docs/ceo-review-onboarding-settings-targets-20261228`; `todo`, no implementation yet.
- SEEKER-onboarding-settings-targets: in progress — DeepSeek V4.1 Flash · 6b97 — 2026-12-28 — branch agent/queue/seeker-onboarding-settings-targets.
- SEEKER-onboarding-settings-targets: done — cf475e5f0 — DeepSeek V4.1 Flash · 6b97 — 2026-12-28 — branch agent/queue/seeker-onboarding-settings-targets. Skip for now gains `max-gdesk:min-h-11` (desktop stays 24 px), every settings section tab gains `max-gdesk:min-w-11` (App reaches 44 px wide on a phone) and `InlineLink` gains `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` (Region Plans and Privacy Manage assistants); red-first onboardingGoal.test.tsx and settingsGoal.test.tsx failed on the missing classes and pass after; focused onboarding/settings suites 4 files 51/51; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` exit 0. Exact-head CI follows. No copy, href, route, API, server, schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal or ranking-order change.
