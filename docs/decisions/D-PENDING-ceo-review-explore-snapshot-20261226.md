---
id: D-PENDING
date: 2026-12-26
status: active
affects: EXPLORE-snapshot-copy
---
**Register `EXPLORE-snapshot-copy`: the static `/explore` HTML served for `/explore` and `/explore?q=...` still carries the old Kit copy — `<h1>Where would you love to work next?</h1>`, "Start with a company. We'll help you make a thoughtful ask.", the title "Explore companies" and a description naming four launch companies — while the live app renders "Get referred." and the search results; a seeker who searches a job title from the landing box sees the old page first, and crawlers or no-JS readers see only the old copy (changeable; rated 6/10).**

CEO review under D-085, D-515, D-200, D-434, D-437 and D-153 · **6/10**. Register [EXPLORE-snapshot-copy](../plans/EXPLORE-snapshot-copy.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 25 Dec 2026 (live web and API `e6b826bc5673c8d8b6bda9dbf4a4671610e9265c`)

- The landing search form is `action="/explore" method="get"` (live `/` HTML), so a seeker who types "software engineer" in the landing box lands on `/explore?q=software+engineer`.
- `GET https://skipwait.me/explore?q=software+engineer` returns 200, 27,720 bytes, with `<main data-skipwait-snapshot="explore">`, `<title>Explore companies — skipwait.me</title>`, `<meta name="description" content="Request a referral at skipwait.me, Wipro, Neutrinos, TCS, and Merkle.">`, `<h1>Where would you love to work next?</h1>`, `<p>Start with a company. We'll help you make a thoughtful ask.</p>` and five launch-company links. The HTML contains neither "software engineer" nor "Get referred".
- The client `client/src/pages/Explore.tsx:249` sets the title "Find a referral" and the description from the live directory (`exploreDescription`), and `:498` renders `<h1>Get referred.</h1>` with "Ask a verified employee. Your name and resume stay private until they accept." and the next step "Search a job title, a company or paste a job link."
- `shared/publicRoutes.ts:43` still declares `/explore` as title "Explore companies", description "Request a referral at skipwait.me, Wipro, Neutrinos, TCS, and Merkle."
- `scripts/prerender-public-pages.tsx:332-337` builds the snapshot from the old Kit copy; `scripts/prerenderPublicPages.test.ts:229` pins `<h1>Where would you love to work next?</h1>`.

No row or open PR covers it: `EXPLORE-real-device-paint` (D-1168) owns the paint timing, not the snapshot copy; `SEARCH-universal` (D-394) owns the search box behaviour and device evidence; `PERF-phone-budget-2500-next` owns the phone budget; none changes the `/explore` snapshot markup, title or description (board and open PRs checked 25 Dec 2026).

## (2) Ruling

Register Tier 2 row `EXPLORE-snapshot-copy` (lane `explore-snapshot-copy`, branch `agent/queue/explore-snapshot-copy`, packet `docs/plans/EXPLORE-snapshot-copy.md`, `syncedTo: D-1275`, dependsOn none, owns `scripts/prerender-public-pages.tsx`, `scripts/prerenderPublicPages.test.ts`, `shared/publicRoutes.ts`, `client/src/pages/Explore.tsx`, the packet, its task row file `docs/plans/tasks/1479-EXPLORE-snapshot-copy.json` and `docs/plans/assignments.json`):

- Replace the `/explore` static snapshot's old Kit copy with the current goal UI copy: `<h1>Get referred.</h1>`, "Ask a verified employee. Your name and resume stay private until they accept.", the next step "Search a job title, a company or paste a job link." and the search box's placeholder "Job title, company or job link"; keep the launch-company links and the referrer door link.
- Update `shared/publicRoutes.ts`'s `/explore` title and description to the current copy (title "Find a referral", description from the directory or the current sentence, not the four launch names).
- Make the client's title/description for a query match the static one (or keep "Find a referral" and the directory description), so the tab title does not change on hydration.
- Red-first `scripts/prerenderPublicPages.test.ts` and a focused `Explore` test pin the new snapshot heading, title and description and that the old "Where would you love to work next?" copy is gone.
- No change to the search behaviour, the results, the directory, the response schema, UI layout, data source, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## (3) Why 6/10, and the case against

The landing search box is the front door and sends every title search to `/explore?q=...`; the first paint there is the old Kit page ("Start with a company") with a stale title and a description naming four launch companies, while the app renders "Get referred." and the results. On a slow phone the old page stays visible until the app hydrates (the real-phone `/explore` paint is 17-18 s, `EXPLORE-real-device-paint`), and crawlers or no-JS readers see only the old copy. **Strongest counterargument:** the app replaces the snapshot on hydration and the search results themselves work; the copy is a first-paint/SEO drift rather than a broken flow, and the snapshot is shared with other open rows (`EXPLORE-real-device-paint`, `PERF-phone-budget-2500-next`, `SEARCH-universal`). Rated 6 not higher because it is copy and metadata on a page whose interactive behaviour is unchanged.

Affects tasks: EXPLORE-snapshot-copy
