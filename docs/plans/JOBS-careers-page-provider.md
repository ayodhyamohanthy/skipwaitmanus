# JOBS-careers-page-provider

**Row:** `JOBS-careers-page-provider` · **Tier:** 1 · **Lane:** `jobs-careers-page-provider` · **Registered by:** D-1027

## Why this is the highest-value thing on the board

Three employers are **posting-verified and unreadable today**: Snap at 155 postings, Wise at 10, Cognizant at 10.
Their postings live on their own career sites, not on a supported board provider, so the directory either has no
company page for them or a page that invites "Ask for a referral" with nothing under it. `careers_page` turns all
three into real pages in one change.

It is also the answer for the 48 companies whose pages carry zero jobs because their careers sites are not readable
boards.

## The five pieces

1. **The provider value, and its admission.** Add `careers_page` to `jobCatalogProviderSchema`
   (`shared/jobCatalog.ts`) and to `EXISTING_SUPPORTED_SOURCES` (`server/jobSources/sourceAdmission.ts`) **with its
   admission reasoning recorded next to the D-524 dispositions**. A new provider is an admission question before it
   is a code question: what may be read, on whose terms, and from which host. Do not add the value and leave the
   reasoning implicit.
2. **The token rule (D-1025).** For `careers_page` the token **is** the hostname where the postings live, lowercased,
   no scheme, no `www`. The hostname token shape already exists for Teamtailor (`shared/boardDiscovery.ts`,
   `TEAMTAILOR_HOST_TOKEN`); reuse the shape, not the provider-specific exemption, and keep the per-provider refusal
   for every provider that has not earned it.
3. **The reader.** Follow the listing page to the posting page and **accept only a posting that has a title on it**.
   `server/jobSources/careerPage.ts` already has `pageLinks` (bounded, 500 links, same-origin) and `parseCareerPage`
   (JSON-LD `JobPosting`, title required by schema). Build on those rather than writing a second parser: a listing
   with no parseable postings is `partial` or `unavailable`, never an empty complete board.
4. **The dispatch.** `fetchJobBoard` (`server/jobSources/greenhouse.ts`) routes provider → reader; add `careers_page`
   there so the sweep, the admin proof and publish-on-admission all reach the same reader. One read path, one write
   path (PERF-first-api-cold-start's rule).
5. **Completeness that cannot lie.** A `careers_page` source may not report `complete` before at least one job row
   exists for it. A board that lists jobs but yields none is `partial` with the reason, which is the rule that stopped
   the false-complete class on 21 Dec.

## The two test employers

- **`career.spendesk.com`** - Teamtailor on the employer's own domain; reachable today through the D-1025 hostname
  rule (`/jobs.rss` answers 200 with 10 items). Use it to prove the hostname path and to keep Teamtailor and
  `careers_page` from drifting into each other.
- **Wise on `wise.jobs`** - its own site, and `/jobs.rss` answers **404**, which is exactly why it needs
  `careers_page` rather than Teamtailor. Use it to prove the listing → posting path on a site that publishes no feed.

Snap and Cognizant are the release cases: 155 and 10 verified postings that appear on their company pages only after
this lands.

## Done means

The three employers have live company pages with their postings, verified through the public page rather than the
API alone; a `careers_page` source cannot read `complete` before a row exists; and the reader refuses a posting with
no title rather than publishing an untitled row.
