# REFER-email-review-no-show: the private review email link's accept page never shows the no-show consequence before Accept

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1344.md) · `agent/queue/refer-email-review-no-show` · no dependencies. Implementation needs a separate assignment.

**Human:** D-1141 (5) says the no-show consequence is shown "to a referrer before they accept, so the ladder is a warning first", and the ladder is live (`NO_SHOW_BAN_ENABLED` is `"true"`, `wrangler.jsonc:147`). Three referrer accept surfaces show the policy's own line before the commit: the claimed review on `/referrer?request=<id>`, the `/queue` accept step and the conversation accept step. The fourth — the private review page a referrer reaches from the review email link (`/email-review/:linkToken`) — accepts the referral with **no warning at all**: `GoalEmailReviewAction.tsx` renders the vouch question, the official-process checkbox and `Accept & connect` without `NoShowConsequence`. A referrer who accepts there is bound to a rule they were never told about. The same page's official-process checkbox line is also the one accept line without the 44px phone box the other three carry.

## Evidence (27 Dec 2026; main `e1601ab83`)

- **The warning and its switch.** `client/src/components/trust/NoShowConsequence.tsx:13-18` renders `NO_SHOW_CONSEQUENCE_REFERRER` (`shared/noShowPolicy.ts:185-186`) while `useNoShowBan()` (`client/src/lib/noShowBan.ts`; the session's `noShowBan` at `client/src/_core/auth.tsx:173`, from the same `NO_SHOW_BAN_ENABLED` read that decides whether the routes exist) is true, and nothing when it is false. No request of its own.
- **Three accept surfaces mount it:** `client/src/components/referrer/ClaimedReview.tsx:97` (before Approve at `:98`), `client/src/pages/MyCompanyInbox.tsx:602` (before the choice and Accept at `:609-610`), `client/src/pages/conversation/ReferrerConversation.tsx:307` (before the choice and Accept at `:315`). Seekers read it before asking (`client/src/pages/Ask.tsx:209`, `client/src/pages/explore/AskDrawer.tsx:229`).
- **How the fourth surface is reached.** The review email sends `${origin}/email-review/${linkToken}` (`server/referrerReviewEmail.ts:14-18`; `server/poolReviewEmail.ts:136`; `server/referralReviewDispatch.ts:39`); `client/src/App.tsx:213` renders it through `client/src/pages/EmailReviewAction.tsx` → `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`.
- **What it renders and does.** In `state === "review"` the page renders the summary, rules, evidence, `VouchChoice` (`:419`), the official-process checkbox label (`:420-428`) and `Accept & connect` (`:432-439`), which calls `decide("approved", undefined, vouch)` (`:246-268`), a `POST /api/referrer-review-links/:token/decision`. The file imports neither `NoShowConsequence` nor `@shared/noShowPolicy`; `no-show`, `suspend` and `miss a call` do not occur in it, in its five test files under `client/src/pages/goal/email-review/`, or in the two review email templates.
- **The official-process line's size.** `GoalEmailReviewAction.tsx:420` is `mt-4 flex items-start gap-3 text-g-small text-g-ink`, no `min-h-11`; `ClaimedReview.tsx:92` carries `min-h-11` and `MyCompanyInbox.tsx:606` / `ReferrerConversation.tsx:311` carry `max-gdesk:min-h-11`. `REFER-accept-ethics-target` (D-1303, PR #5924 open) names only the conversation and queue steps.
- **Not covered (27 Dec 2026, `docs/plans/rows/` register and open pull requests checked on `e1601ab83`):** no row, packet or decision names this page's missing no-show line or its ethics-line target. Siblings on the same page or adjacent: `REFER-email-review-rules` (D-893) and `REFER-email-review-evidence` (D-908) are done; `REFER-claimed-review-load-error` (D-1343, PR #6079) is a different page's failed load; `NO-SHOW-call-ui` (D-1318, merged PR #6012) is the accepted-conversation call panel; `REFER-pending-actions-consent-band` (D-1331, PR #6053) is the consent card; `P0-device-no-show-state` (done) answers the warning only.
- **Static proof only.** The review state needs a valid one-time review token, so no signed-in live readback was taken for this registration; the evidence is the source lines above and the existing review page tests' rendered states.

## What to build (`owns`)

- **`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`**
  - In the `state === "review"` branch, import and mount `<NoShowConsequence role="referrer" className="mt-4 text-g-meta text-g-ink-2" />` immediately before the `GoalNextStep` that holds `Accept & connect` (the claimed review's placement, `ClaimedReview.tsx:96-98`), so the policy's own sentence appears when `useNoShowBan()` is true and nothing renders when the server reports the ladder off. Do not add a request, a second copy of the sentence or a build-time flag.
  - Add `max-gdesk:min-h-11` to the official-process checkbox label (`:420`), matching the queue and conversation accept steps; keep the label text, the checkbox, the `ethicsConfirmed` check and the disabled-reason validation unchanged.
  - Keep the loading, code_required, error, approved and passed states, the decline controls and the rules/evidence sections unchanged.
- **`client/src/pages/goal/email-review/goalEmailReview.noShow.test.tsx`** (red first) — reuse `goalEmailReview.test.tsx`'s harness (mocked auth, wouter token, stubbed `fetch` answering `{ review: { ready: true } }`): with `NoShowBanContext.Provider value={true}` (`client/src/lib/noShowBan.ts`, as `client/src/components/trust/NoShowConsequence.test.tsx:30-32` does) the review state renders `no-show-consequence-referrer` with `NO_SHOW_CONSEQUENCE_REFERRER` and it precedes `Accept & connect` in document order; with the default context (off) the element is absent; the ethics checkbox label carries `max-gdesk:min-h-11`.
- **`docs/plans/REFER-email-review-no-show.md`** and its row file **`docs/plans/rows/1622-REFER-email-review-no-show.json`** — row state only.

**Not in scope:** no change to `NoShowConsequence.tsx`, `shared/noShowPolicy.ts`, the review email templates, `ClaimedReview.tsx`, the queue, the conversation pages, the server, the session, the API contract, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the line is the policy's own `NO_SHOW_CONSEQUENCE_REFERRER`, shown only while the server's session says the ladder is on; no new promise and no reworded rule.
- **Any referrer, desktop and phone:** the review state shows the consequence before `Accept & connect` at 1280, 390 and 320; the official-process line meets the 44px phone target the other accept lines meet; keyboard and screen-reader order reads the warning before the commit control.
- **Failures stay honest:** the line adds no request and cannot fail a load; when the ladder is off it renders nothing, exactly as today.
- **Privacy:** one paragraph, no user id, name, email or other person's data; nothing stored.

## Acceptance

- Red-first `client/src/pages/goal/email-review/goalEmailReview.noShow.test.tsx` fails before the change (no `no-show-consequence-referrer` on the review state; no `max-gdesk:min-h-11` on the label) and passes after; existing `client/src/pages/goal/email-review/*.test.tsx` and `client/src/components/trust/NoShowConsequence.test.tsx` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `pnpm vitest run client/src/pages/goal/email-review/`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback at 1280/390/320 with the D-393 sandbox accounts on a real review token (propose state: the warning above `Accept & connect`), or state plainly it is unverified live; real-device proof through the BrowserStack lane names its session id (AGENTS.md).
- No server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `e1601ab83`: `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:246-268,404-442`; `client/src/pages/EmailReviewAction.tsx`; `client/src/App.tsx:213`; `client/src/components/trust/NoShowConsequence.tsx:1-19`; `client/src/lib/noShowBan.ts`; `client/src/_core/auth.tsx:173`; `shared/noShowPolicy.ts:181-186`; `client/src/components/referrer/ClaimedReview.tsx:92-98`; `client/src/pages/MyCompanyInbox.tsx:602-610`; `client/src/pages/conversation/ReferrerConversation.tsx:307-315`; `client/src/pages/Ask.tsx:209`; `client/src/pages/explore/AskDrawer.tsx:229`; `server/referrerReviewEmail.ts:8-20`; `server/poolReviewEmail.ts:136`; `server/referralReviewDispatch.ts:39`; `wrangler.jsonc:147`.
- Tests: `client/src/pages/goal/email-review/goalEmailReview.test.tsx` (harness), `GoalEmailReviewAction.rules.test.tsx`, `GoalEmailReviewAction.evidence.test.tsx`, `client/src/components/trust/NoShowConsequence.test.tsx`.
- Packets and rows: `NO-SHOW-call-ui` (D-1141, D-1318), `REFER-email-review-rules` (D-893), `REFER-email-review-evidence` (D-908), `REFER-accept-ethics-target` (D-1303), `REFER-pending-actions-consent-band` (D-1331); D-1141, D-153, D-437, D-434, D-085, D-515, D-200.

## Status

- REFER-email-review-no-show: todo — registered by CEO review (D-085, D-515 stand-in, referrer journey focus: sign-in, review, accept), 27 Dec 2026, main `e1601ab83`; no implementation yet.
