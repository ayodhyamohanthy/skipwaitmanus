# ACTIVATION-coverage-before-resume: a seeker learns a company has no referrers before spending a resume

| Field | Value |
|---|---|
| Task / tier | `ACTIVATION-coverage-before-resume` / Tier 2 |
| Lane / branch | `activation-coverage-before-resume` / `agent/queue/ACTIVATION-coverage-before-resume` |
| Depends on | none |
| Tracked issue | #99 (open, `growth` + `P0`, authored by the owner 2026-09-23) |
| Checked | main `c553897` (23 Dec 2026), D-439, D-174, D-153, D-034/D-047, D-363 |

## Why

#99: after a seeker pastes a job link, `/start` says only "Company identified: …" and says nothing about
whether any verified employee at that company is on SkipWait. The seeker uploads a resume and signs in, and
only the created request's `waiting_for_company_coverage` tells them nobody can review it yet. The marketplace
starts with zero verified referrers per company, so the first request most often hits that wall after the most
effort. Density per company is the unit (Blind, Handshake evidence in #99), so the seeker should see it first.

## What to build (`owns`)

- **`shared/companyCoverage.ts`** (new): the coarse contract `{ domain, state: "covered" | "waiting", companyName? }`,
  the domain pattern, the per-client limit and the two copy helpers. `covered` → "Verified employees review
  requests here."; `waiting` → D-439's owner-approved line `referrerPresenceLabel("none", name)` and
  `noReferrerYetExplainer(name)`, both already live on the company page.
- **`server/companyCoverageRoutes.ts`** (new) and its registration in **`server/_core/index.ts`**:
  `GET /api/company-coverage/:domain`, read-only, public, rate limited per client (60/minute, same shape as
  `/api/invite-unfurl`), `private, no-store`, `noindex`. It reads the directory's own presence
  (`getDomainReferrerPresence`) and a display name (`resolveCompanyIdentities`), never a person, email, count or
  request. A failed read answers 503 and names no state.
- **`client/src/pages/goal/start/GoalStart.tsx`**: after the preview safely names one employer, one read of that
  endpoint shows the line (and, when waiting, the explainer) under "Company identified", before the resume step.
  A failed read shows nothing extra: the preview already named the employer, and the page must not invent coverage.
  The shown state is logged once through `trackClarityEvent("step1_coverage_shown.<state>")` (#99 item 3).
- **Tests**: `server/companyCoverageRoutes.test.ts` (covered/waiting, normalisation, invalid domain, rate limit,
  503, no personal fields) and `client/src/pages/startGoal.coverage.test.tsx` (covered, waiting + explainer,
  domain fallback, failed read, no read for an ambiguous link).

No price, plan, money, login, identity, credit, request, migration or switch change. The endpoint is a read of
a public fact the directory already answers at `/api/companies/:slug`.

## Deliberate deviations from #99's wording

- **No number.** #99 left "3 verified employees" vs the binary to the founder; the binary is what ships, because
  D-174 keeps the public payload free of counts and the directory's presence is already a boolean.
- **Waiting wording is D-439's, not #99's draft.** #99 proposed "No verified employee yet. You can still send; it
  waits privately…". D-439 (owner, 2 Dec 2026) is newer and its line is the one the company page, drawer and
  `/ask` already use; it says the same thing without the phrase `coverageNeutral.test.tsx` forbids. Nothing is
  spent until a verified employee can see the request (D-034/D-047, D-363).

## 10/10 precheck (D-437)

- **A seeker at a company with nobody verified** reads, before the resume, that the request goes to that
  company's employees as they join and that nothing is spent until one can see it.
- **A seeker at a covered company** reads "Verified employees review requests here." and no explainer.
- **Truth:** both states come from the directory's own presence; no referrer, count or availability is invented,
  and a failed read shows nothing rather than a guess.
- **No regression:** the preview, the domain confirmation, Continue, the draft and the handoff are unchanged;
  the ambiguous-link path never calls the endpoint.

## Status

- ACTIVATION-coverage-before-resume: in progress — Instinct · 23 Dec 2026 — branch
  `agent/queue/ACTIVATION-coverage-before-resume`; endpoint + `/start` line + tests built; scoped `tsc` clean on
  the changed files, focused suites green (159 files / 4,221 tests in `shared/` + the touched server/scripts/client
  suites). Whole-project `pnpm check` cannot finish in this sandbox (heap limit, D-225 rule 7), so main CI is the
  typecheck evidence. Landing, deploy and the live 1280/390 check remain.
- ACTIVATION-coverage-before-resume: takeover — DeepSeek V4.1 Flash 1214 · e3ce — 23 Dec 2026 — branch
  `agent/queue/activation-coverage-v2`; the implementation is on main (PR #4825, `bc25fb5ff`). Fixed the `www.`
  coverage-domain canonicalization in `GoalStart.tsx` (`normalizeCoverageDomain`) so a verified `www.` catalog
  preview reads `/api/company-coverage/<canonical>` once, shows the line before Continue and tracks
  `step1_coverage_shown.<state>` once; a response for another domain stays hidden and untracked. Red-first tests
  added in `startGoal.coverage.test.tsx`; focused suites 17/17 pass. Full gate and live 1280/390 check follow.
- ACTIVATION-coverage-before-resume: done — 8a49b9362 — verified 2026-12-23 (takeover, D-986) by DeepSeek V4.1
  Flash 1214 · e3ce — [PR #4875](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4875) merged as
  `8a49b9362`; the implementation is on main from PR #4825 (`bc25fb5ff`). Fixed the `www.` coverage-domain
  canonicalization in `GoalStart.tsx` (`normalizeCoverageDomain`), with red-first tests in
  `startGoal.coverage.test.tsx`; focused suites 17/17 pass, `pnpm check`, design-token audit, migration lint,
  deploy triggers, scope-check and `pnpm build` pass. Live `/start` at 1280 and 390 with a real Playpower Labs
  Ashby link shows "Company identified: Playpower Labs · Backend Software Engineer" and the waiting coverage line
  + explainer with no overflow; `GET /api/company-coverage/stripe.com` answers
  `{domain: "stripe.com", state: "waiting", companyName: "Stripe"}`. No price, plan, money, login, identity,
  credit, request, migration or switch change.

- ACTIVATION-coverage-before-resume: the /start line says it plainly, and offers a way forward — 27 Dec 2026 —
  Instinct. Live 27 Dec at 390 on web `b05c337c0`: `/start` with a real Airbnb job link showed "Company
  identified: airbnb.com", "Request now · goes to Airbnb employees as they join" and the D-439 explainer. That
  is the state #99 is about: a skimmer reads it as "Airbnb employees will see it", and the only thing that says
  otherwise is the phrase "as they join". The owner's own #99 words for this state are "No verified employee
  yet. You can still send; it waits privately", and the 27 Dec instruction is that the seeker learns before the
  resume and is not left stuck. So at `/start` only: the waiting line is now "Nobody at <Company> can review
  your request yet." with "You can still send it. It waits privately, and nothing is spent until a verified
  <Company> employee joins SkipWait.", and beneath it SEEKER-meanwhile (D-456, live since D-538) lists up to
  three companies where a verified employee can review the request today, with their matching open jobs, read
  from `/api/companies/<slug>/similar`. `GET /api/company-coverage/:domain` now also returns the directory's
  `companySlug` (the same public slug `/explore/<slug>` uses) so the offer needs no second lookup; it is still
  SELECT-only and carries no person, email, exact count or request (D-174). D-439's label is unchanged on the
  company page, the ask drawer and `/ask`, where it replaced a bare dead-end label. A failed coverage read still
  shows nothing extra. No price, plan, money, login, identity, credit, request, migration or switch change.
