# REFER-company-verify-return: the company-page employee link returns a new referrer to the public company page

| Field | Value |
|---|---|
| Task / tier | `REFER-company-verify-return` / Tier 2 |
| Lane / branch | `refer-company-verify-return` / `agent/queue/refer-company-verify-return` |
| Depends on | none |
| Checked | main `a71e79d6b`, D-702 |
| Goal / loop | L1 demand-to-supply: turn seeker demand at the companies they ask for most into reachable verified referrers (D-064, D-429) |

## Why

On a listed company page with no verified referrer (`/api/companies/openai` answers `referrerPresence: "none"`), the
only page-specific door for someone who works there is `Work at OpenAI? Verify your work email`
(`client/src/pages/ExploreCompany.tsx:249`). Live `https://skipwait.me/explore/openai` renders that link pointing at
`/sign-in?intent=referrer&returnTo=%2Fexplore%2Fopenai`.

After the work-email code, `GoalSignIn.tsx:173` assigns the `returnTo` value, so the newly verified employee is sent
back to the public company page. That page has no referrer-aware state (`ExploreCompany.tsx` reads `useAuth` only for
the bonus line): it still shows the seeker view (`Ask for a referral`) and the same "Verify your work email" link, with
no queue, no "people are asking at OpenAI" next step and none of the normal post-verify `/referrer-setup` flow
(`GoalSignIn.tsx:128` defaults `INTENT_RETURN_TO.referrer` to `/referrer-setup`). The person who just proved they work
at the most-asked-for company has to find Referrer home or the inbox in the shell navigation.

Live demand for OpenAI is `state: "none"` (`GET /api/company-demand/openai`), so no demand line renders; the only
actionable referrer surface is the queue/home, which the link skips. Work-email verification auto-enrolls the
referrer profile (D-030/D-057), so the natural next screen is the one a regular referrer sign-in already opens.

## What to build

- Change the listed company page's `Work at <Company>? Verify your work email` link (`ExploreCompany.tsx:249`) so a
  successful work-email verification from it lands on the referrer destination with a direct next step to review
  requests (the existing `/referrer-setup`/`/referrer-home` flow, carrying company context where possible), not back on
  the public company page. If the company page keeps the return path instead, it must render a referrer-aware verified
  state with a direct link to review requests at that company. Keep `referrerSignInHref()` as the only sign-in link
  builder and the work-email-only rule (D-030, D-057, D-408, D-494).
- No sign-in, identity, privacy, money, schema, migration, dependency or legal-text change; no `post-opportunity`
  path change beyond the listed-company link.
- Owns `client/src/pages/ExploreCompany.tsx`, `client/src/pages/exploreCompany*.test.tsx`, this packet and
  `docs/plans/assignments.json`.
- Red-first component test: the listed-company employee link resolves every signed-in work-email success to the
  referrer destination (or presents the verified-referrer next step on the page); live check after deploy at 1280/390
  that the link's `returnTo` is not the public page; captures at 1280 and 390; Gauge 8/8, Agent 4/4 (D-528).

## Status

- REFER-company-verify-return: done — `46b8ffa04` — GPT-6.3 Astra (ZCode) · c9f3 — 2026-12-23 — [#3501](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3501) post-deploy readback (D-702, D-1129 §3b): signed-out Chrome on web `21e3717c3`, 390×844 and 1280×900 captures. Both employee links on `/explore/openai` led to `/refer` at both widths (D-940/D-948); “Continue with work email” had `href="/sign-in?intent=referrer&returnTo=%2Freferrer-setup"` at each width, not a return to the company page. The OTP success redirect was component-tested, not a live sign-in. [BrowserStack skipwait-devices-51365692959](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51365692959) failed on both platforms and does not cover this entry; real-device behavior unverified.
- REFER-company-verify-return: verification re-sync — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-23 — [PR #3501](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3501) (head `3b2326241`, merged 2026-12-19T04:13:38Z) is merged as `46b8ffa04`, an ancestor of main. Focused `client/src/pages/exploreCompany.verifyReturn.test.tsx`, `exploreCompany.closePostBinding.test.tsx` and `exploreCompany.lazyDrawer.test.tsx` pass 12/12 on main. Live readback on web `e65530e26` in fresh signed-out contexts at 1280×900 and 390×844: both "Work at OpenAI? Verify your work email" links on `/explore/openai` have `href="/refer"`; clicking opens `/refer`; "Continue with work email" there has `href="/sign-in?intent=referrer&returnTo=%2Freferrer-setup"`, not a return to the company page; no page errors. The OTP success redirect is component-tested, not a live sign-in, and real-device behavior remains unverified (BrowserStack run 51365692959 failed on both platforms and does not cover this entry). Row marked done.
