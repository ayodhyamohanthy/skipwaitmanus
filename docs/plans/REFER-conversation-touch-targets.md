# REFER-conversation-touch-targets: the referrer conversation and queue detail's inline links and message field are under the 44x44 phone target rule

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · L2.** Decision `D-1311` (decision file `docs/decisions/D-1311.md`) · `agent/queue/refer-conversation-touch-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer on a phone reviews a request in the queue, opens the role to read the job posting, accepts, then opens the resume and writes a message on the conversation page. The links that do that are 16-20px tall (their text box, with no 44px hit area), below the owner's 44px minimum; the message field is 40px tall while the design system's text input is 48px on a phone. Each miss is small and the fix is a class per control.

## Evidence (27 Dec 2026, main `461f8e71e`; source files unchanged since the measured `4a6bd0d27`)

Measured with the repo's own fixture-based Playwright harness (fictional API fixtures only; no real person, company or file) at 390x844 and 320x568, after `document.fonts.ready`:

| Surface | Target | Source | 390x844 | 320x568 |
|---|---|---|---|---|
| `/queue?request=7` | "Job posting" link `careers.quillmint.example/jobs/4482` | `MyCompanyInbox.tsx:616` (`ml-2 text-g-ink underline underline-offset-2`) | 230.6x16 @y864 | 230.6x16 @y1034 |
| `/queue?request=7` | Pinned-work title link `Checkout reconciliation case study` | `VouchEvidence.tsx:102` (`block truncate text-g-label ...`) | 240.9x20 @y1247 | 236.4x20 @y1477 |
| `/conversation/601` pending | "Official job posting" link | `ReferrerConversation.tsx:259` (`inline-flex items-center gap-1 underline underline-offset-2`) | 137.4x20 @y216 | 137.4x20 @y252 |
| `/conversation/601` pending | "Report or block" link | `ReferrerConversation.tsx:472` (`underline underline-offset-2`) | 305.2x36 union; two 16px fragments (43x16 @y1140, 51x16 @y1160) | 97.2x16 @y1248 |
| `/conversation/601` accepted | Resume attachment link `Asha_Rao_Resume.pdf` | `ReferrerConversation.tsx:419` (`underline underline-offset-2`) | 146.2x16 @y1032 | 146.2x16 @y1052 |
| `/conversation/601` accepted | Message input | `ReferrerConversation.tsx:454` (`h-10 ...`) | 263x40 @y1416 | 193x40 @y1460 |
| `/conversation/601` accepted | "Share proof" link | `ReferrerConversation.tsx:473` (`underline underline-offset-2`) | 74x16 @y1610 | 74x16 @y1654 |

Fixtures: `design/goal-ui/captures/refer-queue-phone/fixtures/queue__pending.json`, `design/goal-ui/captures/conversation/fixtures/conversation__pending.json` and `...__referrer-accepted.json`.

- **Rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2: every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route. None of the links carries `g-hit`, `min-h-11` or padding that meets the rule. The message input's `h-10` is 40px, while `GoalTextInput` is `max-gdesk:h-12` (`GoalField.tsx:55`).
- **Siblings already at 44px.** `GoalButton` is `max-gdesk:h-11` (`GoalButton.tsx:54`); `GoalTextInput` is `max-gdesk:h-12` (`GoalField.tsx:55`); `VouchChoice` labels are `min-h-11` (`VouchChoice.tsx:27`); the claimed review's job link row is `p-3` and measures 44px (`ClaimedReview.tsx:124`).
- **Claimed review passes.** `/referrer?request=9` (`design/goal-ui/captures/refer-review-phone/fixtures/claimed-review__pending.json`) has no under-44 target in the page except the shell's "Go to asking" link 92.5x18 (`SignedInWelcome.tsx:57-63`, out of scope) and the 16x16 inputs that sit inside `min-h-11` labels.
- **Precedents.** `REFER-signin-touch-targets`, `REFER-workspace-nav-touch-targets`, `REFER-password-form-touch-targets`, `ASK-touch-targets`, `EXPLORE-company-touch-targets`, `PUBLIC-chrome-touch-targets`, `SEEKER-touch-targets`.
- **No coverage.** No row, packet, decision or open PR names these targets (board 1,594 rows and open pull requests checked 27 Dec 2026 06:45Z). `REFER-accept-ethics-target` (D-1303) owns the ethics labels at `ReferrerConversation.tsx:306` and `MyCompanyInbox.tsx:597`; open PR #5849 (`REFER-queue-accept-consent-band`) owns the `#queue-accept-step` container at `MyCompanyInbox.tsx:576` — different lines and elements.

## What to build (`owns`)

- **`client/src/pages/conversation/ReferrerConversation.tsx`** — give the four links at `:259` (Official job posting), `:419` (resume attachment), `:472` (Report or block) and `:473` (Share proof) a 44px phone hit box (`max-gdesk:min-h-11` with `items-center`/`inline-flex` as needed, or `.g-hit`), and the message input at `:454` `max-gdesk:h-12`. Keep the statement's wrapping sensible at 390/320, desktop boxes unchanged, and hrefs, copy, states and behaviour untouched. If `.g-hit` is used on the adjacent footer links, check their expanded boxes do not overlap each other.
- **`client/src/pages/MyCompanyInbox.tsx`** — give the `:616` "Job posting" anchor a 44px phone hit box (`max-gdesk:min-h-11` with inline alignment, or `.g-hit`).
- **`client/src/components/referrer-review/VouchEvidence.tsx`** — give the `:102` pinned-work title anchor a 44px phone hit box without changing its truncation or desktop layout (e.g. `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` keeping `truncate`).
- **Tests (red-first)** — pin the phone classes in `client/src/pages/conversation/ReferrerConversation.rules.test.tsx`, `client/src/pages/myCompanyInbox.acceptStep.test.tsx` and `client/src/components/referrer-review/vouchEvidence.test.tsx`; keep the existing behaviour tests green.
- **`docs/plans/REFER-conversation-touch-targets.md`**, **`docs/plans/tasks/1491-REFER-conversation-touch-targets.json`**, **`docs/plans/assignments.json`** — row state only.

Not in scope: any change to the review/accept flow, wording, validation, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order; no change to the accept-step labels (`REFER-accept-ethics-target`), the queue accept-step container (#5849) or the signed-in shell's "Go to asking" link.

**Shared file notice:** `client/src/pages/conversation/ReferrerConversation.tsx` and `client/src/pages/MyCompanyInbox.tsx` are also owned by `REFER-accept-ethics-target` (row `todo` on main, D-1303), and `client/src/pages/MyCompanyInbox.tsx` by open PR #5849 (`REFER-queue-accept-consent-band`, registration). The changes are on different lines; merge the latest main before landing and keep all.

## Acceptance

- Red-first: the new phone-class assertions fail before the class change and pass after; `pnpm vitest run client/src/pages/conversation/ReferrerConversation.rules.test.tsx client/src/pages/myCompanyInbox.acceptStep.test.tsx client/src/components/referrer-review/vouchEvidence.test.tsx` passes; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the required CI on the exact head pass (D-082).
- Measured readback after the change (fixture harness at 390x844 and 320x568, and live at 390 signed in): every listed target's box is at least 44px in both dimensions; 320 shows no horizontal overflow or overlap; desktop 1280 boxes and layout are unchanged; no copy, href or API change.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/pages/conversation/ReferrerConversation.tsx:259,419,454,472,473`; `client/src/pages/MyCompanyInbox.tsx:616`; `client/src/components/referrer-review/VouchEvidence.tsx:102`; `client/src/components/goal/GoalField.tsx:55`; `client/src/components/goal/GoalButton.tsx:54`; `client/src/components/referrer/VouchChoice.tsx:27`; `client/src/components/referrer/ClaimedReview.tsx:124`; `client/src/components/goal/SignedInWelcome.tsx:57-63`.
- Fixture harnesses: `design/goal-ui/captures/refer-queue-phone/` (queue pending), `design/goal-ui/captures/conversation/fixtures/` (conversation pending and referrer-accepted), `design/goal-ui/captures/refer-review-phone/` (claimed review pending).
- `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2; D-437, D-153, D-434, D-200, D-085, D-515; D-1182, D-1183, D-1184; D-1303 (`REFER-accept-ethics-target`); open PR #5849.

## Status

- REFER-conversation-touch-targets: in progress — DeepSeek V4.1 Flash 1214 · 7b9e — 2026-12-27 — branch agent/queue/refer-conversation-touch-targets.
- Re-synced to D-1312 (D-202, 27 Dec 2026, session `DeepSeek V4.1 Flash 1214 · 057e`): D-1296, D-1297, D-1299, D-1300, D-1301, D-1302, D-1303, D-1304, D-1307, D-1310, D-1311 and D-1312 were read in full. Every one except D-1311 registers a different row; D-1311 is this row's own registration (the source of this packet). Scope, owns, dependencies, acceptance and the row's `todo` state are unchanged by the re-sync.
- REFER-conversation-touch-targets: done — verification re-sync (D-942) by `new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · f7a8`, 27 Dec 2026: latest landed report `f226dcd30` names PR #5968 merged as `89ea784f1` (on `origin/main`, exact-head CI all green, fixture readback 390/320 targets ≥44px with overflow 0, desktop 1280 boxes unchanged); row `status` set to `done` in `docs/plans/assignments.json` with `syncedTo`, `owns` and `note` preserved.
