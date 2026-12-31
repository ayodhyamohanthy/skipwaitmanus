# REFER-conversation-phone-decision: the pending claimed request on /conversation/:id puts Accept & connect and Pass privately below the rules and the evidence

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2000000000000000000000000000000000.md) · `agent/queue/refer-conversation-phone-decision` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer with a claimed pending request opens it from `/queue` and lands on `/conversation/:id` to accept or pass. The deciding state renders `PostRulesReview` and the shared `VouchEvidence` section before the row that starts the decision (`Accept & connect`, `Pass privately`), so on a phone the two controls sit below both blocks. The claimed review (D-585), the queue detail (D-1027) and the private review email page (D-700000000000) already put the unchanged decision block directly under the title/heading with the evidence below.

## Evidence (31 Dec 2026, origin/main `bb560662ab`; source read at the lines below)

- **The rule and the three fixed siblings.** D-585 (`REFER-review-phone-decision`, done) put the claimed-review decision block directly under the page title on a phone with the evidence below (390x844 approve and decline bottom <= 844 px, 1280x900 approve inside the first screen). D-1027 (`REFER-queue-phone-decision`, done) did the same for the queue detail through `dockPlacement="start"` (`client/src/pages/MyCompanyInbox.tsx:746`; `client/src/components/goal/GoalDetailPane.tsx:17,26,56,58`). D-700000000000 (`REFER-email-review-phone-decision`, done 31 Dec 2026; PR #7598 merge `f1efd52e61`, live `19bb99eec0`) put the unchanged decision block directly under `Decide on this referral.` and the deadline on `/email-review/:linkToken` with the summary, `PostRulesReview` and `VouchEvidence` below; live readback 390x844 Accept y=773-817 (bottom <= 844), 1280x900 y=676-716 with first decline bottom y=817, 0 horizontal overflow at 320x568. D-414 (1) asks for one goal per screen with the one primary action in thumb reach.
- **The pending conversation page is still evidence-first.** `client/src/pages/conversation/ReferrerConversation.tsx`: `deciding` at :250; inside the `GoalNextStep` at :315-345 the `deciding` order is `PostRulesReview` (:324-326), `VouchEvidence requestId={request.id}` (:327-328), then the pending opener row with `Accept & connect` (:335) and `Pass privately` (:336) at :329-338 (with the `--sw-consent-height` scroll margin from `REFER-pending-actions-consent-band`), then `PreAcceptQuestionPanel` (:341).
- **Entry path.** `client/src/pages/MyCompanyInbox.tsx`: :624,631 `claimed = item.status !== "pending" || item.isClaimedByYou` and `if (claimed) go(/conversation/${item.id})`; :352, :492, :613, :662 send claimed/decided pending rows to `/conversation/:id`.
- **Not covered** (31 Dec 2026, origin/main `bb560662ab`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): rows owning `ReferrerConversation.tsx` cover rules (`REFER-conversation-rules`), evidence (`REFER-conversation-evidence`), the accept step's focus/scroll (`REFER-conversation-accept-step-focus`), the consent band (`REFER-pending-actions-consent-band`, `REFER-accepted-actions-consent-band`), touch targets (`REFER-conversation-touch-targets`, `REFER-accept-ethics-target`), deadline (`REFER-conversation-decision-deadline`, `REFER-claim-deadline-refresh`), step-up (`REFER-conversation-stepup`, `REFER-conversation-action-stepup`), back link (`REFER-conversation-back-link`, `REFER-queue-conversation-back-link`), packet (`REFER-packet`), pass sheet (`REFER-pass-sheet-scroll`) and copy (`REFER-rules-decline-closed-copy`); none names the order of the deciding conversation's decision row against rules and evidence; the phone-decision rows own `ClaimedReview.tsx` (D-585), `MyCompanyInbox.tsx`/`GoalDetailPane.tsx` (D-1027) and `GoalEmailReviewAction.tsx` (D-700000000000) only; no open pull request touches `ReferrerConversation.tsx` (100 open pull requests' files scanned, 0 matches).
- **Why it matters.** The accept step (`Accept & connect` -> inline vouch/ethics/no-show panel) and the pass sheet both start from the opener row (:329-338). On a phone with a rules request and pinned evidence, both controls sit below the rules and evidence.

## What to build (`owns`)

- **`client/src/pages/conversation/ReferrerConversation.tsx`** — in the `deciding` state, move the unchanged pending opener row (`Accept & connect` :335, `Pass privately` :336, keeping `disabledReason={offline}`, `aria-expanded`, `aria-controls`, `aria-haspopup="dialog"`, `openerRef` and the `scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]` / `pb-[var(--sw-consent-height,0px)]` classes) directly under the heading, decision deadline and status, before `PostRulesReview` (:325) and `VouchEvidence` (:328); keep `PostRulesReview`, `VouchEvidence` and `PreAcceptQuestionPanel` (:341) below the decision row; keep every copy line, the inline accept step (no-show line, `VouchChoice`, ethics tick, Cancel/Accept), the pass sheet, `GoalNextStep`, all callbacks and API calls, gating, expiry and every other state (accepted, referred, passed, stepped back, colleague holds) unchanged; no new control, dialog or focus trap.
- **`client/src/pages/conversation/ReferrerConversation.phoneOrder.test.tsx`** (new; scaffold `ReferrerConversation.goal.test.tsx` and `ReferrerConversation.evidence.test.tsx`) — red-first checks: in the deciding state `Accept & connect` precedes `PostRulesReview` and the `Evidence` region in document order; `Pass privately` stays in the same row after it; pressing `Accept & connect` still opens the inline accept step (aria-expanded, group name, vouch/ethics gating unchanged) and the pass sheet still opens; rules and evidence still render.
- **Readback** at 390x844, 1280x900 and 320x568 on `/conversation/<id>` for a claimed pending request with rules, evidence and `noShowBan: true` (Vite dev server + Playwright, screenshots kept out of the repo root): `Accept & connect` and `Pass privately` bottoms <= 844 px at 390x844 with the rules and evidence below; both <= 900 px at 1280x900; 0 horizontal overflow at 320x568.
- **This packet** and **`docs/plans/rows/2000000000000000000000000000000000-REFER-conversation-phone-decision.json`**: status and evidence only.

No other files are owned. If the first-screen placement cannot be met without removing a required disclosure or breaking a copy pin, keep the decision row after the rules and evidence and record that evidence in the PR instead of deleting a disclosure.

## 10/10 precheck (D-437)

- **Referrer on a phone** opens a claimed pending request from `/queue` and sees the heading, deadline/status, `Accept & connect` and `Pass privately` in the first screen, with the rules, evidence and pre-accept question one scroll below; on desktop the same single-column page shows the decision row inside the first screen.
- **Any entry path and audience:** 390x844, 1280x900 and 320x568; keyboard and screen-reader names and order stay on every control; loading, error, offline, deciding, pass sheet, accept step, accepted, referred, passed, stepped back and colleague-holds states still work.
- **Truth and privacy:** no copy, price, money, login, identity or legal-text change; no request is sent before the explicit vouch answer and the official-process tick.
- **Failure stays honest:** a refused or lost accept keeps its error state and the chosen vouch answer; an offline opener keeps its disabled reason.

## Acceptance

- Red-first `ReferrerConversation.phoneOrder.test.tsx` fails before and passes after; the existing conversation tests (`ReferrerConversation.goal.test.tsx`, `ReferrerConversation.evidence.test.tsx`, `ReferrerConversation.rules.test.tsx`, `ReferrerConversation.packet.test.tsx`, `ReferrerConversation.deadlineOff.test.tsx`, `ReferrerConversation.allowance.test.tsx`, `referralConversation.stepup.test.tsx`, `referralConversation.unverified.test.tsx`, `referrerReportEntry.test.tsx`) stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, the focused vitest files and required CI on the exact head pass (D-082).
- Readback at 390x844, 1280x900 and 320x568 on `/conversation/<id>` with the full pending payload and `noShowBan: true`: 390x844 `Accept & connect` and `Pass privately` bottoms <= 844 px; 1280x900 both <= 900 px; 0 horizontal overflow at 320x568.
- No change to the accept/decline/pass calls, claim/allocation rules, the vouch or ethics requirements, the no-show rule, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order rules.

## Never

- Do not change any copy string, the `VouchChoice`, `VouchEvidence`, `PostRulesReview`, `NoShowConsequence`, `PreAcceptQuestionPanel` or pass-sheet components, the conversation server routes or payload, or the accept/pass request bodies.
- Do not touch `ClaimedReview.tsx` (D-585), `MyCompanyInbox.tsx`/`GoalDetailPane.tsx` (D-1027), `GoalEmailReviewAction.tsx` (D-700000000000), `SeekerConversation.tsx`, any login, money or privacy boundary, or any non-deciding state of the conversation page.

## Sources

- Code on origin/main `bb560662ab`: `client/src/pages/conversation/ReferrerConversation.tsx:250,315-345`; `client/src/pages/MyCompanyInbox.tsx:352,492,613,624,631,662`; `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx` (D-700000000000).
- Sibling measurements: D-585 (`docs/plans/REFER-review-phone-decision.md`), D-1027 (`REFER-queue-phone-decision`), D-700000000000 (`docs/plans/REFER-email-review-phone-decision.md`, PR #7598).
- Related rows and decisions: D-585, D-1027, D-700000000000, D-414, D-437, D-153, D-434, D-200, D-085, D-515, D-893, D-899, D-5600, D-1344, D-3101, D-9980, D-1366, D-5700.

## Status

- REFER-conversation-phone-decision: todo — registered by CEO review (D-085, D-515 stand-in, referrer journey: sign-in, review, accept on desktop and phone), 31 Dec 2026, origin/main `bb560662ab`.
- REFER-conversation-phone-decision: in progress — DeepSeek · 90df — 2027-01-01 — branch agent/queue/refer-conversation-phone-decision
