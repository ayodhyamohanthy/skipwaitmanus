# EXPLORE-big-employers: /explore/google, /explore/amazon and /explore/microsoft serve real pages

Status: queued. Registered 2026-12-11 by the SkipWait build session under D-200 (2), from the same SEO pass.

## What is wrong

Three of the most-searched employer pages serve the SPA fallback instead of a company page.

Evidence, 2026-12-11:

- `GET https://skipwait.me/explore/google` returns the homepage document: title `SkipWait` (homepage), and
  `<link rel="canonical" href="https://skipwait.me/" />`. `/explore/amazon` and `/explore/microsoft` behave the same.
- `GET https://skipwait.me/explore/accenture` returns a real page: title "How to get a referral at Accenture"
  and a self-canonical link.
- `GET https://skipwait.me/api/companies` has no row whose slug or name is Google, Amazon or Microsoft.

Cause: the directory has no row for these employers, so `ExploreCompany` has nothing to render and the shell's
default canonical and title are served. This is very likely the bulk of the 40 "alternate page with proper
canonical tag" rows in Search Console.

## Fix

One migration inserts three `listed` company rows with slugs `google`, `amazon`, `microsoft` and their primary
domains (`google.com`, `amazon.com`, `microsoft.com`) so referral paths resolve too. Fields match the shape of
existing rows (name, initials, industry, location, functions JSON, blurb, sortOrder). Inserts are guarded:
an existing slug or domain is left alone.

## Acceptance

- `GET /explore/google` returns a self-canonical `https://skipwait.me/explore/google` and a Google-specific title.
- `/api/companies` returns 144 rows and includes the three slugs.
- The company sitemap includes the three URLs.

## Explicitly not goals

- No slug rename or redirect work (that is `EXPLORE-clean-slugs`).
- No referral-bonus figures, job sources or SEO snapshots for these employers.
