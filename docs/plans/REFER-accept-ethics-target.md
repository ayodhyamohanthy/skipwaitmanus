# REFER-accept-ethics-target: the accept steps' official-process line is a 40px phone target, under the 44x44 rule

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · L2.** Decision [D-1303](../decisions/D-1303.md) (assigned at merge by `scripts/decision-id-assign.mjs`, D-1275) · `agent/queue/refer-accept-ethics-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer on a phone has read the request and is at the accept step, on the conversation page or the referral queue. They tick the official-process line, then Accept. The sentence wraps to two lines at common phone widths and its tap box is 40px tall, four pixels under the owner's 44px minimum — on the last gate before the decision. The same sentence is already 44px on the claimed review page, so the two most-used accept steps are the outliers.

## Evidence (27 Dec 2026, main `6667aec93`, live web `91dc60d58d`)

- **Markup.** `client/src/pages/conversation/ReferrerConversation.tsx:306` (`#conversation-accept-step`) and `client/src/pages/MyCompanyInbox.tsx:597` (`#queue-accept-step`) render the line as `<label className="mt-3 flex items-start gap-3 text-g-meta text-g-ink">` around a `size-4` checkbox. Neither label carries `min-h-11`, padding or `g-hit`.
- **Rendered height.** `--text-g-meta` is `13px` with `20px` line-height (`client/src/index.css:382`). On the production-build capture `design/goal-ui/captures/firstvisit-accept-confirm/after-accept-step-390x664.png` (390 wide, queue accept step open) the sentence wraps to two lines at y 506-517 and 526-537, a 20px line pitch: the label box is 40px tall. At 320 the sentence wraps to three lines (60px) and passes; the shortfall is the two-line phone widths (about 360-430 for a short company name).
- **Siblings already at 44px.** `client/src/components/referrer/ClaimedReview.tsx:92` renders the same sentence with `min-h-11 items-start py-2`; `VouchChoice` radios use `min-h-11` (`client/src/components/referrer/VouchChoice.tsx:27`); `GoalButton` is `h-11` on phone (`client/src/components/goal/GoalButton.tsx:54`).
- **Rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2: every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route. Precedents that fixed the same class: `REFER-workspace-nav-touch-targets` (D-1182), `ASK-touch-targets` (D-1183), `EXPLORE-company-touch-targets` (D-1184), `PUBLIC-chrome-touch-targets`, `SEEKER-touch-targets`, `REFER-password-form-touch-targets`.
- **No coverage.** No row, packet, decision or open pull request names this label (board 1,588 rows and open PRs checked 27 Dec 2026). Open PR #5849 (`REFER-queue-accept-consent-band`) changes the queue step's container classes for the consent card — a different property of the same step; this row changes the label class.

## What to build (`owns`)

- **`client/src/pages/conversation/ReferrerConversation.tsx`** and **`client/src/pages/MyCompanyInbox.tsx`** — give the ethics label in both accept steps a 44px phone hit box with `max-gdesk:min-h-11` (or `.g-hit`), the same mechanism the accepted touch-target rows use, so desktop keeps today's height. Keep the label text, the checkbox, the `mt-3` spacing, `items-start` alignment, `vouched`/`attested` state, `disabledReason` behaviour and the Accept/Cancel buttons unchanged.
- **`client/src/pages/conversation/ReferrerConversation.rules.test.tsx`** and **`client/src/pages/myCompanyInbox.acceptStep.test.tsx`** — red-first: assert the ethics label in each accept step carries the 44px phone class (`max-gdesk:min-h-11` or `g-hit`), and keep the existing attestation/disable pins green.
- **`docs/plans/REFER-accept-ethics-target.md`**, **`docs/plans/tasks/1487-REFER-accept-ethics-target.json`**, **`docs/plans/assignments.json`** — row state only.

Not in scope: any change to the accept flow, wording, validation, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order; no change to `ClaimedReview`, `VouchChoice`, the pass dialogs or `/email-review` (which uses the undefined `text-g-small` default size and already passes).

**Shared file notice:** `client/src/pages/MyCompanyInbox.tsx` is also owned by open PR #5849 (`REFER-queue-accept-consent-band`, the `#queue-accept-step` container class). The two changes are on different lines of the same file; merge the latest main before landing and keep both.

## Acceptance

- Red-first: the two new label assertions fail before the class change and pass after; `pnpm vitest run client/src/pages/conversation/ReferrerConversation.rules.test.tsx client/src/pages/myCompanyInbox.acceptStep.test.tsx` passes; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the required CI on the exact head pass (D-082).
- Live readback after release at 390 (signed-in demo referrer, accept step opened on `/conversation/:id` and `/queue`): the ethics label's rendered box is at least 44px tall on both surfaces; at 320 and 1280 it still passes and desktop's box is unchanged; no behaviour, copy or API change.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/pages/conversation/ReferrerConversation.tsx:306`; `client/src/pages/MyCompanyInbox.tsx:597`; `client/src/components/referrer/ClaimedReview.tsx:92`; `client/src/components/referrer/VouchChoice.tsx:27`; `client/src/components/goal/GoalButton.tsx:54`; `client/src/index.css:382`.
- `design/goal-ui/captures/firstvisit-accept-confirm/after-accept-step-390x664.png` and its `README.md` (production-build capture, 390x664, accept step open from the queue).
- `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2; D-437, D-153, D-434, D-200, D-085, D-515; D-1182, D-1183, D-1184.
- Issue #5814 / open PR #5849 (`REFER-queue-accept-consent-band`).
- Board 1,588 rows and open pull requests checked 27 Dec 2026 on main `6667aec93`.

## Status

- REFER-accept-ethics-target: registered by a CEO review (D-085, D-515 stand-in, referrer journey focus) on `docs/ceo-review-refer-accept-ethics-target-20261227` in PR #5893 (merge `f45d02701`); decision assigned D-1303 on main; row `todo`, no implementation yet.
- REFER-accept-ethics-target: todo — re-sync (D-202): `syncedTo` set to `D-1303` (its own registration decision; the row was first stamped D-1295) — ZCode DeepSeek · 55b7 — 27 Dec 2026. Newer decisions read: D-1296 (registers `START-smartrecruiters-preview`), D-1299 (registers `JOBS-catalog-seed-one-helper`), D-1300 (registers `I18N-language-control`), D-1301 (registers `JOBS-description-no-reader`) and D-1302 (registers `DEPLOY-red-fallback-loud`) register other rows and change nothing in this packet; D-1303 registers this row and matches the packet (44px phone hit box on both accept-step ethics labels, red-first tests, no schema/money/login/privacy/legal change). No scope change.
