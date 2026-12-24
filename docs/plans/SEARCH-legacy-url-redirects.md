# SEARCH-legacy-url-redirects: old addresses answer with the page that replaced them

Status: done — 4f754e981 — new-provider-19/deepseekv4.1-flash-1214 · 6ed0 — 2026-12-24 — branch agent/architect/legacy-url-redirects. Registered 2026-12-14 by the SkipWait build session under D-200 (2).

## What Search Console shows

Domain property `skipwait.me`, Pages report, last update 12/10/26: 346 indexed, 417 not indexed in 7 groups.

| Reason | Pages | Read |
| --- | --- | --- |
| Alternate page with proper canonical tag | 311 | Fine. |
| Page with redirect | 36 | Fine. |
| Not found (404) | 29 | This packet. |
| Blocked by robots.txt | 6 | Deliberate, see below. |
| Soft 404 | 5 | Not in scope here. |

## The 29 not-found URLs

All of them are shapes an earlier version of the site served. No page the app serves today links to any of them
(the sitemap's 294 URLs, the landing pages and the app bundle were checked on 12/14/26), so there is no internal
link to fix: Google is retrying addresses it learned when they existed.

- `/login`, with `?role=seeker`, `?role=referrer`, `?tab=signin`, `?tab=signin&role=referrer`, and three
  `?redirect=/r/<token>` variants: the sign-in page is `/sign-in` now.
- `/privacy-policy`, `/terms-and-conditions`: the pages are `/privacy` and `/terms`.
- `/subscribe`: the plans page is `/plans`.
- `/role-select`: the sign-in page carries the role choice.
- `/careers`: the job list is `/jobs`.
- `/leaderboard`, with `?company=` for Linear, Razorpay, Notion, OpenAI, Skipwait, Cadebek, Stripe, Figma,
  Swiggy, Zepto and Anits: no leaderboard exists; the company directory is `/explore`.
- `/$`: a malformed link, not a page.
- `/cdn-cgi/l/email-protection`: Cloudflare's email-obfuscation artifact, not a page.
- `/umami`: the analytics script path the page used to request when an endpoint was configured. The shipped HTML
  carries the unsubstituted placeholder now, so nothing requests it; not a page.
- `/r/<token>` twice: those two answer 200 again already.

## Fix

`functions/_middleware.ts` gains `LEGACY_PAGE_REDIRECTS`: a 301 from each retired path to its replacement, with
the query string carried over so `?redirect=` links still work. `/`, `/$`, `/umami` and
`/cdn-cgi/l/email-protection` are deliberately left as 404s: they were never pages, so a redirect would point at
nothing true.

## The 6 blocked by robots.txt

`/inbox`, `/settings`, `/requests`, `/api/company-referrals/access`, `/api/referrer/home-bundle` and
`/api/referrer/home-bundle?parts=inbox`. All private: three are signed-in app screens and three are authenticated
API reads. `robots.txt` disallows `/api/` with named public exceptions and disallows the private screens by name.
Deliberate; nothing to change.

## Acceptance

- Each retired path answers 301 to its replacement, query string intact; a trailing slash and different case work.
- A URL that was never a page still answers 404.
- A path the app serves is untouched.
- After deploy: `curl -I https://skipwait.me/login?redirect=/r/x` answers 301 to `/sign-in?redirect=/r/x`.

## Explicitly not goals

- No change to `robots.txt`, the sitemap, or the 311 alternate-canonical and 36 redirect groups.
- No new page and no change to any route the app serves.

## Status

- SEARCH-legacy-url-redirects: done — `4f754e981` — new-provider-19/deepseekv4.1-flash-1214 · 6ed0 — 2026-12-24 — verification re-sync (D-986). [PR #2560](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2560) merged as `4f754e981` (head `f7fd149b4`); `LEGACY_PAGE_REDIRECTS` and `legacyRedirectTarget` are on main (`functions/_middleware.ts:285-299`), and the merge is an ancestor of live release `292adc272` (web and API, `GET /api/health` `commitSha` and `build-info.json` `targetSha`). Verified live 24 Dec 2026: `/login`, `/login?redirect=/r/x`, `/role-select`, `/privacy-policy`, `/terms-and-conditions`, `/subscribe`, `/leaderboard?company=Stripe` and `/careers` answer 301 to `/sign-in`, `/sign-in?redirect=/r/x`, `/sign-in`, `/privacy`, `/terms`, `/plans`, `/explore?company=Stripe` and `/jobs`; `/login/` and `/Privacy-Policy` answer 301 too; `curl -I https://skipwait.me/login?redirect=/r/x` answers 301 with `location: /sign-in?redirect=/r/x`; `/umami`, `/$` and `/cdn-cgi/l/email-protection` answer 404; `/sign-in`, `/privacy`, `/terms`, `/plans`, `/explore` and `/jobs` answer 200; `scripts/legacyPageRedirects.test.ts` passes 5/5 on main `3c53fa6e6`. `robots.txt` still disallows the private paths. No change to `robots.txt`, the sitemap or any app route.
