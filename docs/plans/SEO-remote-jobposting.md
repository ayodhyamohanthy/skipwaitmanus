# SEO-remote-jobposting: a 100% remote posting gets no JobPosting block at all

Owner request, 26 Dec 2026, out of the validThrough work: "a remote posting has no JobPosting block at all,
so it has no datePosted, no validThrough and nothing for Google to index." Build the fix as its own row, as
remote markup rather than by inventing a country.

## What happens today

`functions/jobs/[id].ts` builds the page's JobPosting block in `jobPageJsonLd`. Its first line is the D-871
rule:

    const addresses = postalAddresses(job.locations);
    if (addresses.length === 0) return null;

When no location resolves to a country the function returns null and the page is served with no
`<script type="application/ld+json" data-skipwait-jsonld="job">` element at all. The page still renders and
still lists the role; it simply carries no structured data, so it is not eligible for the job search
experience and carries no `datePosted` and no `validThrough`.

D-871's reason stands and is not reopened here: a block claiming a location we cannot name is worse than no
block. The gap is that a 100% remote posting is not a posting with an unknown location. It is a posting whose
location is "anywhere we are allowed to hire", and the schema has a shape for exactly that.

## Measured, 26 Dec 2026, on the live site

- 35 postings sampled across eight boards (aleph, bosch, zomato, swisselect-ag, thought-machine,
  high-spirits-hospitality, surfly, andela), each page fetched and checked for the `data-skipwait-jsonld`
  element: 31 carry a block, 4 do not. All four are aleph postings with `locations: ["Remote"]`.
- aleph: 18 of its 23 postings are `locations: ["Remote"]` and `workMode: "remote"`, so 18 of 23 pages on
  that board carry no structured data at all.
- The block is not failing, it is absent: aleph 667011's page embeds `lastFullReadAt: 23:57:24Z` in its page
  payload and has zero occurrences of `validThrough`, because it has no JobPosting node to put one in.

## The current spec, read before writing the shape

Google Search Central, "Job posting (`JobPosting`) structured data", fetched 26 Dec 2026 from
https://developers.google.com/search/docs/appearance/structured-data/job-posting (the fetched page reports
its own publication date as 2026-09-08). What it says about remote work, quoted from that page:

- "For jobs in which the employee may or must work remotely 100% of the time, you must use `jobLocationType`."
- "The `jobLocation` property isn't required if `applicantLocationRequirements` is present."
- "`applicantLocationRequirements`: Use this property to specify geographic location(s) in which employees
  may be located for work from home jobs. At least one country is required."
- "You must specify a minimum of one country from which applicants are eligible to work, using
  `applicantLocationRequirements` (preferred), or a default to the country of a `jobLocation`."
- "Jobs marked as `TELECOMMUTE` must be fully remote. Don't mark up jobs that allow occasional work-from-home,
  jobs for which remote work is a negotiable benefit, or have other arrangements that are not 100% remote."
- "In addition to adding `jobLocationType`, the job description must clearly state that the job is 100%
  remote."

The working example on that page is `jobLocationType: "TELECOMMUTE"` with
`applicantLocationRequirements: { "@type": "Country", "name": "USA" }` and no `jobLocation`. A list is also
allowed: the page shows an array of `State` requirements for a job open in Michigan and Texas.

## The country was already in the board's payload and our reader threw it away

This is a bug, not a judgement call about what country to claim for a remote role. The employer states the
country, the board's own payload carries it, and our reader drops it on the floor.

### Where the country comes from, and why this is not an invented claim

The posting's own board usually states it. Aleph is an Ashby board; its public payload at
https://api.ashbyhq.com/posting-api/job-board/aleph (fetched 26 Dec 2026) carries, for the same posting:

    "location": "United States"
    "address": { "postalAddress": { "addressCountry": "United States" } }
    "workplaceType": "Remote"

and for others `location: "Americas"` with the same `addressCountry: "United States"`.

Our catalog stores `locations: ["Remote"]` and `rawLocation: null` for those postings. So the country is not
missing from the source; the Ashby reader replaces the board's location with the workplace type and drops the
address. That is the defect to fix first, and it makes the page fix honest rather than a guess: the country
we emit is the one the employer's own board states.

## The change

1. `server/jobSources/ashby.ts`: keep the board's own location and its `address.postalAddress.addressCountry`
   instead of collapsing them to "Remote". `locations` should carry the country (and state, when the board
   gives one); `rawLocation` should keep the board's own string so the value stays traceable.
2. `functions/jobs/[id].ts` `jobPageJsonLd`: add a branch for the case that currently returns null. When the
   posting is remote and a country is known, emit `jobLocationType: "TELECOMMUTE"` with
   `applicantLocationRequirements` naming that country (or the states the board names), and no `jobLocation`.
   When no country is known, keep returning null exactly as today.
3. Nothing about the onsite path changes: a posting whose locations already resolve keeps the block it has
   today, byte for byte.

## Conditions from the owner, carried into the row

- The spec was read and is cited above, with the fetch date, before any shape was written.
- `applicantLocationRequirements` comes from the employer's own board, never from a list we assemble. Where a
  board states only "Remote", the page keeps emitting nothing: at least one country is required by the spec,
  and a country we cannot source is a claim we cannot support.
- The onsite block is untouched.
- The row must measure, on the same sample, how many postings have no block before the change and how many
  gain one after it.

## Acceptance

- Red-first tests: a remote posting with a stated country emits TELECOMMUTE plus that country and no
  `jobLocation`; a remote posting with no stated country still emits nothing; an onsite posting's block is
  unchanged.
- The Ashby reader test proves the board's location and address country survive into `locations` and
  `rawLocation`.
- Measured after deploy on the same eight-board sample: block coverage before and after, with the aleph
  count named.

## What is measured, and what is not

Measured: the eight-board page sample above, and aleph's payload and stored rows.

Not measured, and the row must not claim otherwise:

- The catalog-wide number of postings with no JobPosting block. The sample is eight boards; the other four
  sampled boards had zero remote-only postings, so the share of the catalog this affects is unknown until the
  whole catalog is counted rather than a sample.
- How often a board states a remote role with no country at all. After the reader fix this is the set that
  still emits nothing, and its size decides how much stays dark. It is unmeasured; measure it after the
  reader change by counting remote postings whose locations resolve to no country, and put that number in the
  row before claiming any coverage win.

## Out of scope

Changing D-871, changing the validThrough derivation, touching the onsite block, inventing a country list for
a posting that names none, and any change to what the page displays to a reader.

## Status

- SEO-remote-jobposting: in progress — DeepSeek V4.1 Flash 1214 · 02a4 — 2026-12-26 — branch agent/queue/seo-remote-jobposting
- SEO-remote-jobposting: evidence — DeepSeek V4.1 Flash 1214 · 02a4 — 2026-12-26 — the build was already on `main` at claim time: PR #5709 (merge `a6228b993`, branch `agent/queue/remote-jobposting`) landed the Ashby reader keeping `address.postalAddress.addressCountry` (and `addressRegion`) in `locations` and a `jobPageJsonLd` branch reading `job.rawLocation`. This branch finishes the row on `agent/queue/seo-remote-jobposting`: (1) `functions/jobs/[id].ts` removes the `job.rawLocation` read — `JobsResultsJob` omits `rawLocation` (`shared/jobsResults.ts:753`) and `GET /api/jobs/667011` carries none, so the branch was unreachable and a `TS2551`; a remote posting resolves through D-871's existing block (`jobLocationType: "TELECOMMUTE"` + `applicantLocationRequirements`, unchanged, pinned by `scripts/jobPageFunction.test.ts`), and a remote posting whose locations resolve to no country still returns `null`; (2) new `server/jobPageJsonLd.test.ts` pins the four cases (stated country `["United States"]` → `TELECOMMUTE` + `{"@type":"Country","name":"United States"}` + `datePosted`; `["Ontario, Canada"]` → `addressRegion: "ON"` with `addressCountry: "CA"`; `["Remote"]`/`[]` → `null`; onsite block byte for byte); (3) `server/jobSources/ashby.test.ts` adds the state+country case (`Ontario, Canada`).
- SEO-remote-jobposting: red-first proof — DeepSeek V4.1 Flash 1214 · 02a4 — 2026-12-26 — restoring `server/jobSources/ashby.ts` and `functions/jobs/[id].ts` to `35cb67891^` makes `server/jobSources/ashby.test.ts` fail 2/24 (`keeps the board's stated country for a remote posting instead of collapsing it to Remote`, `keeps the board's stated state next to its country for a remote posting`), while `server/jobPageJsonLd.test.ts` stays 4/4 (it pins the D-871 block the reader fix makes reachable); with the branch, `vitest run server/jobPageJsonLd.test.ts server/jobSources/ashby.test.ts scripts/jobPageFunction.test.ts --maxWorkers=1` → 3 files, 44/44 passed.
- SEO-remote-jobposting: measured live after deploy (26 Dec 2026, `https://skipwait.me`, build includes #5709) — aleph 23/23 postings carry a `data-skipwait-jsonld="job-posting"` block and all 20 remote ones carry `TELECOMMUTE` (before: 18 of 23 had none; 5/23); the eight boards' full live set is 135 postings (aleph 23, bosch 50, zomato 3, swisselect-ag 22, thought-machine 26, high-spirits-hospitality 9, surfly 2, andela 0) and 135/135 carry the block (before, the packet's 35-posting sample: 31/35); `GET https://skipwait.me/jobs/667011` shows `jobLocationType: "TELECOMMUTE"`, `applicantLocationRequirements: [{"@type":"Country","name":"United States"}]`, `datePosted: "2026-12-23"`, `validThrough: "2026-12-26T18:00:27.000Z"`, `locations: ["United States"]`. Remote postings whose locations resolve to no country: 372 of 6,797 live remote postings (`/api/jobs/results?workMode=remote`, all 136 pages enumerated); the catalog-wide count of postings with no block remains unmeasured (the catalog holds 51,818 postings; the eight-board figure is not the catalog).
- SEO-remote-jobposting: note — DeepSeek V4.1 Flash 1214 · 02a4 — 2026-12-26 — the packet's "no jobLocation" clause for the new branch has no reachable input (`rawLocation` is not sent to the page) and the resolved-location remote block is kept byte for byte per "The change" §3 and `scripts/jobPageFunction.test.ts:114` (`jobLocation` present with `TELECOMMUTE`); no schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal, ranking-order or other source change.
