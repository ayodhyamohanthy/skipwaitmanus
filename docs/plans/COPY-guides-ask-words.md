# COPY-guides-ask-words: three live guide sentences still call the referral request an "ask" (D-10001)

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-10001.md) · `agent/queue/copy-guides-ask-words` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker reads the guide pages before sending a referral request. The guide `/how-to-ask-for-a-referral` still says "That is the whole ask." and "a general ask for help finding a job", and `/referral-vs-cold-application` still says "each ask uses someone's goodwill". D-180 (owner, Oct 24 2026) made referral the only user-facing word, and the 28 Dec sweep fixed two other guide lines but missed these three.

## Evidence (29 Dec 2026, origin/main `0a090fef7e`; live read on web and API `69667b0de6`; code read)

- **The rule.** D-180 (owner, Oct 24 2026, `docs/DECISIONS.md` row D-180): "User-facing surfaces, seeker and referrer, use referral vocabulary; the ask/referral split (waiting queue, first look, pools) is internal routing only." `docs/BRIEF.md:18` (D-173, D-180): "no page says 'credit(s)' or the noun 'ask'." D-5830 (`COPY-ask-words-live-pages`, row 5830, done) fixed `client/src/content/guides.ts:65` ("Is the first referral request private?") and `:608`, so guide prose is in scope.
- **The three sentences on main `0a090fef7e` (`client/src/content/guides.ts`).**
  - `:648` (guide `/how-to-ask-for-a-referral`, section "How do you ask someone to refer you to their company?"): `"That is the whole ask. The steps below show how to do each part, and [Referral request message template](/referral-request-message-template) has wording you can copy."`
  - `:654` (same guide, section "Which role should you ask about first?"): `"Find an open role you actually want and would apply for anyway. Read the posting and note two or three things in your background that match it. A request for one named role is far easier to act on than a general ask for help finding a job."`
  - `:861` (guide `/referral-vs-cold-application`, section "Why do both"): `"Apply through the official site and ask for a referral for the same role. The employee can then attach their referral to your application. Pick the roles you care most about for referrals, since each ask uses someone's goodwill."`
- **Live readback, 29 Dec 2026 (web `69667b0de6`, both pages HTTP 200).** `curl -s https://skipwait.me/how-to-ask-for-a-referral` contains "That is the whole ask." and "a general ask for help finding a job"; `curl -s https://skipwait.me/referral-vs-cold-application` contains "since each ask uses someone&#x27;s goodwill". The guide text reaches the served HTML through `scripts/prerender-public-pages.tsx:39` (imports `GUIDES` from `client/src/content/guides.ts`) and `GoalGuidePage.tsx` (imports the same `GUIDES`), so the one source file feeds page and snapshot.
- **The rest of the public text is clean.** All 102 routes in `shared/publicRoutes.ts` fetched at 29 Dec 2026 (200 except the known owner-parked `/groups*` 404s): the only noun "ask" in served text is these three sentences; the remaining `ask` hits are verbs ("ask for a referral", "ask you", "ask at", "Questions people ask") and the only "credit(s)" hits are the frozen legal pages (`/refunds`, `/terms`, `/cancellations`, `/shipping`, `/account-deletion`). Every other `ask`/`asks` in `client/src/content/guides.ts` is a verb.
- **No guard sees the noun in guide prose.** `client/src/pages/trustCluster.test.tsx:130-137` pins the guides against "credit(s)", the charge rule and three sentences; `:170-194` guards comparative frequency claims. No test rejects the noun "ask" in guide copy. `design/goal-ui/captures/quality-public/data-20261217/text.json:38,41` is a dated capture and is not edited.
- **Not covered** (29 Dec 2026, origin/main `0a090fef7e`; `docs/plans/rows/`, `docs/decisions/` and all 114 open pull requests' changed files checked): `COPY-ask-words-live-pages` (D-5830, done) fixed `guides.ts:65,608` only; `COPY-ask-words-public` (D-791, done), `COPY-referral-words` (D-554, done) and `COPY-ask-words-request-path` (D-1750, done) are other surfaces; `GUIDES-inline-links-target` (D-9990, done) and `GUIDES-for-employees-footer-path` (D-6800, done) changed other guide lines; `GUIDES-for-employees-faq-name` (D-9900, done) changed one FAQ answer; `PUBLIC-reading-targets` (D-9996, todo) touches `GoalGuidePage.tsx` link classes, not `guides.ts` copy. No open pull request changes `client/src/content/guides.ts`.

## What to build (`owns`)

`client/src/content/guides.ts`, `client/src/pages/trustCluster.test.tsx`, this packet and its row file.

- In `client/src/content/guides.ts`, replace only the noun "ask" in those three sentences with referral-request wording, keeping every other word, link, heading and FAQ unchanged:
  - `:648` → `"That is the whole referral request. The steps below show how to do each part, and [Referral request message template](/referral-request-message-template) has wording you can copy."`
  - `:654` → `"Find an open role you actually want and would apply for anyway. Read the posting and note two or three things in your background that match it. A request for one named role is far easier to act on than a general request for help finding a job."`
  - `:861` → `"Apply through the official site and ask for a referral for the same role. The employee can then attach their referral to your application. Pick the roles you care most about for referrals, since each referral request uses someone's goodwill."`
  - The verb "ask" stays wherever it is a verb ("ask for a referral", "ask someone", "ask about", the heading "Questions people ask").
- Red-first test in `client/src/pages/trustCluster.test.tsx`, beside the existing "the guides speak in referral words, never credits" case: assert the three retired phrases are gone from `GUIDES` (e.g. the guide text joins `GUIDES` and `not.toMatch(/\b(whole|general|each) ask\b|uses someone's goodwill/ …)` over `"whole ask"`, `"general ask"` and `"each ask"`), failing on origin/main `0a090fef7e` and passing after; keep the existing credit, spend-rule and comparative-claim pins green.
- **Not in scope:** no other guide line; no change to `guidesHi.ts`, `guidesEs.ts`, `guidesPtBr.ts`, `GoalGuidePage.tsx`, `scripts/prerender-public-pages.tsx`, `design/goal-ui/captures/**`; no route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** the three sentences keep their meaning and links; only the retired noun changes to "referral request"/"request".
- **Any phone:** copy only; no layout, control or hit-area change.
- **Accessibility:** copy only; headings, links and reading order unchanged.
- **Empty, error, offline:** static guide content; same renderer, no fetch or state change.

## Acceptance

- Red-first pin in `client/src/pages/trustCluster.test.tsx` fails on origin/main `0a090fef7e` (the three phrases present) and passes after; existing guide, credit and comparative-claim assertions stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `client/src/pages/trustCluster.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Served readback after release: `GET https://skipwait.me/how-to-ask-for-a-referral` and `GET https://skipwait.me/referral-vs-cold-application` carry the new sentences and no "whole ask", "general ask" or "each ask".
- No change to any other copy, route, prices, money, login rule, identity, privacy, legal text, schema, migration, switch, environment key, dependency or ranking order.

## Sources

- Code on main `0a090fef7e`: `client/src/content/guides.ts:648,654,861`; `client/src/pages/trustCluster.test.tsx:130-137,170-194`; `client/src/pages/goal/policy/GoalGuidePage.tsx`; `scripts/prerender-public-pages.tsx:39`.
- Live `https://skipwait.me`, 29 Dec 2026, web and API `69667b0de6`: `/how-to-ask-for-a-referral` and `/referral-vs-cold-application` served HTML containing the three sentences; 102-route text scan for the noun "ask" and "credit(s)".
- D-5830, D-180, D-173, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- COPY-guides-ask-words: done — dc300a058 — DeepSeek V4.1 Flash · 1a2b — 2026-12-29 — branch agent/queue/copy-guides-ask-words. Built: replaced the retired noun "ask" in the three guide sentences (`guides.ts:648` "That is the whole referral request.", `:654` "than a general request for help finding a job", `:861` "since each referral request uses someone's goodwill"), verbs and all other copy untouched; added the red-first pin in `client/src/pages/trustCluster.test.tsx` (failed on "whole ask" before the change, 12/12 tests pass after). Evidence: `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` pass on the branch merged with latest main; built pages carry the new sentences and no "whole ask"/"general ask"/"each ask"; required CI on the exact head is the proof of record. Live readback after release unverified.
