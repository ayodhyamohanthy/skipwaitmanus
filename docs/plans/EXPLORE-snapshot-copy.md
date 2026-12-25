# EXPLORE-snapshot-copy: the /explore static HTML still shows the old Kit copy and stale title

**Registration only · 26 Dec 2026 · `todo` · Tier 2 · P1 (named by the pending decision `D-PENDING-ceo-review-explore-snapshot-20261226`).** [D-PENDING-ceo-review-explore-snapshot-20261226](../decisions/D-PENDING-ceo-review-explore-snapshot-20261226.md) · `agent/queue/explore-snapshot-copy` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker types "software engineer" in the landing search box and lands on `/explore?q=software+engineer`. The first paint is the old page: "Where would you love to work next? Start with a company." with a list of five companies, and the tab says "Explore companies". The app then replaces it with "Get referred." and the results. On a slow phone the old page stays visible for seconds; a crawler or a no-JS reader sees only the old copy.

## Evidence (25 Dec 2026, live web and API `e6b826bc5673c8d8b6bda9dbf4a4671610e9265c`)

- The landing search form is `action="/explore" method="get"` (live `/` HTML), so a title search lands on `/explore?q=...`.
- `GET https://skipwait.me/explore?q=software+engineer` returns 200, 27,720 bytes, with `<main data-skipwait-snapshot="explore">`, `<title>Explore companies — skipwait.me</title>`, `<meta name="description" content="Request a referral at skipwait.me, Wipro, Neutrinos, TCS, and Merkle.">`, `<h1>Where would you love to work next?</h1>`, `<p>Start with a company. We'll help you make a thoughtful ask.</p>` and five launch-company links. The HTML contains neither "software engineer" nor "Get referred".
- Client `client/src/pages/Explore.tsx:249` sets the title "Find a referral" and the description from the live directory (`exploreDescription`); `:498` renders `<h1>Get referred.</h1>` with "Ask a verified employee. Your name and resume stay private until they accept." and the next step "Search a job title, a company or paste a job link."
- `shared/publicRoutes.ts:43` declares `/explore` as title "Explore companies", description "Request a referral at skipwait.me, Wipro, Neutrinos, TCS, and Merkle."
- `scripts/prerender-public-pages.tsx:332-337` builds the snapshot from the old Kit copy; `scripts/prerenderPublicPages.test.ts:229` pins `<h1>Where would you love to work next?</h1>`.

No row or open PR covers it (board and open PRs checked 25 Dec 2026): `EXPLORE-real-device-paint` (D-1168) owns the paint timing, `SEARCH-universal` (D-394) owns the search box behaviour and device evidence, `PERF-phone-budget-2500-next` owns the phone budget; none changes the `/explore` snapshot markup, title or description.

## What to build (`owns`)

- **`scripts/prerender-public-pages.tsx`**: replace the `/explore` snapshot's old Kit copy with the current goal UI copy — `<h1>Get referred.</h1>`, "Ask a verified employee. Your name and resume stay private until they accept.", the next step "Search a job title, a company or paste a job link." and the search box's placeholder "Job title, company or job link"; keep the launch-company links and the referrer door link.
- **`shared/publicRoutes.ts`**: update the `/explore` title and description to the current copy (title "Find a referral", description from the directory or the current sentence, not the four launch names).
- **`client/src/pages/Explore.tsx`**: make the client title/description for a query match the static one (or keep "Find a referral" and the directory description), so the tab title does not change on hydration.
- **`scripts/prerenderPublicPages.test.ts`** (red first): pin the new snapshot heading, title and description and that the old "Where would you love to work next?" copy is gone.
- **This packet**, **`docs/plans/tasks/1479-EXPLORE-snapshot-copy.json`** and **`docs/plans/assignments.json`**: row state only.

Not in scope: the search behaviour, the results, the directory, the response schema, UI layout, data source, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any seeker, any device:** `/explore` and `/explore?q=...` first paint says "Get referred." and the current next step; the tab title is the same before and after hydration.
- **Crawlers and no-JS readers:** the static HTML carries the current heading, title and description, not the old Kit copy or the four launch names.
- **Truth (D-153):** the copy matches what the page does; no promise of a result.
- **Failures stay honest:** the snapshot is static; if the app fails to load, the page still shows the current copy and the search box.

## Acceptance

- Red-first `scripts/prerenderPublicPages.test.ts` fails before the change and passes after; focused `Explore` tests pass.
- Live readback after release: `GET https://skipwait.me/explore?q=software+engineer` HTML carries `<h1>Get referred.</h1>`, the current next step and title, and no "Where would you love to work next?".
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the required CI on the exact head pass (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Live reads 25 Dec 2026 (web and API `e6b826bc5673c8d8b6bda9dbf4a4671610e9265c`): `GET /explore?q=software+engineer`, `GET /`, `GET /api/health`.
- `client/src/pages/Explore.tsx:249,498`; `shared/publicRoutes.ts:43`; `scripts/prerender-public-pages.tsx:332-337`; `scripts/prerenderPublicPages.test.ts:229`.
- D-1275, D-1168, D-394, D-437, D-153, D-434, D-200, D-085.

## Status

- EXPLORE-snapshot-copy: todo — registered by the CEO review (docs only, pending decision file `D-PENDING-ceo-review-explore-snapshot-20261226`); no build yet.
