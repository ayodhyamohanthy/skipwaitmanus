# COMPANY-seo-initials: the SEO company page badge shows the first two letters of the name, not the directory initials

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1352.md) · `agent/queue/company-seo-initials` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker searches Stripe, sees the result tile `S Stripe`, taps it, and lands on `/explore/stripe` where the same badge now reads `ST` next to `Engineering · Product · Operations`. On a phone or desktop the badge that identified the company has changed on arrival, and for `Korn Ferry` it reads `KO` instead of `KF`.

## Why

`client/src/pages/explore/CompanySeoDirectory.tsx:35-43` builds the page's `PublicCompany`:

```ts
const company: PublicCompany = {
  industry: "", location: "", functions: [], blurb: "", domains: [seoDocument.identity.domain],
  ...directory.data,
  slug, initials: Array.from(seoDocument.name.trim()).slice(0, 2).join("").toUpperCase(),
  name: seoDocument.name,
  referrerPresence: ...
};
```

`...directory.data` already carries the API company's canonical `initials` (Stripe `S`, Wipro `W`, Korn Ferry `KF`, skipwait.me `SW`); the next line overwrites it with the first two characters of the name (`ST`, `WI`, `KO`, `SK`).

Measured on live skipwait.me, 27 Dec 2026, fresh signed-out contexts:

- `/explore/stripe` at 1280x800 and 390x844: badge `<span aria-hidden="true">` text `ST`.
- `/explore?q=stripe` at 390x844: result tile `S Stripe Engineering · Product · Operations`; `GET /api/companies/stripe` answers `initials: "S"`.
- `GET /api/companies?limit=500`: 875 companies; 854 (97.6%) have canonical initials different from the first-two-characters string (Wipro `W` vs `WI`, TCS `T` vs `TC`, Korn Ferry `KF` vs `KO`, MongoDB `M` vs `MO`, skipwait.me `SW` vs `SK`). `deriveCompanyInitials` (`shared/companies.ts:208-211`) matches 848 of 875; the rest are admin overrides (`SW`, `1P`, `IBM`, `BNP`).

## What to build (`owns`)

- **`client/src/pages/explore/CompanySeoDirectory.tsx`** — in the `seoDocument && seoDocument.identity.kind === "directory"` branch use the canonical initials when the directory read has them (`directory.data?.initials`) and otherwise `deriveCompanyInitials(seoDocument.name)` from `@shared/companies`, never `Array.from(seoDocument.name).slice(0, 2)`. Keep the `...directory.data` spread and every other field unchanged.
- **`client/src/pages/companySeo.test.tsx`** (red first) — the SEO directory render with canonical initials `S` for Stripe shows `S`, not `ST`; a pending-directory render with name `Korn Ferry` shows `KF`, not `KO`. Keep every existing test unchanged.
- **`docs/plans/COMPANY-seo-initials.md`** and its row file **`docs/plans/rows/1624-COMPANY-seo-initials.json`** — row state only. (`node scripts/taskRows.mjs --write` is not needed when the row file is authored directly under `docs/plans/rows/`.)

Not in scope: the company name, H1, functions line, jobs, presence, SEO metadata, opening-only (`COMPANY-opening-only`) pages, any API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order rule.

## 10/10 precheck (D-437)

- **Any seeker, any device:** at 1280 and 390 the company page badge matches the search result tile and `GET /api/companies/:slug` for every company (Stripe `S`, Wipro `W`, Korn Ferry `KF`, skipwait.me `SW` once loaded); while the directory read is pending the badge uses the same two-word rule the server uses, so standard names already match.
- **Screen reader:** the badge is `aria-hidden` and stays so; no new label, control or focus stop.
- **Truth (D-153):** the badge carries the company's own directory initials; nothing new is inferred.
- **Failures stay honest:** no new state; a failed directory read keeps the derived initials and the existing error path.

## Acceptance

- Red-first: the new assertions fail on the pre-change component (`ST` / `KO`) and pass after; `pnpm vitest run client/src/pages/companySeo.test.tsx`, `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Live readback after release at 1280 and 390: `/explore/stripe` badge `S`, `/explore/wipro` `W`, `/explore/korn-ferry` `KF`, `/explore/skipwait` `SW`; `/explore?q=stripe` result tile unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/pages/explore/CompanySeoDirectory.tsx:35-43`; `shared/companies.ts:208-211` (`deriveCompanyInitials`); `client/src/pages/companySeo.test.tsx:42`.
- Live skipwait.me reads 27 Dec 2026 (main `10926aa89`): `/explore/stripe` at 1280x800 and 390x844, `/explore?q=stripe` at 390x844, `GET /api/companies/stripe`, `GET /api/companies?limit=500` (875 companies, 854 differing).
- D-536, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- COMPANY-seo-initials: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 1ad1 — 2026-12-27 — branch agent/queue/company-seo-initials
- COMPANY-seo-initials: done — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 1ad1 — 2026-12-27 — branch agent/queue/company-seo-initials
- Evidence — COMPANY-seo-initials — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 1ad1 — 2026-12-27
  Branch agent/queue/company-seo-initials @ 8062bd248, merged with origin/main 4a5bd6c4c
  Red first: 3 failing before the fix in client/src/pages/companySeo.test.tsx (ST, SK, KO; 17 existing passed)
  Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · focused vitest companySeo.test.tsx 20 passed / 0 skipped / 0 failed · build 0; full suite 33,922 passed / 70 skipped / 11 failed (7 load flakes pass alone; 3 env+base branchHygiene/syncClone/syncTidy; decisionIdAssign from origin/main's pending file; employerBillingPrefetch pre-existing main failure, fails on untouched base clone and fixed by #6109)
  Live: pending deployment
  Left out / follow-ups: none
