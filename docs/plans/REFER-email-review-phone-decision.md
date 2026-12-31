# REFER-email-review-phone-decision: the private review email page puts its accept/decline decision below the whole evidence stack, off the first screen

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-700000000000.md) · `agent/queue/refer-email-review-phone-decision` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer opens the private review email ("Open private review") and lands on `/email-review/<token>` to accept or decline. On a 390x844 phone the page is 2,435 px tall and `Accept & connect` sits at y=1,911–1,955 (2.26 viewport heights down), the first decline at y=1,984; on a 1280x900 desktop `Accept & connect` is at y=1,633 of a 2,219 px page. The claimed review (`/referrer?request=<id>`, D-585) and the queue detail (D-1027) already put the unchanged decision block directly under the title, with the evidence below.

## Evidence (31 Dec 2026, origin/main `18c54ff1c4`; local Vite dev server from origin/main, mocked API, Playwright Chromium at 390x844 and 1280x900; the file is unchanged from `55dd4e6a1f`)

- **The rule and the two fixed siblings.** D-585 (`REFER-review-phone-decision`, done, packet `docs/plans/REFER-review-phone-decision.md`) put the claimed-review decision block directly under the page title on a phone and required 390x844 approve and decline bottom ≤ 844 px with 1280x900 approve inside the first screen. D-1027 (`REFER-queue-phone-decision`, done) did the same for the queue detail: `dockPlacement="start"` in `client/src/pages/MyCompanyInbox.tsx:746` renders the dock first through `client/src/components/goal/GoalDetailPane.tsx:17,26,56,58`. The mobile app rule D-414 (1) asks for one goal per screen with the one primary action in thumb reach.
- **The email review page's review state is still evidence-first.** `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:426-511`: heading `Decide on this referral.` (`:432`), the deadline line (`:428`, `:434`), then in order the request summary section (`:435-463`), `PostRulesReview` (`:466`), `VouchEvidence` (`:468`), the acceptance sentence card (`:469-471`), `VouchChoice` (`:472`), the official-process checkbox (`:473-482`), `NoShowConsequence` (`:483`), the `GoalNextStep` block with `Accept & connect` (`:484-497`, button `:493`), `PostRulesDeclineChoices` (`:499`) and the three outline decline buttons (`:500-509`). `GoalFrame` (`:103-113`) is one 560 px single column at every width, so this order is the whole page at both 390 and 1280.
- **Probe (31 Dec 2026, origin/main `18c54ff1c4`; Vite dev server + Playwright Chromium from a fresh clone; mocked `/api/trpc` auth.me with `noShowBan: true` as the live `me` query carries under `NO_SHOW_BAN_ENABLED`, and a pending `/api/referrer-review-links/tok-1` payload with the ask summary (role, company, note, 2 locked files, job link), one past employer, two pinned work items and a ready AI brief; temporary script in `/tmp`, removed after the run):**
  - **390x844:** document height 2,435 px; `Decide within 30 hours` at y=227–252; request summary y=268–576; `EVIDENCE` y=613; acceptance sentence card y=1,254–1,390; `How do you know this person?` y=1,406–1,426; `I’ll refer only through…` y=1,598–1,670; `Your next step` y=1,803–1,831; `Accept & connect` y=1,911–1,955; first decline y=1,984; last decline bottom y=2,132; 0 horizontal overflow.
  - **1280x900:** document height 2,219 px; `Accept & connect` y=1,633–1,673; first decline y=1,706; last decline bottom y=1,842; 0 horizontal overflow.
  - **Evidence failing (390x844):** document height 1,882 px; `Accept & connect` top y=1,358 — still off the first screen even with the shortest evidence block.
  - The unchanged decision block from the acceptance sentence through the last decline is 878 px tall at 390; placed directly under the heading/deadline (y≈268) unchanged, `Accept & connect` would land at about y=925, so the builder must also arrange what stands between heading and Accept (for example move the 136 px acceptance card below the primary button or make its sentence the line under the heading, keeping every word) to meet the first-screen acceptance.
- **Why it matters.** The review email's button opens `/email-review/<token>` and is the direct path from the referrer's notification to a decision (`server/referrerReviewEmail.ts:22-27`; `server/poolReviewEmail.ts:136`; `server/reviewDeliveryRetry.ts:127`; `server/referralReviewDispatch.ts:52`). On a phone the two controls that record the decision sit 2.26 viewport heights down a 2,435 px page, after summary, evidence, AI brief and acceptance card; on a desktop they are below the first screen. The same defect was already filed and fixed on the claimed review and the queue detail.
- **Not covered** (31 Dec 2026; `docs/plans/rows/`, `docs/decisions/` and every open pull request's changed files checked): D-585/row 1078 owns `ClaimedReview.tsx` only; D-1027/row 1422 owns `MyCompanyInbox.tsx`/`GoalDetailPane.tsx` only; the `REFER-email-review-*` rows cover job link (D-5700), rules (D-893), evidence (D-908), no-show (D-1344), deciding state (D-5600), decision error title (D-3101), rules decline status (D-9980), post-accept (D-1366) and the decision deadline (D-2100000000) — none the order or placement of the review state's decision block; no open PR touches `GoalEmailReviewAction.tsx`. The `REFER-conversation-*` rows own `ReferrerConversation.tsx`.

## What to build (`owns`)

- **`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`** — in the `state === "review"` branch (`:426-511`), put the unchanged decision block directly under the goal heading and deadline, before the request summary, rules and evidence:
  - the acceptance sentence (`:469-471`), `VouchChoice` with neither answer preselected (`:472`), the official-process checkbox (`:473-482`), `NoShowConsequence role="referrer"` (`:483`), the `GoalNextStep` block with `Accept & connect` (`:484-497`), the rule-named decline choices (`:499`) and the three outline decline buttons (`:500-509`);
  - the request summary (`:435-463`), the deadline line, `PostRulesReview` (`:466`) and `VouchEvidence` (`:468`) follow below the decision block, keeping every state they already have;
  - keep every copy line, export, prop, route, API call, the vouch and ethics gating, the decision deadline, the step-up resume and every other state (`loading`, `error`, `deciding`, `code_required`, signed out, `approved`, `passed`, `declined`) unchanged; no new control, dialog or focus trap.
- **`client/src/pages/goal/email-review/goalEmailReview.phoneOrder.test.tsx`** (new; scaffold `goalEmailReview.test.tsx`) — red-first checks: in the review state `Accept & connect` precedes the request summary (`section[aria-label="Referral request summary"]`), `PostRulesReview` and `VouchEvidence` in document order; the vouch group, the official-process checkbox and `NoShowConsequence` precede `Accept & connect`; the three decline buttons remain after it; vouch/ethics gating, the saved vouch on accept, failure recovery and step-up resume stay green.
- **Readback** at 390x844, 1280x900 and 320x568 on `/email-review/<token>` with the full pending payload and `noShowBan: true` (Vite dev server + Playwright, screenshots kept out of the repo root): `Accept & connect` bottom ≤ 844 px at 390x844 with both vouch options and the official-process line visible in the same screen; `Accept & connect` and the first decline bottom ≤ 900 px at 1280x900; 0 horizontal overflow at 320x568.
- **This packet** and **`docs/plans/rows/700000000000-REFER-email-review-phone-decision.json`**: status and evidence only.

No other files are owned. If the first-screen placement cannot be met without removing a required disclosure or breaking a copy pin, keep the decision block after the summary and record that evidence in the PR instead of deleting a disclosure.

## 10/10 precheck (D-437)

- **Referrer on a phone** opens the private review link and sees the goal (`Decide on this referral.`), the deadline, the vouch question, the official-process line, the no-show line and `Accept & connect` in the first screen, with the summary/rules/evidence one scroll below; on desktop the same single-column page shows the decision and the first decline inside the first screen.
- **Any entry path and audience:** 390x844, 1280x900 and 320x568; keyboard and screen-reader names and order stay on every control; loading, error, offline, deciding, code_required, signed-out, approved, passed, declined and rules states still work.
- **Truth and privacy:** no copy, price, money, login, identity or legal-text change; the locked file count stays the only pre-acceptance document fact; no request is sent before the explicit vouch answer and the official-process tick.
- **Failure stays honest:** a refused or lost decision keeps its error state and the chosen vouch answer; the step-up resume still retries the same review link.

## Acceptance

- Red-first `goalEmailReview.phoneOrder.test.tsx` fails before and passes after; the existing email-review tests (`goalEmailReview.test.tsx`, `goalEmailReview.stepUp.test.tsx`, `goalEmailReview.summary.test.tsx`, `goalEmailReview.noShow.test.tsx`, `goalEmailReview.deadline.test.tsx`, `GoalEmailReviewAction.evidence.test.tsx`, `GoalEmailReviewAction.rules.test.tsx`) stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, the focused vitest files and required CI on the exact head pass (D-082).
- Readback at 390x844, 1280x900 and 320x568 on `/email-review/<token>` with the full pending payload and `noShowBan: true`: 390x844 `Accept & connect` bottom ≤ 844 px with vouch options and ethics line visible; 1280x900 `Accept & connect` and first decline bottom ≤ 900 px; 0 horizontal overflow at 320x568.
- No change to the review-link GET/POST answers, accept/decline calls, link validity or consume, the vouch or ethics requirements, the no-show rule, claim/allocation rules, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order rules.

## Never

- Do not change any copy string, the `VouchChoice`, `VouchEvidence`, `PostRulesReview` or `NoShowConsequence` components, the review-link server routes or payload, or the accept/decline request bodies.
- Do not touch `ClaimedReview.tsx` (D-585), `MyCompanyInbox.tsx`/`GoalDetailPane.tsx` (D-1027), `ReferrerConversation.tsx`, any login, money or privacy boundary, or any non-review state of the email review page.

## Sources

- Code on origin/main `18c54ff1c4`: `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:103-113,426-511`; `client/src/components/goal/GoalDetailPane.tsx:17,26,56,58`; `client/src/pages/MyCompanyInbox.tsx:746`; `server/referrerReviewEmail.ts:22-27`; `server/poolReviewEmail.ts:136`; `server/reviewDeliveryRetry.ts:127`; `server/referralReviewDispatch.ts:52`.
- Vite dev server + Playwright Chromium measurement at 390x844 and 1280x900 with mocked API payloads, 31 Dec 2026.
- Related rows and decisions: D-585, D-1027, D-414, D-437, D-153, D-434, D-200, D-085, D-515, D-2100000000, D-1344, D-5600, D-3101, D-9980, D-1366, D-5700, D-893, D-908.

## Status

- REFER-email-review-phone-decision: todo — registered by CEO review (D-085, D-515 stand-in, referrer journey: sign-in, review, accept on desktop and phone), 31 Dec 2026, origin/main `18c54ff1c4`.
