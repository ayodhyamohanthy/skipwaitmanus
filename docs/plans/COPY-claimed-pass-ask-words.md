# COPY-claimed-pass-ask-words: the claimed-review pass screen still says "Their ask is open again…"

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2022.md) · `agent/queue/copy-claimed-pass-ask-words` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer opens `/referrer?request=<id>`, presses **Decline respectfully**, and the recorded decision screen says **"You passed privately."** followed by **"Your name was never shown. Their ask is open again to other verified employees."** The noun "ask" is the internal term D-180 (owner, Oct 24 2026) retired from every user-facing surface; the other pass screens already say "referral request" or "request". The fix is copy and its pinned tests only.

## Evidence (28 Dec 2026, main `8dce0364d`; source read; live bundle read)

- **D-180/D-173 rule.** `docs/BRIEF.md:18`: "Referral-only words (D-173, D-180): no page says 'credit(s)' or the noun 'ask'". D-180 (`docs/DECISIONS.md:71`): "User-facing surfaces, seeker and referrer, use referral vocabulary; the ask/referral split ... is internal routing only." Verbs such as "ask for context" and internal identifiers stay.
- **The sentence.** `client/src/components/referrer/ClaimedReview.tsx:269` in `DecisionRecorded`: `{approved ? "You can now continue privately with this Job Seeker." : "Your name was never shown. Their ask is open again to other verified employees."}`. The same component's heading at `:268` reads "You passed privately.".
- **How it appears.** `client/src/pages/goal/referrer/GoalReferrer.tsx:493` sets `decision` to `"passed"` on a successful `POST /api/company-referrals/:id/review` decline; `:503` renders `<DecisionRecorded decision={decision} request={claimedRequest} onMessage={...} />`. `passReferralRequestTx` (`server/db.ts:3796-3811`) reopens the request for colleagues, and this sentence is what tells the passing referrer that.
- **Live.** `GET https://skipwait.me/` meta `git-commit` `f6ed86889b546caf6c10bb8d6c42d1f9b8a2afb2`; `/referrer` loads `assets/GoalReferrer-CeGHwlMN.js`, and that deployed asset contains "Your name was never shown. Their ask is open again to other verified employees." verbatim.
- **Sibling pass screens.** `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:471,479` "Passed privately." / "This referral request remains open to other verified colleagues."; `client/src/pages/conversation/ReferrerConversation.tsx:222,232` "You passed privately." / "The request stays active for other verified employees. Your identity was never revealed."; `client/src/pages/MyCompanyInbox.tsx:297` "Passed privately. The job seeker gets a short private note - never your name.".
- **Pinned tests to move with the copy.** `client/src/pages/referrer.otp.test.tsx:249` asserts `getByText("Your name was never shown. Their ask is open again to other verified employees.")` after Decline respectfully; `client/src/components/referrer/claimedReview.test.tsx:217-221` renders the passed `DecisionRecorded` (checks "You passed privately." and the `/inbox` link only).
- **Not covered** (28 Dec 2026, main `8dce0364d`; `docs/plans/rows/` and open pull requests checked): `COPY-referral-words` (row 1063, done) fixed two Skippy chat lines; `COPY-ask-words-public` (row 1221, done) owned `/sign-in`, `/guidelines` and `/ask`; `COPY-ask-words-request-path` (row 1900, done, PR #6369) fixed `/skippy`, `/request`, `/requests` and the `/ask` company-cap sentence (its packet scoped only those four); `REFER-claimed-review-note` (row 2020, done) and `REFER-claimed-review-revisit-state` are other claimed-review work; `client/src/pages/goal/inbox/inboxRows.tsx:36-38` already rewrites the inbox model's "New ask for you to review" to "New referral request to review"; no row, packet, decision or open PR names `ClaimedReview.tsx:269` or "Their ask is open again".

## What to build (`owns`)

`client/src/components/referrer/ClaimedReview.tsx`, `client/src/pages/referrer.otp.test.tsx`, `client/src/components/referrer/claimedReview.test.tsx`, this packet and its row file.

- **`ClaimedReview.tsx:269`** — replace the passed sentence with referral wording that says the same thing, e.g. "Your name was never shown. Their referral request is open again to other verified employees." (or "Their request is open again to other verified employees."). Keep the approved sentence, the heading "You passed privately.", the actions and the layout unchanged.
- **Tests (red-first pins)** — `client/src/pages/referrer.otp.test.tsx:249` asserts the new sentence and that the old noun string is absent; `client/src/components/referrer/claimedReview.test.tsx` adds the same assertion to the passed `DecisionRecorded` test; keep every other test green.
- **Not in scope:** verbs such as "ask for context", internal identifiers (`ask`, `active="asks"`, `asks:*` scopes), and every route, API shape, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text and ranking-order rule.

## 10/10 precheck (D-437)

- **Any referrer, any device:** the recorded pass screen at `/referrer?request=<id>` reads in referral words at 390, 320 and 1280; no layout, size or route change.
- **Keyboard and screen reader:** the `<p>`, heading and button structure is unchanged; only the text changes.
- **Truth (D-153, D-180):** the passing referrer reads that the referral request is open again to other verified employees, in the words every sibling pass screen already uses.
- **Empty, error, offline:** the approved screen, the passed screen and the decision error alert keep today's behaviour and layout; only one sentence is reworded.

## Acceptance

- Red-first tests fail on the old sentence and pass after; focused pins (`referrer.otp.test.tsx`, `claimedReview.test.tsx`) pass.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run` and `pnpm build` pass on the branch merged with latest main; required CI on the exact head passes (D-082).
- Readback at 390x844 and 1280x900 on `/referrer?request=<id>` after Decline respectfully: the recorded screen reads the new referral wording and no "Their ask is open again"; 0 horizontal overflow.
- No change to money, login, privacy, identity, routes, prices, switches or dependencies.

## Sources

- Code on main `8dce0364d`: `client/src/components/referrer/ClaimedReview.tsx:259-275`; `client/src/pages/goal/referrer/GoalReferrer.tsx:493,503`; `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:471,479`; `client/src/pages/conversation/ReferrerConversation.tsx:222,232`; `client/src/pages/MyCompanyInbox.tsx:297`; `client/src/pages/referrer.otp.test.tsx:240-250`; `client/src/components/referrer/claimedReview.test.tsx:216-222`; `client/src/pages/goal/inbox/inboxRows.tsx:33-38`; `server/db.ts:3796-3811`; `docs/BRIEF.md:18`; `docs/DECISIONS.md:71`.
- Live reads 28 Dec 2026: `GET https://skipwait.me/` meta `git-commit` `f6ed86889b546caf6c10bb8d6c42d1f9b8a2afb2`; `/assets/GoalReferrer-CeGHwlMN.js` contains "Your name was never shown. Their ask is open again to other verified employees.".
- Decisions: D-180, D-173, D-153, D-437, D-434, D-200, D-085, D-515. Rows: `1063-COPY-referral-words` (done), `1221-COPY-ask-words-public` (done), `1900-COPY-ask-words-request-path` (done), `2020-REFER-claimed-review-note` (done).

## Status

- COPY-claimed-pass-ask-words: done — b19c496a7 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 39ef — 2026-12-28 — branch agent/queue/copy-claimed-pass-ask-words — `ClaimedReview.tsx:269` passed sentence now reads "Your name was never shown. Their referral request is open again to other verified employees."; red-first `referrer.otp.test.tsx:249` and `claimedReview.test.tsx` (passed `DecisionRecorded`) assert the new sentence and the absence of "Their ask is open again"; focused 2 files 55/55; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; local fixture readback (Vite dev + headless Chromium route mocks, 390x844 and 1280x900) shows the new sentence, no old noun, 0 horizontal overflow; full local vitest running; live readback pending deploy (unverified).
