# JOBS-numbered-pages — numbered /jobs pages (D-612)

Local pixel proof over the built production bundle (`pnpm build`), fictional fixtures only, no account, provider or
production write. Source commit `49de53b2c0` (branch merged with main, including `JOBS-newest-first` / D-611 posting ages). Chromium `151.0.7922.34`.

Reproduce: `pnpm build && node design/goal-ui/captures/jobs-numbered-pages/capture.mjs`

| Viewport | Overflow | Serious axe | Unmocked calls | Page errors | Writes | Page-link targets |
| --- | --- | --- | --- | --- | --- | --- |
| 1280×800 | 0 | 0 | 0 | 0 | 0 | 44×40 to 86×40 (next/previous) |
| 390×844 | 0 | 0 | 0 | 0 | 0 | 44×48 to 86×48 (at least 44 px) |

Captures (full page, `local-proof.json` holds dimensions and SHA-256):

- `page-1-1280.png`, `page-1-390.png` — `/jobs` page 1 of 100: first, pages around, last (`1 2 3 4 … 100`) and Next; no Previous on page 1.
- `page-2-1280.png`, `page-2-390.png` — clicking `Page 2` moves the address to `?page=2`, loads offset 50 (`Platform Engineer 51…100`), shows Previous and Next, and focuses the Next link by keyboard.
- `last-page-1280.png`, `last-page-390.png` — `/jobs?page=250` (past the end of 5,000 jobs / 100 pages) replaces the address with `page=100` and shows the last page; no Next.
- `filter-reset-1280.png`, `filter-reset-390.png` — changing Work mode on page 99 returns to page 1 with `workMode=hybrid` and no `page` in the address.

Verified in the same run: `5,000 jobs match this search.` count line; real anchor `href`s (`/jobs?page=2`, …); the current
page carries `aria-current="page"`; on the phone the filters open in the existing dialog and applying one resets the page.

## Scoring (D-528)

- **Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8.** Intent: the jobs list pages like LinkedIn with numbered links
  and the page in the address (D-612). Win: jump straight to any page instead of repeated "Load more roles" clicks;
  each page is one 50-role request. Trust: the total count is stated, links are real anchors with accessible names, a
  page past the end lands on the last page instead of an empty result, and a failed page keeps its address and filters.
  Return: pages are bookmarkable and browser Back/Forward works. No fake data, no new dark patterns.
- **Agent: read 2 · act 2 = 4/4.** Read: a plain fetch of `/jobs?page=2` returns the same roles, total count and
  numbered page links in server-rendered HTML (`functions/jobs/index.ts` + `shared/jobsListPageHtml.ts`), with an
  `ItemList` JSON-LD; failures fall back to the existing page. Act: `/api/jobs/results` keeps the documented public
  `offset`/`total`/`nextOffset` reads and `llms.txt` documents `/jobs?page=<n>` and page links; no new permission or
  write path.
