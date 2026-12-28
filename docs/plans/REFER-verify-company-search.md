# REFER-verify-company-search: the work-email verification company picker lists all 749 listed companies with no search or filter

| Field | Value |
|---|---|
| Task / tier | `REFER-verify-company-search` / Tier 2 |
| Lane / branch | `refer-verify-company-search` / `agent/queue/refer-verify-company-search` |
| Packet | `docs/plans/REFER-verify-company-search.md` |
| Checked | main `90126bb31`, D-887 |
| Depends on | none |

## Why

The referrer's first step after the work-email code is `/verify`'s "Where do you work?" company picker.
It renders every listed company as a radio button in one flat grid
(`client/src/pages/goal/verify/GoalVerify.tsx:285-296`), with no search or filter. The live directory
(`GET https://skipwait.me/api/companies`, 20 Dec 2026) returns 749 companies: the first few are
skipwait, wipro, go-neutrinos, tcs, merkle, pinterest, kpmg, accenture, capgemini, infosys,
cognizant, kraken, mongodb, korn-ferry, snowflake, blackrock, hashicorp, discord, 1password,
varonis, ... and the last is zopa. A referrer at a company later in the list (e.g. zopa at index
748) must scroll through hundreds of radio buttons to find their employer; on a phone (390) the
grid is one column. The default selection is Wipro (`DEFAULT_COMPANY = "wipro"`,
`GoalVerify.tsx:34,142,158`), so a referrer who does not notice the preselection and presses
Continue is told "This doesn't match Wipro. Wipro emails end in @wipro.com."

- `client/src/pages/goal/verify/GoalVerify.tsx:34` — `DEFAULT_COMPANY = "wipro"`; `:142` the
  `company` state; `:158` the `selected` fallback; `:285-296` the company grid
  `companies.map(item => <button role="radio" ...>)`; `:299` the "Company not listed? Suggest it"
  link. No search input or filter exists in the file.
- `client/src/lib/companyDirectory.ts:40-43` — `fetchCompanyDirectory` reads `GET /api/companies`
  (the whole directory).
- Live `GET https://skipwait.me/api/companies` (20 Dec 2026): 749 companies; stripe at index 26,
  openai 22, google 39, zopa 748.
- `client/src/pages/verifyGoal.test.tsx:126-129,183-186` — pins the Wipro default and the mismatch
  message.

What a referrer hits: after the work-email code they land on "Where do you work?" and must find
their company among 749 radio buttons with no search box; a referrer at a company near the end
scrolls through hundreds of rows, and the preselected Wipro can send a Continue press to a mismatch
error.

No open row or pull request covers it: `REFER-impact-verify-link` (D-882) is the impact page's
"Add work email" link, `REFER-worldwide-verify-return` (D-844) is the company-page return path,
`REFER-company-verify-return` (D-702) is the listed company-page return path, and the other open
referrer rows cover other surfaces (board and open PRs checked 20 Dec 2026).

## What to build (`owns`)

- **`client/src/pages/goal/verify/GoalVerify.tsx`**: add a labelled search input above the company
  grid (label "Search companies", placeholder "Company name or domain", case-insensitive match on
  `name` and `domains`), filter the rendered companies, keep the selected company visible (or show
  a "No companies match" line with the existing Suggest it link), and keep the existing radio
  semantics, the Wipro default and every other step unchanged.
- **`client/src/pages/verifyGoal.test.tsx`** (red first): a search query narrows the list to
  matching companies (by name and by domain); clearing restores the list; a query with no match
  shows the empty line and the Suggest it link; the selected company stays selected; the existing
  Wipro default and flow tests stay green.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Keep every other verify step, copy, API call and the Wipro default unchanged. No server, API shape,
schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer:** typing a company name or domain finds it in one step; the list is short and the
  selected company is clear.
- **Truth:** the filter only narrows the directory's own list; no company is invented or hidden when
  the query is empty.
- **Keyboard and screen reader:** the search input has a label; the radio group keeps its role and
  names; the empty state is announced.
- **Failure stays honest:** a directory read failure keeps the existing error and retry; a no-match
  query says so and keeps the Suggest it link.
- **No new cost or risk:** client-only filter over the existing directory read.

## Acceptance

- Red-first `client/src/pages/verifyGoal.test.tsx`; affected verify suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green
  on the exact head (D-082).
- After deploy, a signed-in referrer at 1280 and 390 types a company name or domain on `/verify`
  and sees the matching company; the existing Wipro flow still passes.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 20 Dec 2026 (main `90126bb31`): `client/src/pages/goal/verify/GoalVerify.tsx:34,142,158,285-299`;
  `client/src/lib/companyDirectory.ts:40-43`; `client/src/pages/verifyGoal.test.tsx:126-129,183-186`;
  live `GET https://skipwait.me/api/companies` 20 Dec 2026 (749 companies).
- D-030, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-verify-company-search: in progress — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-20 — branch agent/queue/refer-verify-company-search.
