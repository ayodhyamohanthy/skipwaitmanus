# EXPLORE-directory-chunk — before/after captures (D-590)

`/explore` (Find a referral) shows the filtered company directory 24 rows at a time with a
`Show more companies` button, keeping the full filtered count in the summary line.

- **Fixture:** `companies-520.json` — 520 fictional companies (no real directory data), answered by
  the stubbed `GET /api/companies`; every other `/api/*` response is a local fictional fixture.
- **Before:** the live `https://skipwait.me/explore` (pre-change web build) with the same fixture.
  Screenshots are viewport-only because the page is over Chromium's 16,384 px capture limit.
- **After:** the local client from `agent/queue/explore-directory-chunk` served by Vite, same fixture.
- **Script:** `node design/goal-ui/captures/explore-directory-chunk/capture.mjs`
- **Raw numbers:** `receipt.json`.

| Phase | Width | Document height | Company rows | DOM nodes | `How it goes` top | Show more | Horizontal overflow |
| --- | --- | --- | --- | --- | --- | --- | --- |
| before | 390×844 | 34,608 px | 520 | 3,395 | 34,203 px | 0 | 0 |
| before | 1280×900 | 28,062 px | 520 | 3,395 | 27,765 px | 0 | 0 |
| after (initial) | 390×844 | 2,787 px | 24 | 358 | 2,382 px | 1 | 0 |
| after (initial) | 1280×900 | 2,246 px | 24 | 358 | 1,949 px | 1 | 0 |
| after (21 clicks) | 390×844 | 34,475 px | 520 | 3,333 | 34,070 px | 0 | 0 |

After: 24 rows plus `Show more companies`, summary still `520 companies`, every company reaches
after 21 clicks and the button disappears. Zero page errors in every run.

| File | What it shows |
| --- | --- |
| `before-390.png` | Live `/explore` first screen at 390 (520-row list below, page 34,608 px tall) |
| `before-1280.png` | Live `/explore` first screen at 1280 |
| `after-390.png` | Chunked `/explore` at 390: 24 rows, `Show more companies`, `How it goes` on the same page |
| `after-1280.png` | Chunked `/explore` at 1280 |
