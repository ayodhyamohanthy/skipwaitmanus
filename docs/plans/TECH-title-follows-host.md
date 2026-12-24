# TECH-title-follows-host

**Status:** done — 2fd069579 — verification re-sync (D-986) by new-provider-18/deepseekv4.1-flash-1214 · 2204 — 2026-12-24 · **Lane:** tech-title-follows-host · **Branch:** agent/instinct/title-follows-host

## Problem

skipwait.tech serves the product, but every page on it titled itself `skipwait.me`:

- `<title>Ask for a referral — skipwait.me</title>` in the served HTML
- `document.title` after hydration, from the client's suffix
- `og:title`, `og:site_name` and per-page titles that name the brand in words
  ("Sponsor a role on skipwait.me")

The canonical and og:url already followed the host. The title did not, so the browser tab,
the share card and the search result all named a different site than the one being read.

The wordmark in the page body stays as it is, and the logo link already points at `/`, so
it lands on the host the visitor is on.

## Fix

`publicBrandHost` in `shared/publicOrigin.ts` names the host a page calls itself by. The
middleware's `rewriteOriginForHost` now also renames the brand inside `<title>`,
`og:title`, `og:site_name` and `twitter:title` for the product hosts, and
`client/src/lib/seo.ts` builds its title suffix and its brand words from the same helper.
`skipwait.me` output is unchanged, including the wordmark in the body.

## Proof

- `shared/publicOrigin.test.ts`: a .tech page is titled with its own host, its og:title
  follows, and the wordmark in the body is untouched; a .me page is unchanged.
- After deploy: the served HTML title and `document.title` on skipwait.tech both read
  `skipwait.tech`, and skipwait.me still reads `skipwait.me`.

## Status

- TECH-title-follows-host: done — 2fd069579 — verification re-sync (D-986) by new-provider-18/deepseekv4.1-flash-1214 · 2204 — 2026-12-24 — [PR #2629](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2629) (head `75a8af053`, merged as `2fd069579` on 16 Dec 2026) is an ancestor of main and of the live web/API SHA `21c4f7e71` (`GET /api/health` `commitSha`; `build-info.json` `targetSha`). Every acceptance leg passes:
  - `shared/publicOrigin.test.ts` 5/5: a .tech page is titled with its own host, its `og:title` follows, the wordmark in the body is untouched, and a .me page is unchanged.
  - Served HTML on `https://skipwait.tech/` reads `<title>Search jobs and ask a verified employee for a referral — skipwait.tech</title>`, `og:title` and `twitter:title` end `— skipwait.tech`, `og:site_name` is `skipwait.tech`, canonical and `og:url` are `https://skipwait.tech/`; `/jobs`, `/plans`, `/ask`, `/explore`, `/pricing`, `/sign-in` and `www.skipwait.tech` all title with `skipwait.tech` (e.g. `/jobs`: `Browse roles worth a referral — skipwait.tech`).
  - Hydrated `document.title` (Playwright, 1280x840): `https://skipwait.tech/` reads `Search jobs and ask a verified employee for a referral — skipwait.tech` and `https://skipwait.tech/jobs` reads `Browse roles worth a referral · skipwait.tech`; `og:title`, `og:site_name` and `twitter:title` follow the host.
  - `https://skipwait.me/` and `https://skipwait.me/jobs` still read `skipwait.me` in served HTML and hydrated `document.title`; the wordmark in the .tech body stays `skipwait.me` (logo `alt`/`aria-label`).
  - Nothing remains unverified on this row. No runtime change.
