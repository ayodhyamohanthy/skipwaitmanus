# SEEKER-conversation-message-field: the seeker conversation's message field is 40 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1902.md) · `agent/queue/seeker-conversation-message-field` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a phone opens an accepted referral request at `/conversation/:id` and writes a reply in the **Message** field. The field is 40 px tall — 4 px under the owner's 44x44 phone target rule — beside a 44 px **Send** button, while the referrer conversation's identical field is already 48 px (`max-gdesk:h-12`, D-1311) and the design system's text input is 48 px on a phone.

## Evidence (28 Dec 2026, origin/main `f5f3891cd`; local build probe at 390x844 and 1280x900, mocked API; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route.
- **The seeker field.** `client/src/pages/conversation/SeekerConversation.tsx:277-296` renders the composer when `props.canMessage` is true (an accepted request: `canMessage` in `client/src/components/thread/threadModel.ts:46-49` is `isAccepted(request)`). The input at `:282-289` has `aria-label="Message"`, `placeholder="Write a reply…"`, `maxLength={3000}` and `className="h-10 min-w-0 flex-1 bg-transparent text-g-body text-g-ink outline-none placeholder:text-g-ink-3 max-gdesk:min-w-[10rem]"` — `h-10` is 40 px and there is no `max-gdesk:h-12`.
- **The referrer twin already fixed.** `client/src/pages/conversation/ReferrerConversation.tsx:461` carries the same `h-10 … max-gdesk:min-w-[10rem]` plus `max-gdesk:h-12` (48 px on a phone), added by `REFER-conversation-touch-targets` (D-1311) and pinned in `client/src/pages/conversation/ReferrerConversation.rules.test.tsx:215-234` (`expect(screen.getByLabelText("Message").className).toContain("max-gdesk:h-12")`). The design system's text input `GoalTextInput` (`client/src/components/goal/GoalField.tsx:56`) is `max-gdesk:h-12`; `GoalButton` is `max-gdesk:h-11` (`client/src/components/goal/GoalButton.tsx:54`).
- **Measured on the probe** (local `dist/public` build from main, mocked `/api`: `auth.me` signed-in seeker, `/api/company-referrals/mine` one request id 601 status `approved`, `referrerId: 55`, `referrerName: "Maya Rao"`, `/api/company-referrals/601/conversation` `{ messages: [], referenceId: null }`):
  - 390x844, `/conversation/601`: the `Message` input measures **263.3x40** (`getComputedStyle(el).height === "40px"`), while the `Send` button beside it measures **60.7x44**;
  - 1280x900, `/conversation/601`: the input measures **537.3x40** (the desktop box is unchanged by a `max-gdesk:` class).
- **Not covered** (28 Dec 2026, origin/main `f5f3891cd`; `docs/plans/rows/` and the files of the open pull requests checked): `REFER-conversation-touch-targets` (D-1311, done) named `ReferrerConversation.tsx` only; `SEEKER-request-inline-touch-targets` (D-1422, done) named `SeekerConversation.tsx:212,213,307` (Thank, Share proof, Report or block) only and its packet lists no message field; `SEEKER-touch-targets` (D-1193), `REFER-journey-touch-targets` (D-1350), `ASK-touch-targets` and `SEEKER-interest-inline-touch-targets` (D-1560) are other surfaces; no row, packet, decision or open pull request names the seeker conversation message field, and no open pull request touches `SeekerConversation.tsx`.

## What to build (`owns`)

`client/src/pages/conversation/SeekerConversation.tsx`, `client/src/pages/conversation/seekerConversation.touchTargets.test.tsx`, this packet and its row file.

- Add `max-gdesk:h-12` to the message input's `className` in `SeekerConversation.tsx:288`, keeping `h-10` for the desktop box and every other class, placeholder, `aria-label`, `maxLength` and handler unchanged, so the field is 48 px tall on a phone like the referrer twin and `GoalTextInput`.
- Red-first test in `client/src/pages/conversation/seekerConversation.touchTargets.test.tsx`: render an accepted request (`status: "approved"`, `referrerId: 77`) with `canMessage: true` and assert the `Message` input's `className` contains `max-gdesk:h-12` (fails before); keep the existing Share proof, Report or block and Thank cases green.
- **Not in scope:** no change to `ReferrerConversation.tsx`, `ReferralConversation.tsx`, copy, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the field simply reaches the design system's phone height.
- **Any entry path and account:** the accepted seeker conversation at `/conversation/:id` on 390, 320 and 1280; the desktop box stays 40 px.
- **Accessibility and phone rules:** the `Message` input measures at least 44 px tall on a phone after the change, with the same label, role and placeholder.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first test in `client/src/pages/conversation/seekerConversation.touchTargets.test.tsx` fails before (the input has no `max-gdesk:h-12`) and passes after; `client/src/pages/conversation/SeekerConversation.goal.test.tsx` stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the two files, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows the `Message` input at least 44 px tall; a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Local build probe 28 Dec 2026 at 390x844 and 1280x900 on origin/main `f5f3891cd` (mocked API, synthetic signed-in seeker): `/conversation/601` status `approved`.
- Code on main `f5f3891cd`: `client/src/pages/conversation/SeekerConversation.tsx:277-296`; `client/src/pages/conversation/ReferrerConversation.tsx:461`; `client/src/pages/conversation/ReferrerConversation.rules.test.tsx:215-234`; `client/src/components/thread/threadModel.ts:46-49`; `client/src/components/goal/GoalField.tsx:56`; `client/src/components/goal/GoalButton.tsx:54`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- D-1311, D-1422, D-1350, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- SEEKER-conversation-message-field: done — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 1d6b — 2026-12-28 — branch agent/queue/seeker-conversation-message-field: added `max-gdesk:h-12` to the accepted seeker conversation's `Message` input in `SeekerConversation.tsx:288` (48 px on a phone, `h-10` 40 px desktop unchanged, every other class, placeholder, `aria-label`, `maxLength` and handler unchanged); red-first `seekerConversation.touchTargets.test.tsx` failed before on the missing class then 3/3, `SeekerConversation.goal.test.tsx` 30/30; `pnpm check`, design-token audit, migration lint, deploy-trigger check, `pnpm build` and scope-check pass; local probe at 390x844 measures the input 263.3x48 (was 263.3x40) beside the 60.7x44 Send button, 320x700 193.3x48, 1280x900 537.3x40 unchanged, 0 px overflow; full local vitest 34,562 passed / 12 failed, of which 6 pass on isolated rerun and 4 script files (branchHygiene, classifyCiChange, syncClone, syncTidy) also fail on unmodified main here (missing local git templates and `/var` vs `/private/var` TMPDIR). Required CI, landing and the live readback follow.
