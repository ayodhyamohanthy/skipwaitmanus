# EXPLORE-apply-link: Apply on the careers site on each Explore job row

**Status: superseded by D-562 (owner, Dec 17 2026, issue #3031).** The per-job "Apply on the careers site" link
is removed from every job row and the `/jobs` detail panel: the job title opens the original posting and "Ask for a
referral" is the one action button. The company-level "Open <company>'s careers page" link (D-432 (1)) and the
`applyUrl` field in the data and API (D-443) stay. The text below is history.

**Owner request (Dec 11 2026):** "in explore Apply on the careers site should be there".
The company page's careers-site job list (`client/src/pages/explore/CompanyJobs.tsx`)
linked the title to the posting and offered "Ask for a referral", but had no explicit
apply affordance, unlike the worldwide company-jobs list, the universal search results
and the `/jobs` detail panel.

This row carries the `SEARCH-universal` packet's intent (its results name "Apply on the
careers site"); it is registered separately because `SEARCH-universal` answered
`NOT ELIGIBLE` at claim time. It changes no switch, route, money, sign-in or privacy rule.

**Build.** In each row of `CompanyJobs`, the same named link as the sibling lists:
`Apply on the careers site for <title>`, `href` the job's `applyUrl`, a new tab with
`noopener noreferrer`, goal tokens only (`TEXT_LINK`, `text-g-meta`). The row keeps
"Ask for a referral" and the posted date. The mobile row wraps instead of overflowing.

**Never.** Invent an apply URL; render the link for a job whose data failed validation;
change the catalog contracts or the search ranking.

**Proof.** `client/src/pages/explore/companyJobs.test.tsx` pins the link's href, target
and rel per row, its absence when the job is rejected for an unsafe apply URL, and its
presence on the Explore company page. `pnpm check`, the design-token audit and required
CI. On the deployed exact SHA, the company page shows the link for a real job.

Gauge: intent 2 · win 2 · trust 2 · return 1 = 7/8
Human: a seeker scanning a company's open roles wants the direct path to the employer's
posting without hunting for it; naming the destination per job reduces uncertainty
(Hirsh, Mar & Peterson 2012, `docs/PSYCHOLOGY.md`).
Agent: read 2 · act 1 = 3/4 (a real anchor with an accessible name; agents can follow it
like any public link).

## Status

- Registered Dec 11 2026; the change is on `agent/fix/explore-apply-link-20261211`
  (PR #2533). Nothing deployed yet.
