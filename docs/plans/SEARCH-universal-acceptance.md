# SEARCH-universal-acceptance: the remaining live acceptance legs of the one search box

**Row:** `SEARCH-universal-acceptance` (Tier 2). Registered 22 Dec 2026 from the verification re-sync of
`SEARCH-universal` (PR #4676, commit `2859713d0`), which recorded that the row stays `todo` because these legs are
not met.

## 1. Why

`SEARCH-universal` (D-394, D-463) merged as PR #2277 (`4a1cb1473`). Its verification re-sync (D-986) passed the live
search legs (`/explore?q=product designer` returns job-title results with posting links and "Ask for a referral"; a
Greenhouse job link resolves Verkada with the role "Product Designer" linking to the posting; `stripe.com` opens
Stripe's jobs; `Neutrinos` resolves to `/explore/go-neutrinos`; `product designer in shillong` shows the honest
none state) but recorded four remaining legs, so the row stays `todo`:

1. The `/explore` commit button reads "Find your company"/"Find a job", not the plain "Search" button D-463 asks for.
2. The next step reads "Search for your company, then request a referral.", not "Search a job title, a company or
   paste a job link".
3. A pasted link over 200 characters is refused by `/api/search` (400 `Invalid search`) and the client shows "Use 200
   characters or fewer to search." instead of carrying a link up to 2,048 characters to the job-link path
   (`shared/search.ts` `SEARCH_QUERY_MAX = 200`; `client/src/pages/Explore.tsx:523`).
4. No 320/390/1280 captures for this acceptance exist in `design/goal-ui/captures/`.

The landing-box leg is superseded by D-508 (`LANDING-link-first`).

## 2. Build

1. **Copy (`client/src/pages/Explore.tsx`):** the commit button reads "Search" (or a label that names the one box's
   job: title, company or link) and the next-step line reads "Search a job title, a company or paste a job link",
   keeping the goal-UI next-step block and the existing tests updated (`client/src/pages/explore.test.tsx`).
2. **Long pasted links:** a pasted job link up to 2,048 characters reaches the job-link path instead of a 400: the
   search contract (`shared/search.ts`) and `/api/search` (`server/searchRoutes.ts`) accept a URL-shaped `q` up to
   2,048 characters (or the client routes a URL-shaped input to the job-link path before `/api/search`), the client
   stops showing "Use 200 characters or fewer to search." for a link, and a plain non-link query keeps the 200-char
   cap. Tests in `client/src/pages/explore/companySearch.test.tsx` and `server/search.test.ts`.
3. **Captures:** 320, 390 and 1280 captures of the acceptance in `design/goal-ui/captures/search-universal-acceptance/`
   with a `PROOF.md` naming each leg.

## 3. Acceptance

Every leg above is verified live on the release containing the change: the `/explore` button and next-step copy
match, a pasted link over 200 characters opens the job-link path, and the 320/390/1280 captures exist. Then the
`SEARCH-universal` verification re-sync can mark that row `done`.

## 4. Never

- Change the search ranking, the 200-character cap for plain queries, the landing box (D-508) or any price, money,
  login, identity, privacy or legal text.
- Weaken or delete an existing search test.

## Status

`SEARCH-universal-acceptance`: registered — new-provider-19/deepseekv4.1-flash-1214 · 81ec — 2026-12-22 — branch
`agent/queue/search-universal-acceptance`; packet only, build not started.
