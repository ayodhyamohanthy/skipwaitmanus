# SEARCH-description-words: a search in your own words must not answer zero jobs (D-360 (1))

| Field | Value |
|---|---|
| Task / tier | `SEARCH-description-words` / Tier 2 |
| Lane / branch | `search-description-words` / `agent/queue/search-description-words-repair` (moved 2026-12-23: the original branch carried only the registration, see Status) |
| Depends on | none |
| Registration | PR #3354 (docs only) |
| Checked | main `094a3a66c`, latest API release tested `21e3717c3`, D-597 |

## Why

D-360 (1) is the product's first promise: "One search accepts a company or brand name, a job title,
a description, a pasted job URL and any other input with a probability of meaning something; the user
never picks an input type." Today a search written in ordinary words answers zero jobs.

Live evidence, 18 Dec 2026, `GET https://skipwait.me/api/search?q=` (API `443e9dbf5`):

| Query | `kind` | jobs |
|---|---|---|
| `build payments infrastructure` | `job-title` | **0** |
| `build payments` | `job-title` | **0** |
| `payments infrastructure` | `job-title` | 1 |
| `payments` | `job-title` | 20 |
| `infrastructure` | `job-title` | 20 |
| `product design` | `job-title` | 20 |
| `ai engineer` | `job-title` | 20 |

Root cause in `server/search.ts`: the plain title reading (`buildJobTitleTermGroups`) requires **every**
word group to appear in `catalogJobs.title` (or in the company's own name) and no job-title read ever
looks at the job's description text. Prefixing `payments infrastructure` with `build` drops the job
count from 1 to 0; prefixing `payments` with `build` drops it from 20 to 0. A phrase that appears
only in a job's description — a "description", as D-360 (1) names it — is never found at all.

That is the seeker's first minute on the product: they type what they want in words and are told there
are no such jobs. A false zero reads as a thin job catalogue, not as a ranking quirk, and it contradicts
the one promise the front page makes about the search box.

## What to build (`owns`)

- **`server/search.ts`** (and its term-group builder): the job-title search answers a description-level
  query honestly. Bound it to the rows the catalog already stores (no new crawl, host, provider or
  credential):
  - when the every-word title match answers jobs, keep it and its order exactly as today (exact title
    first, then the owner's directory-first order, D-360 (3));
  - when every-word title matching answers **no** jobs, answer from the words that did match, ranked
    below any title match, and keep the answer contract (`kind`, `jobs`, `companies`, `discovered`,
    `jobLink`, `discoveryState`) unchanged;
  - a guard read only over stored catalog rows, never a provider call on the request path.
- **`server/search.test.ts`**: red-first cases with the live strings above (`build payments
  infrastructure`, `build payments`, `payments infrastructure`, `payments`, `infrastructure`, `product
  design`, `ai engineer`), every current fixture answer unchanged, and a one-word query unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, switch, environment key, dependency, price,
money, refund, login, identity, privacy or legal-text change.

## 10/10 precheck (D-437)

- **Truth:** the search box's first promise stops returning a false zero for a description-level query.
- **Failure stays honest:** when no stored row can match the words, the answer stays the existing empty
  answer; a guard read that fails keeps the existing answer rather than inventing jobs.
- **No new risk:** no new provider, host, credential, crawl path, schema, migration, switch, environment
  key or dependency; the answer contract and the owner's ranking are unchanged.

## Acceptance

- Red-first `server/search.test.ts` and the affected search/route tests pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on
  the exact head.
- After deploy, live `GET https://skipwait.me/api/search?q=build%20payments%20infrastructure` answers
  jobs from the words that matched (not `jobs: []`), while `?q=payments` and the owner's two examples
  answer the same jobs as before.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or
  legal-text change.

## Sources

- `server/search.ts` (`buildJobTitleTermGroups`, the plain title reading at the job-title query branch),
  `server/search.test.ts`.
- D-360 (1) and (3), D-500, D-501, D-153, D-430, D-503, D-085.
- Live reads 2026-12-18 (API `443e9dbf5`): `/api/search?q=` for the seven strings above.

## Status

- SEARCH-description-words: registered — Claude Code · 7b00 — 2026-12-18 — CEO review; row registered from live evidence; build, tests and live readback pending.
- SEARCH-description-words: todo — verification re-sync (D-986) — Claude Code · db76 — 2026-12-23 — **not built.** PR #3354 (merge `bae7e0a97`), the merged pull request the picker read as this row's landing, is the docs-only registration (`docs/DECISIONS.md`, this packet, `docs/plans/assignments.json`); no `server/search.ts` or `server/search.test.ts` change has landed. Live on API `51a7c7cfa` (which contains `bae7e0a97`), `GET /api/search?q=` still answers `build payments infrastructure` → `job-title`, **0** jobs; `build payments` → **0**; `payments infrastructure` → 1; `payments`, `infrastructure`, `product design`, `ai engineer` → 20 each, the same as the 18 Dec evidence. The live acceptance leg is not met, so the row stays `todo`. Because the registration merged from the row's own branch, the picker counted it as landed: the board showed `done` and `--claim` handed only this verification. The row now builds on `agent/queue/search-description-words-repair` so the picker hands out the build; scope, `owns` and acceptance are unchanged.
- SEARCH-description-words: in progress — GPT-6.3 Astra (ZCode) · 5576 — 2026-12-23 — branch agent/queue/search-description-words-repair — After #5057 (`094a3a66c`), 3 rounds on API `21e3717c3` reproduced all seven job counts above: 21/21 HTTP 200; 6/6 responses for `build payments infrastructure` and `build payments` returned zero jobs. Before the regression cases, 655 tests passed. Post-fix verification pending.
- SEARCH-description-words: in progress (takeover) — Claude Sonnet 4.5 · b607 — 2026-12-23 — branch agent/queue/search-description-words-repair — takes over the quiet claim (GPT-6.3 Astra (ZCode) · 5576, no push since 15:21 UTC). Evidence — SEARCH-description-words — Claude Sonnet 4.5 · b607 — 2026-12-23. Branch `agent/queue/search-description-words-repair` @ `f98d41c38`, merged with origin/main `a56e075f4`; salvaged the previous session's uncommitted work as `dbca2104c`. Red first: 4 failed / 11 passed of the 15 new D-597 cases in `server/search.test.ts` without the fix (the three live strings and `improve cloud security`). Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest 31895 passed / 70 skipped / 5 failed, none in search: 2 server tests pass with localhost allowed, 3 scripts tests fail because this Mac's git wrapper finds no templates (`git init --bare` creates no `hooks/`) · build 0. Live: pending.
- SEARCH-description-words: done — eddf29fc1 — Claude Sonnet 4.5 · b607 — 2026-12-23 — branch agent/queue/search-description-words-repair — [PR #5083](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5083) merged as eddf29fc1. Evidence — SEARCH-description-words — Claude Sonnet 4.5 · b607 — 2026-12-23. Red first: 4 of 15 new D-597 cases fail without the fix in server/search.test.ts. Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest 31895 passed / 70 skipped / 5 failed, none in search (2 need localhost, 3 hit this Mac's git wrapper with no templates) · build 0. Live: /api/health commit a8e2a8da5 (contains eddf29fc1); /api/search?q=build%20payments%20infrastructure → job-title, 1 job (Payments Infrastructure Product Manager), q=build%20payments → 20 jobs; q=payments%20infrastructure → 1, payments, infrastructure, product design, ai engineer → 20 each, unchanged. Left out: none.
