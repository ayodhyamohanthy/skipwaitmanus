# SKIPPY-large-job-pages: Skippy reads large job pages such as Google Careers

| Field | Value |
|---|---|
| Task / tier | `SKIPPY-large-job-pages` / Tier 2 |
| Lane / branch | `skippy-seeker` / `agent/queue/skippy-large-job-pages` |
| Depends on | none |
| Checked | main `56600088f`, D-739 |

## Why

Skippy's job-page reader (`fetchJobText` in `server/skippieSeekerDeps.ts`) reads a pasted job link through the
shared safe public fetcher (`fetchPublicJobLink` in `server/jobLinkPreview.ts`). That fetcher used a fixed
512 KB body cap and a 5 s timeout, sized for the link-preview card. Large career pages such as Google Careers
keep the job description after inline scripts and their HTML is larger than that cap, so the fetcher returned
an empty body and Skippy answered as if no job text could be read and asked the seeker to paste the text.

## What to build (`owns`)

- **`server/jobLinkPreview.ts`**: let a caller ask `fetchPublicJobLink` for a larger bounded read through an
  optional `{ maxBytes, timeoutMs }` argument, clamped to hard caps (2 MB / 15 s). Every existing caller keeps
  the 512 KB / 5 s defaults. DNS pinning, redirect rules and the byte cap stay enforced.
- **`server/skippieSeekerDeps.ts`**: `fetchJobText` asks for a 2 MB / 10 s bounded read, and
  `stripRawTextBlocks` removes `script`/`style`/`noscript` bodies in one linear forward pass so a large page
  cannot make the reader rescan to the end of the page for every unclosed opening tag. HTML entity decoding
  decodes `&amp;` last so a page cannot be double-unescaped (CodeQL alert on the changed lines).
- **`server/skippieSeekerDeps.test.ts`** and **`server/jobLinkPreview.test.ts`**: prove the options are
  forwarded and bounded, a large script block still yields the description, repeated/unclosed script tags do
  not become quadratic, and `&amp;lt;` stays `&lt;`.
- **`docs/SYSTEM_MAP.md`**: note Skippy's bounded 2 MB / 10 s job-page read.

No route, API shape, flag, schema, migration, env key, dependency, price, money, login, identity, privacy or
legal-text change.

## Acceptance

- Focused Vitest files pass; `pnpm check`, `pnpm build` and required CI green on the exact head.
- A Google Careers job link read through `fetchJobText` returns the description text instead of `null`
  (bounded network check or verified live through Skippy).

## Status

- SKIPPY-large-job-pages: takeover — new-provider-19/deepseekv4.1-flash-1214 · 11ea — 2026-12-19 — PR #3608's red `e2e journeys` was `e2e/referrer-search-release.e2e.ts:272` (the 390 viewport's `/api/referrer-search/aggregate` answered 403 `work_email_code_required`); the same test passes locally on this branch head (39.1s, 1 passed) and the branch diff does not touch referrer search, so the failure was a flake. Merged origin/main (`b5f80135c`), `pnpm check` 0, focused 44/44; CI run 50491531005 pending. Landing is held by the red live release (light 6, D-212).
- SKIPPY-large-job-pages: done — 156f6c847 — DeepSeek V4.1 Flash 1214 · e2e0 — 2026-12-19 — branch agent/queue/skippy-large-job-pages. Core fix already on main via PR #3577 (`e76dda097`, `e464db695`); this branch adds the missing `server/jobLinkPreview.test.ts` bounded-options tests (512 KB / 5 s defaults, 2 MB / 15 s caps, clamping), exports `boundedPublicJobLinkOption`, and makes `stripRawTextBlocks` stop on an unclosed raw-text tag so repeated `<script>` tags cannot rescan quadratically (20,000 unclosed `<script>` tags return null). Red-first: the new `jobLinkPreview.test.ts` cases fail without the exported helper; the unclosed-script test fails on main's `continue` behavior. Gate: `pnpm check` 0 · token audit OK · migration lint OK · deploy triggers OK · `pnpm build` 0 · full vitest 25,116 passed / 59 skipped / 6 failed (2 server files pass 39/39 in isolation; 3 known macOS script flakes `branchHygiene`, `syncClone`, `syncTidy`; `classifyCiChange` passes in isolation). Live check: `fetchJobText` on a Google Careers job link (1.44 MB page) returned 15,805 chars in 2.1 s instead of null. Scope-check: 7 owned paths.
- 2026-12-19: registered from open PR #3567 (branch `fix/skippy-large-job-pages`, queue gate) so the fix can
  land on its own `agent/queue/skippy-large-job-pages` branch.
