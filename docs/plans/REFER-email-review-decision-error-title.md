# REFER-email-review-decision-error-title: a failed decision on /email-review/:linkToken still says "Review link unavailable"

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-3101.md) · `agent/queue/refer-email-review-decision-error-title` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer opens their private review link, reads the request, chooses **Accept & connect** (or a decline), and the decision request fails (500, network). The page's heading says **"Review link unavailable"** — although the link loaded and the page itself says "If your decision went through, it's in My Company Inbox." The failure was the decision, not the link.

## Evidence (28 Dec 2026, origin/main `50af58325`; local Vite dev server from origin/main, mocked API, 390x844 and 1280x900)

- **The shared error state.** `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:361-382`: `if (state === "error") { return (<GoalFrame><h1 className="text-g-display">Review link unavailable</h1><p role="alert" ...>{error}</p>{decisionFailed ? <p ...>If your decision went through, it’s in My Company Inbox.</p> : null}<div className="mt-6 grid gap-2"><GoalButton ... onClick={() => void loadReview()}>Try again</GoalButton><GoalButton ... asChild><a href="/inbox">Open My Company Inbox</a></GoalButton></div></GoalFrame>); }` — the same heading is used whether the link failed to load or the decision POST failed.
- **Where `decisionFailed` is set.** `:173` `const [decisionFailed, setDecisionFailed] = useState(false);`; `:255` `setDecisionFailed(false)` at the start of `decide`; `:293` `setDecisionFailed(true)` in `decide`'s catch, with `setError(...)` and `setState("error")` (`:294-295`). A load failure (`loadReview` / the mount effect) sets `state = "error"` without `decisionFailed`.
- **Measured on the probe** (mock `GET /api/referrer-review-links/tok` → `{ review: { ready: true, requestId: 42 } }`, `POST /api/referrer-review-links/tok/decision` → 500 `{ error: "We could not record your decision right now. Nothing changed." }`):
  - after choosing "I know their work", ticking the ethics line and pressing **Accept & connect**, at 390x844 and 1280x900 the page shows `h1` **"Review link unavailable"**, the alert "We could not record your decision right now. Nothing changed.", the note "If your decision went through, it’s in My Company Inbox.", **Try again** and **Open My Company Inbox**.
  - contrast, a load failure (mock `GET /api/referrer-review-links/tok` → 409 `{ error: "This private review link is unavailable" }`): the same `h1` **"Review link unavailable"** with the server's sentence and no "If your decision went through" note — the heading is right there.
- **Why it matters.** The link is available and the review loaded; only the decision failed. The heading tells the referrer the link is dead when the page itself says the decision may have gone through (D-153: plain words about what actually happened), and the one retry offered re-reads the link rather than retrying the decision (D-437).
- **Not covered** (28 Dec 2026, origin/main `50af58325`; `docs/plans/rows/`, `docs/decisions/` and open pull requests checked): `REFER-review-link-dead-end` (D-952) added the `/inbox` route for an invalid link and the `decisionFailed` note; `goalEmailReview.test.tsx:160-178` pins the failed-acceptance alert, the note and the retry but never asserts the heading; the load-failure tests (`:242,262,271,282,292`) pin "Review link unavailable" for load failures; no row, packet, decision or open pull request names the decision-failure heading.

## What to build (`owns`)

`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`, `client/src/pages/goal/email-review/goalEmailReview.test.tsx`, this packet and its row file.

- In `GoalEmailReviewAction.tsx:364`, give the error state a truthful heading when `decisionFailed` is true (for example "We could not record your decision") and keep "Review link unavailable" for load failures (`decisionFailed` false); keep the alert with the server's sentence, the "If your decision went through, it’s in My Company Inbox." note, **Try again** (`loadReview`) and **Open My Company Inbox** unchanged.
- Red-first test in `client/src/pages/goal/email-review/goalEmailReview.test.tsx`: the failed-acceptance case (`:160-178`) asserts the decision-failure heading is not "Review link unavailable" and names the failed decision (fails before: the h1 is "Review link unavailable"), and the load-failure cases keep "Review link unavailable"; keep the existing alert, note, retry and inbox pins green.
- **Not in scope:** no change to the API, server, copy outside this heading, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** a failed decision says the decision could not be recorded; a failed link load keeps "Review link unavailable".
- **Any referrer, any device:** 390, 320 and 1280 on `/email-review/:linkToken` with a failing decision POST and with a failing link GET; the heading wraps in the existing frame and adds no control.
- **Accessibility and phone rules:** one `h1` stays; the alert, note and both buttons keep their existing roles and phone boxes.
- **Empty, error, offline:** the decision-failure and load-failure states stay distinct and truthful; the offline message and retry path are unchanged.

## Acceptance

- Red-first pin in `client/src/pages/goal/email-review/goalEmailReview.test.tsx`: fails before (the failed-acceptance heading is "Review link unavailable") and passes after; the file stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/goal/email-review/goalEmailReview.test.tsx` and required CI on the exact head pass (D-082).
- Readback at 390x844 and 1280x900 on `/email-review/tok` with a failing decision POST: the heading names the failed decision, the alert carries the server's sentence, the note and both buttons remain; a failing link GET still shows "Review link unavailable"; 0 horizontal overflow.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `50af58325`: `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:173,255,293-295,361-382`; `client/src/pages/goal/email-review/goalEmailReview.test.tsx:160-178,242,262,271,282,292`.
- Local probe: Vite dev server from origin/main, mocked API, `/email-review/tok` with a 500 decision POST and a 409 link GET at 390x844 and 1280x900.
- Related rows: D-952 (`REFER-review-link-dead-end`), D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-email-review-decision-error-title: in progress — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · f0a0 — 2026-12-28 — branch agent/queue/refer-email-review-decision-error-title.
- REFER-email-review-decision-error-title: done — dc62e2ea8 — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · f0a0 — 2026-12-28 — branch agent/queue/refer-email-review-decision-error-title; `GoalEmailReviewAction.tsx` error-state `h1` is `decisionFailed ? "We could not record your decision" : "Review link unavailable"`, keeping the alert, note, Try again and Open My Company Inbox unchanged; red-first `goalEmailReview.test.tsx` failed on the old heading (`expected 'Review link unavailable' to be 'We could not record your decision'`) then 19/19 pass; `pnpm check`, token audit, migration lint, deploy triggers, `pnpm build` pass on the branch merged with `origin/main`; Playwright readback of the built bundle at 390x844 and 1280x900: decision POST 500 shows `h1` "We could not record your decision" with the server's alert, the inbox note, both buttons and 0 overflow, link GET 409 still shows `h1` "Review link unavailable" with no note; full local `vitest run` not completed (511 files, 0 failures, stopped under load; required CI covers it).
