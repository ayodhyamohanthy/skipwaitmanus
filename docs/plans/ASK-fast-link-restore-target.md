# ASK-fast-link-restore-target: the /ask fast-link dropped notice's "Put the link back" button is 20 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2101.md) · `agent/queue/ask-fast-link-restore-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a phone follows a personal fast-track link from a verified employee at one company, pastes a job link for another company on `/ask`, and chooses **Ask at <company> without the link**. The notice then says the link was dropped and offers **Put the link back** — a 20 px-tall inline text button, while the two choices one tap earlier are 44 px tall.

## Evidence (28 Dec 2026, origin/main `77e9bcc2f`; local build probe at 390x844 and 1280x900, mocked API; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route.
- **The notice and its two states.** `client/src/pages/Ask.tsx:164-177` renders `data-testid="fast-link-notice"` when `composer.fastLinkNotice` is set. In the `mismatch` state (`:166-174`) the two choices at `:171-172` carry `g-hit inline-flex min-h-11 items-center rounded-g-control border border-g-control-edge px-3 text-g-label font-medium text-g-ink` — a 44 px phone box. In the `dropped` state (`:176`) the sentence ends with `<button type="button" onClick={composer.fastLinkNotice.restore} className="font-semibold underline underline-offset-2">Put the link back</button>` — no `g-hit`, no `min-h-11`, no `max-gdesk:` sizing.
- **How a seeker reaches it.** A personal fast-track link pins the ask to its referrer's company (`useAskComposer.tsx:642-656`): pasting a job link for another company shows the mismatch notice, and choosing "Ask at <company> without the link" sets `droppedFastLink` and renders the dropped notice with "Put the link back" (the existing test `client/src/pages/explore/askPinnedFastLink.test.tsx:71` clicks it).
- **Measured on the probe** (local `dist/public` build, mocked `/api`: `/api/referrer-fast-track/<code>` → `{ link: { companyDomain: "netskope.com", isActive: true } }`, `/api/companies` with Netskope and Wipro, `/ask?fast=<code>`, a Wipro job link typed and blurred, then "Ask at Wipro without the link" clicked):
  - 390x844: the `Put the link back` button measures **103.5x20** (`display: inline-block`, class `font-semibold underline underline-offset-2`);
  - 1280x900: the same **103.5x20** (the desktop box must stay unchanged by a `max-gdesk:` class).
- **Not covered** (28 Dec 2026, origin/main `77e9bcc2f`; `docs/plans/rows/` and the files of the open pull requests checked): no row, packet, decision or open pull request names "Put the link back" or the fast-link notice; `ASK-touch-targets` (D-1092, done) covered `PinnedWorkPicker.tsx` and `EvidenceChoices.tsx` only; `SEEKER-touch-targets` (D-1193) covered `/explore` demand links, `/jobs` Roles, the cookie Privacy link, `/pricing` and `/sign-in`; `SEEKER-request-inline-touch-targets` (D-1422) covered `/requests` and `SeekerConversation.tsx`; no open pull request touches `Ask.tsx`.

## What to build (`owns`)

`client/src/pages/Ask.tsx`, `client/src/pages/explore/askPinnedFastLink.test.tsx`, this packet and its row file.

- Give the "Put the link back" button at `Ask.tsx:176` a 44 px phone hit area (`max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`, or `g-hit`), keeping its label, `onClick={composer.fastLinkNotice.restore}` handler, the surrounding sentence and the desktop box unchanged.
- Red-first test in `client/src/pages/explore/askPinnedFastLink.test.tsx`: after clicking "Ask at Wipro without the link", assert the `Put the link back` button's class carries the phone hit-area class (fails before); keep the existing mismatch/drop/restore case green.
- **Not in scope:** no change to `useAskComposer.tsx`, copy, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the button simply reaches the 44 px phone target the two choices beside it already meet.
- **Any entry path and account:** the `/ask?fast=<code>` dropped notice on 390, 320 and 1280; the desktop box stays 20 px.
- **Accessibility and phone rules:** the `Put the link back` button measures at least 44 px tall on a phone after the change, with the same label, role and handler.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first test in `client/src/pages/explore/askPinnedFastLink.test.tsx` fails before (the button has no phone hit-area class) and passes after; the suite stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the file, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows the `Put the link back` button at least 44 px tall; a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Local build probe 28 Dec 2026 at 390x844 and 1280x900 on origin/main `77e9bcc2f` (mocked API, `/ask?fast=<code>` with a Wipro job link and the drop clicked).
- Code on main `77e9bcc2f`: `client/src/pages/Ask.tsx:164-177`; `client/src/pages/explore/useAskComposer.tsx:642-656`; `client/src/pages/explore/askPinnedFastLink.test.tsx:71`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- D-1092, D-1193, D-1422, D-1350, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- ASK-fast-link-restore-target: registered — DeepSeek V4.1 Flash 1214 · aebe — 2026-12-28 — branch docs/ceo-review-ask-fast-link-restore-20261228
- ASK-fast-link-restore-target: in progress — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 3acc — 2026-12-28 — branch agent/queue/ask-fast-link-restore-target
- ASK-fast-link-restore-target: done — 14f1b4f21 — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 3acc — 2026-12-28 — branch agent/queue/ask-fast-link-restore-target; `Ask.tsx:176`'s Put the link back button gains `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` keeping its label, handler and desktop 20px box; red-first `askPinnedFastLink.test.tsx` 1 failed / 0 passed before and 1/1 after; `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass; local 390x844/1280x900 build probe: button 103.5x44.0 at 390 (inline-flex/44px) and 103.5x20.0 at 1280 (inline-block/20px); live readback after deploy unverified.
