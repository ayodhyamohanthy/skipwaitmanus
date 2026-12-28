# SETTINGS-region-plans-target: the Region footnote's Plans link is 33 px wide on a phone

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9980.md) · `agent/queue/settings-region-plans-target` · no dependencies. Implementation needs a separate assignment.

**Human:** On a phone, the Settings Region footnote reads "Billing from another country? Switch it on Plans." D-1540 gave the `Plans` link the 44 px height but not a minimum width, so the link is a 33 px-wide tap box on a phone — under the owner's measured 44x44 phone-target rule.

## Evidence (29 Dec 2026; origin/main `e87d23250`; local Vite probe of origin/main at 390x844, 320x568 and 1280x900; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target is at least 44x44 CSS px, including chips, icon buttons, the currency toggle and anything inside a list row; the check measures each target's box on the route.
- **The shared `InlineLink` and the `Plans` link are 33.1 px wide.** `client/src/pages/goal/settings/settingsParts.tsx:34-35`: `export function InlineLink({ href, children })` renders `<Link href={href} className="underline underline-offset-2 hover:no-underline max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">{children}</Link>`. D-1540 (`SEEKER-onboarding-settings-targets`, row 1720) added the 44 px height classes only. `client/src/pages/goal/settings/RegionSection.tsx:109` renders `Billing from another country? Switch it on <InlineLink href="/plans">Plans</InlineLink>.` Measured on the local probe at 390x844: **33.1x44** (x 146, y 930); at 320x568: **33.1x44** (x 89, y 970); at 1280x900: **32.8x16**; `::after` content `none`, no `g-hit`, no minimum width.
- **The same component's other caller passes today.** `client/src/pages/goal/settings/PrivacySection.tsx:61` renders `<InlineLink href="/assistants">Manage assistants</InlineLink>` (longer label, already wider than 44), so adding the minimum width to `InlineLink` leaves it unchanged and fixes the Region link.
- **Not covered** (29 Dec 2026, origin/main `e87d23250`; `docs/plans/rows/`, `docs/decisions/` and the changed files of the open pull requests checked): `SETTINGS-inline-controls-targets` (D-9700, row 9700, todo) covers the Privacy `Company to hide from` input, its load-error `Try again` and Account's `How account deletion works`, not the Region `Plans` link; `SEEKER-onboarding-settings-targets` (D-1540, done) added the `InlineLink` height classes only and its acceptance asked for every target >= 44x44; `SEEKER-touch-targets` (D-1193) is `/explore` demand links, `/jobs` Roles, cookie Privacy, `/pricing` and `/sign-in` links; no row, packet, decision or open PR names a width on `settingsParts.tsx:35` or the Region `Plans` link.

## What to build (`owns`)

`client/src/pages/goal/settings/settingsParts.tsx`, `client/src/pages/settings.region.test.tsx`, this packet and its row file.

- `settingsParts.tsx:35`: add `max-gdesk:min-w-11 max-gdesk:justify-center` to `InlineLink` (keeping the existing height classes), so the Region `Plans` link is 44x44 on a phone; a longer `InlineLink` such as Privacy's `Manage assistants` keeps its text width; the desktop 32.8x16 box is unchanged.
- Red-first pin in `client/src/pages/settings.region.test.tsx`: the rendered `Plans` link carries `max-gdesk:min-w-11` (fails before, passes after); existing cases stay green.
- **Not in scope:** no change to copy, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no new interactive wrapper.

## 10/10 precheck (D-437)

- **Truth (D-153):** the sentence, the link and its href `/plans` are unchanged; only the phone box grows.
- **Any entry path and device:** signed out and signed in on `/settings` at 390, 320 and 1280; the Region section and its footnote render the same in every state.
- **Accessibility and phone rules:** the link keeps its link role and name `Plans`; no new interactive wrapper; no horizontal overflow at 320, 360 or 390 (measured 0 on the unaffected layout).
- **Empty, error, offline:** the Region section has no loading/error state change; nothing added.

## Acceptance

- Red-first pin in `settings.region.test.tsx` fails before and passes after; the file stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `settings.region.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Readback at 390x844, 320x568 and 1280x900 on `/settings`: the Region `Plans` link is at least 44x44 on phones; 1280 box unchanged (32.8x16); overflow 0.
- No API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `e87d23250`: `client/src/pages/goal/settings/settingsParts.tsx:34-35`; `client/src/pages/goal/settings/RegionSection.tsx:109`; `client/src/pages/goal/settings/PrivacySection.tsx:61`; `client/src/pages/settingsGoal.test.tsx:132`; `docs/design/DEVICE_PRINCIPLES.md:31-33`.
- Local Vite probe of origin/main `e87d23250` at 390x844, 320x568 and 1280x900 (signed out and with a mocked signed-in auth): Region `Plans` link 33.1x44 at 390 and 320, 32.8x16 at 1280; `::after` content `none`; overflow 0.
- Related rows and decisions: D-9980, D-1350, D-1368, D-1540, D-9700, D-1193, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- SETTINGS-region-plans-target: done — 8589a45ba — ZCode DeepSeek V4.1 Flash · 5e0a — 2026-12-29 — branch agent/queue/settings-region-plans-target — `settingsParts.tsx`: `InlineLink` gains `max-gdesk:min-w-11 max-gdesk:justify-center` beside its existing height classes (the Region footnote's `Plans` link is 44x44 on phones; longer `InlineLink` labels keep their text width; desktop box unchanged); red-first pin in `settings.region.test.tsx` failed before (`expected … to contain 'max-gdesk:min-w-11'`) and passes after (4/4); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; local fixture probe at 390x844 and 320x568 shows the Plans link 44x44 with 0 overflow, 1280x900 keeps 32.8x16; live readback pending deploy (unverified).
