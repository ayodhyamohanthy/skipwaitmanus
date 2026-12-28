# REFER-wall-job-row-targets: the "Roles you refer for" job rows' tick and job link are 20 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4601.md) · `agent/queue/refer-wall-job-row-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer opens `/referrer-home` or `/referrer-setup` on a phone and ticks the roles they will refer for in the "Roles you refer for" panel. The tick checkbox is 20x20 and its title label is one 20px text line; the "View job posting" link is a 20px text line. The panel's search input, location select, policy chips, "Show my first name" label and buttons all meet the owner's 44x44 phone target rule; the job row's tick and job link do not.

## Evidence (28 Dec 2026, origin/main `6bc5106be`; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route. `client/src/index.css:426` sets `--g-touch: 44px`; `:493-494` `.g-hit` gives a 44px `::after` hit area.
- **The two misses in the job row.** `client/src/components/wall-picks/WallCareerJobRow.tsx:38-47` renders the tick as `<input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-g-ink" …>` — `size-5` is 20x20; `:49` renders the title as `<label htmlFor={inputId} className="block cursor-pointer text-g-label font-semibold text-g-ink">` — `text-g-label` is 14px/20px (`client/src/index.css:377`), so the label's clickable box is one 20px line; `:55` renders `<a href={job.applyUrl} target="_blank" rel="noreferrer" className="font-medium text-g-ink underline underline-offset-2">View job posting</a>` — `text-g-meta` is 13px/20px (`:378`) and it carries no `g-hit`, `min-h-11` or `max-gdesk:` sizing.
- **The sibling controls already meet 44px.** `GoalSearchInput` is `h-11 … max-gdesk:h-12` (`GoalSearchInput.tsx:19`); the location select is `h-11 … max-gdesk:h-12` (`WallCareersPicksPanel.tsx:193`); the policy chips are `GoalFilterChip` with `g-hit` (`GoalFilterChip.tsx:13`); the "Show my first name" label is `min-h-11` (`WallCareersPicksPanel.tsx:202`); the buttons are `GoalButton` (`max-gdesk:h-11`). The job row's tick and job link are the two controls left out.
- **Where the panel mounts.** `GoalReferrerHome.tsx:410` (`/referrer-home`) and `GoalReferrerSetup.tsx:298` (`/referrer-setup`) render `WallCareersPicksPanel` — the referrer supply surface where a verified employee ticks the roles they will refer for (D-568).
- **Not covered** (28 Dec 2026, origin/main `6bc5106be`; rows on main and the files of the open pull requests checked): `WALL-refer-from-careers` (D-568) built the panel; `REFER-wall-policy-no-alert` (D-4001, row 4100) is the policy-no alert, not target sizes; `REFER-journey-touch-targets` (D-1350) covered `/referrer-setup`'s chips and `/referrer-home`'s quick links; `REFER-setup-controls-targets` (D-1364) covered the setup selects/ranges and the invite back link; no row, packet, decision or open PR names the wall job row's tick checkbox/label or "View job posting" link. No open PR touches `WallCareerJobRow.tsx` or `WallCareersPicksPanel.tsx`.

## What to build (`owns`)

`client/src/components/wall-picks/WallCareerJobRow.tsx`, `client/src/components/wall-picks/wallCareersPicksPanel.test.tsx`, this packet and its row file.

- In `WallCareerJobRow.tsx`, give the tick control a 44px phone target — make the title label `flex min-h-11 items-center` (or `max-gdesk:min-h-11`) and/or wrap the checkbox in a 44px hit area (for example a `<label>` with `min-h-11` containing the checkbox and title), keeping the checkbox's accessible name "Refer for <role>", the label's click behavior and the desktop boxes unchanged.
- Add `g-hit` to the "View job posting" link (or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`) so its phone hit area is 44px, keeping the link's href, target, rel and text unchanged.
- Red-first tests in `client/src/components/wall-picks/wallCareersPicksPanel.test.tsx`: the tick control's label/wrapper carries the phone hit-area class (`min-h-11`/`g-hit`) and the "View job posting" link carries `g-hit` (fails before); keep the existing policy/tick/untick/cap/closed-job/step-up/error/offline cases green.
- **Not in scope:** no change to the server, API shape, copy, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the controls simply gain the phone hit expansion the sibling controls already have.
- **Any entry path and account:** the "Roles you refer for" panel on `/referrer-home` and `/referrer-setup` at 390, 320 and 1280; the desktop boxes stay unchanged.
- **Accessibility and phone rules:** the tick control and the "View job posting" link measure at least 44px tall on a phone after the change, with the same label, role, href and handler.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in `client/src/components/wall-picks/wallCareersPicksPanel.test.tsx` fail before (the tick control and the "View job posting" link have no phone hit-area class) and pass after; the suite stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the file, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows the tick control and the "View job posting" link at least 44 px tall (box or `g-hit`); a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `6bc5106be`: `client/src/components/wall-picks/WallCareerJobRow.tsx:38-57`, `client/src/components/wall-picks/WallCareersPicksPanel.tsx:193,202`, `client/src/components/goal/GoalFilterChip.tsx:13`, `client/src/components/goal/GoalSearchInput.tsx:19`, `client/src/index.css:377-378,426,493-494`, `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- Related rows and decisions: D-064, D-568, D-1350, D-1364, D-1368, D-1193, D-1422, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-wall-job-row-targets: registered — DeepSeek V4.1 Flash 1214 · 7857 — 2026-12-28 — branch docs/ceo-review-refer-wall-job-row-targets-20261228
- REFER-wall-job-row-targets: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 2da5 — 2026-12-28 — branch agent/queue/refer-wall-job-row-targets
- REFER-wall-job-row-targets: verification re-sync — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · c3fb — 2026-12-28 — PR #6606 (head f8282b22ea; 18 checks pass, 2 skip; main CI green) merged as 6531094e7: `WallCareerJobRow.tsx:49` label carries `max-gdesk:flex max-gdesk:min-h-11 max-gdesk:items-center` (phone only, `<641px`) and `:55` the "View job posting" link carries `g-hit` (`.g-hit::after` = `max(100%, var(--g-touch))` 44px, `client/src/index.css:493-494`); the red-first `wallCareersPicksPanel.test.tsx` case pins both classes and the file passes 13/13 on current origin/main; no server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change. Live acceptance leg UNVERIFIED: live web and API both measured `aba3e61304` at 15:21Z, which does not contain `6531094e7` (deploy lags main), and the 390x844 / 1280x900 panel readback needs that deploy and a signed-in referrer session. Row stays open on fresh carrier `agent/queue/refer-wall-job-row-targets-20261228`; next session verifies the live readback once deployed and does not rebuild.
- REFER-wall-job-row-targets: done — DeepSeek V4.1 Flash · 0e00 — 2026-12-28 — branch `agent/queue/refer-wall-job-row-targets-20261228` (merged as `6531094e7`, PR #6606). Live acceptance verified on release `c9ebfc76` (live web and API both `c9ebfc76`, which contains `6531094e7`): the live chunk `/assets/WallCareersPicksPanel-SegWOuMl.js` carries the label classes `max-gdesk:flex max-gdesk:min-h-11 max-gdesk:items-center` and the "View job posting" link's `g-hit`; Live QA (signed in) run 52353386547, artifact `live-qa-c9ebfc765db7b12f91ee8d1ddd0e0217e061ab47`, signed in as the demo referrer (ok) and captured `/referrer-home` and `/referrer-setup` at 1280, 390 and 320 with status 200, 0 fails and 0 findings, showing the "Roles you refer for" panel mounted. The demo company has no open catalog jobs ("No open jobs are listed for reviewer.skipwait.me yet."), so the job row itself was not measurable live; a local fixture probe of the real component on this branch measured 390x844: label 44 px, link `::after` 44 px (box 20 px), checkbox 20x20, overflow 0; 1280x900: label 20 px unchanged, link `::after` 44 px, overflow 0. Focused vitest `wallCareersPicksPanel.test.tsx` 13/13. No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.
