# REFER-verify-candidates-entry-verdict: the /verify done panel offers candidate search to accounts the server says cannot use it

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-3701.md) · `agent/queue/refer-verify-candidates-entry-verdict` · no dependencies. Implementation needs a separate assignment.

**Human:** A person verifies their work email at their company and lands on the done panel. It offers "Find people who want a referral at your company." and a "Find candidates" button. They tap it and the page says "We couldn’t load candidates" / "Verify your work email to see candidates." — right after they verified. The home page already hides this entry for accounts the server says cannot use candidate search; the done panel and the search page do not.

## Evidence (28 Dec 2026, origin/main `50af58325`; code read and a jsdom probe)

- **The done panel mounts the entry with no verdict.** `client/src/pages/goal/verify/GoalVerify.tsx:131-190` `VerifiedResult` renders `<FindCandidatesEntry className="mt-4" getToken={fetchToken} />` at `:172` with no `available` prop. `client/src/pages/goal/referrer/FindCandidates.tsx:168-170` `FindCandidatesEntry({ getToken, className = "", available = true })` returns `null` only when `!REFERRER_SEARCH_ENABLED || available !== true`, so the default is `true`.
- **The home already gates the same entry.** `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:486-489` carries the BUG-3347 comment ("the server's referrerSearchAvailable verdict gates the mount so an ineligible (demo/sandbox/operator/unlisted) referrer never requests the aggregate route that answers 403") and passes `available={home.data?.access.referrerSearchAvailable === true}`. The verify done panel is the one entry point that ignores it.
- **What the server says for an ineligible verified account.** `server/referrerSearch.ts:252-320` `referrerSearchViewerAvailable` returns false for a viewer who is not verified, is at an unlisted/hidden company (`:280`), is a sandbox account (`:282`), is on an operator domain (`:283-286`), is suspended, or when the read fails (fail closed). `server/referrerSearchRoutes.ts:62` defines `VERIFY_REQUIRED = "Verify your work email to see candidates."`; the aggregate route (`:207`) and the candidates route (`:194`) answer `403 { error: VERIFY_REQUIRED }` when the service returns `{ state: "denied" }`.
- **What the page does with that 403.** `FindCandidates.tsx:216-217` gates on `useReferrerAccess()` (which calls `fetchCompanyAccess(fetchToken)` without `referrerSearch: true`, so `access.status === "verified"` for any verified account); the search effect (`:260-263`) puts the 403 `payload.error` into `error`, and `:398` renders `<GoalErrorState title="We couldn’t load candidates" body={error} retry={...} />` — a verified employee is told "Verify your work email to see candidates." right after verifying, with a Try again that repeats the 403.
- **Probe (origin/main `50af58325`, temporary test, removed).** Rendered the real `/verify` flow with `GET /api/company-referrals/access?referrerSearch=1` answering `{ verifiedCompanyAccess: true, workEmailDomain: "tcs.com", companyName: "TCS", companyInitials: "T", referrerSearchAvailable: false }` and `/api/referrer-search/aggregate` answering 403 `{ error: "Verify your work email to see candidates." }`; after the code the done panel rendered `find-candidates-entry` and requested `/api/referrer-search/aggregate` (1/1 passed).
- **Not covered** (28 Dec 2026, origin/main `50af58325`; rows on main and the files of the open pull requests checked): BUG-3347 fixed the `/referrer-home` entry only; `REFER-find-candidates-gate` (D-933) gated the page on verified; `RSEARCH-referrer-ui` / `RSEARCH-release` (D-460, D-526) built the entry and page; no row, packet, decision or open PR names the verify done panel's entry or the page's `referrerSearchAvailable` gate. Open PRs #6414 and #6473 touch `FindCandidates.tsx` for the entry's count failure and the session gate; whoever lands second merges current main and keeps both changes.

## What to build (`owns`)

`client/src/pages/goal/verify/GoalVerify.tsx`, `client/src/pages/goal/verify/verifyGoal.test.tsx`, `client/src/pages/goal/referrer/FindCandidates.tsx`, `client/src/pages/goal/referrer/findCandidates.test.tsx`, this packet and its row file.

- In `VerifiedResult` (`GoalVerify.tsx`), read the server's candidate-search verdict with `fetchCompanyAccess(fetchToken, { referrerSearch: true })` (for example a `useQuery` keyed on the user and `"referrer-search"`, `retry: false`, `staleTime: 60_000`) and pass `available={verdict.data?.referrerSearchAvailable === true}` to `FindCandidatesEntry`; while the verdict is loading or failed, `available` is false, so the entry is hidden and no `/api/referrer-search/aggregate` request is made.
- In `FindCandidates` (`FindCandidates.tsx`), read the same verdict and, when the account is verified but `referrerSearchAvailable === false`, render a truthful unavailable state (for example "Candidate search is available for verified employees at listed companies.") with no search request and no "Verify your work email" message; keep the existing signed-out, checking, error, code_required and unverified gates and the switch-off null return unchanged.
- Red-first tests: in `verifyGoal.test.tsx`, update `stubApi` to answer `/api/company-referrals/access?referrerSearch=1`, add a case with `referrerSearchAvailable: false` where the done panel shows no `find-candidates-entry` and makes no `/api/referrer-search/aggregate` request (fails before), and a case with `true` where the entry renders and the aggregate request is made; in `findCandidates.test.tsx`, add a verified account with `referrerSearchAvailable: false` where the page shows the truthful unavailable state and makes no `/api/referrer-search/candidates` request (fails before), keeping the verified eligible search and the existing gates green.
- **Not in scope:** no change to the server, API shape, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no change to the candidate-search contracts, the home entry or the interest flow.

## 10/10 precheck (D-437)

- **Truth (D-153):** an ineligible verified account is never told to verify its work email and never sees an entry that 403s; the page says candidate search is for verified employees at listed companies.
- **Any device:** the done panel and the page keep their existing layout at 390x844 and 1280x900; the entry is simply absent for ineligible accounts and the unavailable state uses the existing goal states.
- **Accessibility:** the unavailable state is plain text in the existing goal frame; no new control is added.
- **Empty, error, offline:** the verdict read fails closed (entry hidden, no aggregate request); the page's existing error and offline states stay; no new fetch is added beyond the verdict read the home already uses.
- **Trust:** the panel and the page agree with the home and the server on who can use candidate search; no false verification prompt.

## Acceptance

- Red-first pins in `verifyGoal.test.tsx` and `findCandidates.test.tsx`: fail before (entry rendered and aggregate requested with `referrerSearchAvailable: false`; page shows the 403 verify message) and pass after; the eligible verified cases stay green.
- `pnpm check`, `pnpm vitest run client/src/pages/goal/verify/verifyGoal.test.tsx client/src/pages/goal/referrer/findCandidates.test.tsx`, `node scripts/design-token-audit.mjs` and required CI on the exact head pass (D-082).
- Live readback after release: a verified account with `referrerSearchAvailable: false` sees no candidate-search entry on the `/verify` done panel and a truthful unavailable state on `/referrer/find-candidates`; an eligible verified account still sees the entry and the search.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `50af58325`: `client/src/pages/goal/verify/GoalVerify.tsx:131-190`, `client/src/pages/goal/referrer/FindCandidates.tsx:168-170,216-217,260-263,398`, `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:486-489`, `server/referrerSearch.ts:252-320`, `server/referrerSearchRoutes.ts:62,194,207`.
- Related rows and decisions: D-064, D-460, D-526, D-933, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-verify-candidates-entry-verdict: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 39ef — 2026-12-28 — branch agent/queue/refer-verify-candidates-entry-verdict
