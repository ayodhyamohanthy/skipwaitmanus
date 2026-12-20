# REFER-door-entries: the remaining signed-out referrer entries ask for the work email before /refer

| Field | Value |
|---|---|
| Task / tier | `REFER-door-entries` / Tier 2 |
| Lane / branch | `refer-door-entries` / `agent/queue/refer-door-entries` |
| Packet | `docs/plans/REFER-door-entries.md` |
| Checked | main `51102d20f`, D-948 |
| Depends on | none |
| Goal / loop | L1 demand-to-supply: turn seeker demand at the companies they ask for most into reachable verified referrers (D-064, D-429) |

## Why

D-508 (5) and D-511 (1) put `/refer` before any work-email field: the employer-policy question
("Does your company let you refer someone you haven't worked with?"), the drawn Accept/Pass request,
and the five employer-rules points. `docs/TRUST.md` ("Show before asking") says the work email is
the scariest thing we ask for and nothing asks for it until the person has seen what reaches them.
`REFER-door` (D-514) built `/refer` and pointed the landing actions and the two employee guides at
it, but the remaining signed-out referrer entries still go straight to the work-email OTP sign-in
(`/sign-in?intent=referrer&returnTo=%2Freferrer-setup`):

- **Company-page employee invitation (SSR).** `shared/companySeoHtml.ts:44-48` `employeeInvitation`
  renders `<a data-company-seo-invitation href="${referrerSignInHref()}">Work at <Company>? Verify
  your work email to help.</a>`. Live 21 Dec 2026 (API `46bd87961`, web `a8147264c`):
  `GET https://skipwait.me/explore/google`, `/explore/openai`, `/explore/microsoft` and
  `/companies/intel.com` all serve that link with
  `href="/sign-in?intent=referrer&returnTo=%2Freferrer-setup"`.
- **Company-page, worldwide-page, loading-fallback and demand-line/list employee links (hydrated).**
  `client/src/components/refer/ReferrerVerifyLink.tsx:38` sends the signed-out state to
  `referrerSignInHref()`. It is used by `client/src/pages/ExploreCompany.tsx:219,250`,
  `client/src/pages/ExploreDiscoveredCompany.tsx:97`,
  `client/src/pages/explore/CompanySeoLoading.tsx:77`,
  `client/src/components/demand/CompanyDemandLine.tsx:28-34` and
  `client/src/components/demand/CompanyDemandList.tsx:25-35`.
- **App shell "Give a referral".** `client/src/components/goal/GoalShell.tsx:167` defaults
  `giveReferralHref = referrerSignInHref()` and renders it in the rail (`:255`) and the phone bar
  (`:311`); `client/src/pages/explore.test.tsx:350` pins the `/explore` link to
  `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`.

What a person hits today: an employee on Google's, OpenAI's or Intel's company page — the companies
seekers ask for most, all `referrerPresence: "none"` (`GET /api/companies/google` answers
`referrerPresence: "none"`; `GET /api/company-demand/google` answers
`{"demand":{"state":"none"}}`) — presses "Work at Google? Verify your work email to help." and lands
on the work-email OTP form without the policy question or the five rules. The same happens from the
shell's "Give a referral" link on `/explore`. `/refer` itself answers 200 with the policy question
and its commit `href="/sign-in?intent=referrer&returnTo=%2Freferrer-setup"`.

No open row or pull request covers it: `REFER-door` (D-514) is done and linked the landing actions
and the two employee guides only; `REFER-company-verify-link` (D-940) is the signed-in verdict for
the same links and keeps signed-out on `referrerSignInHref()`; `REFER-company-verify-return`
(D-702) is the post-verify `returnTo`; `REFER-fears-signin` (D-511) is the copy beside the
work-email field; `REFER-verify-company-search` (D-887) is the company picker;
`COMPANY-claim-referrer-path` (D-825) is the claim-page link; open PRs checked 21 Dec 2026 (#4127,
#4125, #4124, #4119, #4111 and the rest).

## What to build (`owns`)

- **`shared/companySeoHtml.ts`**: point `employeeInvitation` at `REFER_DOOR_ROUTE` (`/refer`) from
  `shared/referDoorContent.ts`; drop the now-unused `referrerSignInHref` import. Keep the label,
  the `data-company-seo-invitation` attribute, the aside and the money sentence unchanged.
- **`client/src/components/refer/ReferrerVerifyLink.tsx`**: the `signed-out` state links to
  `REFER_DOOR_ROUTE` (`/refer`); keep `error` on `referrerSignInHref()` (a failed verdict check for
  a signed-in person must not go through the door to the standalone sign-in), `checking` plain text,
  `unverified` `/verify`, `code_required` `<GoalWorkEmailStepUp access={access.access} />`, and
  `verified` same-domain "Review referral requests" → `/queue` else "Share a role" →
  `/post-opportunity` exactly as D-940 defines them.
- **`client/src/components/goal/GoalShell.tsx`**: default `giveReferralHref` to
  `REFER_DOOR_ROUTE` (`/refer`) instead of `referrerSignInHref()`; keep the prop override, the
  `verifiedReferrer` hiding, the rail and phone-bar variants and the "Work email only" hint.
- **Red-first tests**: update the signed-out pins to `/refer` and add the new expectation where it
  was missing:
  - `shared/companySeoHtml.test.ts` (both invitation href assertions);
  - `server/companySeoEdge.test.ts` (invitation href);
  - `client/src/components/refer/referrerVerifyLink.test.tsx` (signed-out `/refer`; error still
    `referrerSignInHref()`);
  - `client/src/pages/exploreCompany.verifyReturn.test.tsx` (signed-out `/refer`; the OTP success
    test keeps `returnTo=%2Freferrer-setup`);
  - `client/src/pages/companySeoWorld.test.tsx`,
    `client/src/pages/explore/companySeoLoading.test.tsx`,
    `client/src/components/demand/companyDemand.test.tsx`;
  - `client/src/pages/explore.test.tsx` (the shell "Give a referral" link and the claim-section
    referrer link);
  - `client/src/components/appShell.test.tsx` and
    `client/src/components/goal/goalComposites.test.tsx` (the shell "Give a referral" link).
- **Proof**: focused Vitest files above, `pnpm check`, `pnpm build`, 1280 and 390 captures of
  `/explore/google` and `/explore` showing the employee invitation and "Give a referral" landing on
  `/refer` with the policy question, and a live readback after deploy.

## Never

- Offer personal email, social or password sign-in on `/refer` or any referrer entry (D-030).
- Change `/refer`'s own commit (`referrerSignInHref()`), the work-email-only rule, the signed-in
  verdict states (D-940), the company page's honest presence line or share prompt (D-439), or the
  claim page's link (D-825).
- Add a server, API shape, schema, migration, route, switch, environment key, dependency, price,
  money, login, identity, privacy, legal or ranking-order change.

## Status

- `REFER-door-entries`: built — DeepSeek V4.1 Flash 1214 · 2edd — 2026-12-21 — branch agent/queue/refer-door-entries — `shared/companySeoHtml.ts` `employeeInvitation` and `ReferrerVerifyLink` signed-out state now link to `/refer` (`REFER_DOOR_ROUTE`), `GoalShell` defaults `giveReferralHref` to `/refer`; the error state keeps `referrerSignInHref()`; red-first tests updated in 10 files (239 passed) plus related suites (171 passed); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 1623 files / 28,254 tests passed with 7 unrelated failures (4 pass alone; 3 scripts tests fail on a temp-dir ENOENT in this environment); captures `design/goal-ui/captures/refer-door-entries/` at 1280/390 show both entries landing on `/refer` with the policy question and no overflow; live readback after deploy remains.
