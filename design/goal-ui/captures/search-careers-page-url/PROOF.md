# SEARCH-careers-page-url (D-819) — local pixel proof

Fictional fixtures over the built production bundle (`VITE_COMPANY_TYPEAHEAD=true pnpm build`), served
locally; no account, provider or production write. Reproduce:

```bash
VITE_COMPANY_TYPEAHEAD=true pnpm build
node design/goal-ui/captures/search-careers-page-url/capture.mjs
```

## Captures

- `explore-careers-page-1280.png`, `explore-careers-page-390.png` — `/explore?q=https%3A%2F%2Fstripe.com%2Fcareers`
  with a `company-website` answer for Stripe: the resolved Stripe company row, "Jobs at Stripe" with
  the company's open jobs, and the "See all jobs for “Stripe”" link to `/jobs?q=Stripe` (never the URL).
- `results.json` — 2 captures, 0 horizontal overflow, 0 page errors, 0 unmocked routes, and the
  recorded `See all jobs` href `/jobs?q=Stripe` at both widths.

## Server and client tests

- `server/search.test.ts` — `https://stripe.com/careers`, `https://www.google.com/careers`,
  `https://notion.so/careers`, `https://stripe.com/jobs` and `https://stripe.com/about` answer
  `kind: "company-website"` with the company's own jobs, `jobLink: null`, total/nextOffset and
  location ranking; a specific job URL the posting read resolves stays a `job-link`; an unknown
  domain, a forbidden host and a board job URL stay unchanged.
- `client/src/pages/explore/universalSearch.test.tsx` and `client/src/pages/explore.test.tsx` — the
  pasted careers page URL renders the resolved company row, "Jobs at Stripe" and the "See all jobs"
  link with `q=Stripe`.

Live readback after deploy remains: `GET /api/search?q=https%3A%2F%2Fstripe.com%2Fcareers&offset=0`
should answer `kind: "company-website"`, `companies: [stripe]`, 20 jobs, `total` 725, `nextOffset` 20.
