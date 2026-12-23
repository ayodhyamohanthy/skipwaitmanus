# TECH-title-follows-host

**Status:** todo · **Lane:** tech-title-follows-host · **Branch:** agent/instinct/title-follows-host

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
