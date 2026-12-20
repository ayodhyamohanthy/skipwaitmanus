# COMPANY-presence-freshness: public “Referrers here” / “Verified referrers have joined” counts stale or bounced work emails as present while routing and coverage exclude them

| Field | Value |
|---|---|
| Task / tier | `COMPANY-presence-freshness` / Tier 2 |
| Lane / branch | `company-presence-freshness` / `agent/queue/company-presence-freshness` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `87ba4ed5e`, D-840 |

## Why

Public company pages, search presence and opening-only pages label a company “Referrers here” / “Verified
referrers have joined” from `isJoinedReferrer` (`server/companyDirectory.ts:37-40`). That predicate checks
`accountType`, `workEmailDomain`, `workEmailVerifiedAt` and suspension, but not the D-494 work-email freshness
rule. The loader already reads `workEmailBouncedAt` (`server/companyDirectorySource.ts:36-45`), and production
enforces the 30-day/bounce stop (`wrangler.jsonc:101` `"REVERIFY_ENFORCE": "true"`, forwarded by
`src/worker.ts:29`): `isOpenReferrer` (`server/referrerAvailability.ts:79-84`) excludes a stale or bounced work
email from delivery, and the D-018 baseline coverage excludes it (`server/flowBaseline.ts:79`, D-794). The public
presence fact disagrees with both:

- `server/companyDirectory.ts:37-40` `isJoinedReferrer` calls `isVerifiedEmployeeOfCompany` and suspension
  checks only; `computePresentCompanyIds` (`:42-50`) and `presenceForDomain` (`:163-168`) call it.
- `server/companySeoDirectory.ts:62-72` `createCompanySeoPresence` calls `isJoinedReferrer` for the public SEO
  company page and `/api/company-seo/directory/:slug`.

A referrer whose work email was verified over 30 days ago, or whose work email bounced, therefore still yields
`referrerPresence: "present"` and the public line “Referrers here” / “Verified referrers have joined”, while a
request there cannot be delivered to them and the admin coverage count treats the company as uncovered. That is
a public truth defect (D-153) at the supply moment, and it can make a seeker believe active referrers exist when
none can act.

Fixture on main `87ba4ed5e` (`REVERIFY_ENFORCE=true`, `computePresentCompanyIds` / `createCompanySeoPresence` /
`isOpenReferrer`, now 2026-12-20; one referrer at `acme.example` verified 40 days ago with no bounce; a second
verified 2 days ago with `workEmailBouncedAt` yesterday):

```
FIXTURE enforce: true
FIXTURE stale present ids: 1
FIXTURE stale open supply: false
FIXTURE bounced present ids: 1
FIXTURE bounced open supply: false
FIXTURE seo stale presence: present
FIXTURE seo bounced presence: present
```

### Duplicate check

No open row or pull request applies D-494 freshness to public referrer presence: `ADMIN-baseline-active-reverify`
(D-794) did the admin active count; `ADMIN-supply-domain-family` (D-828) groups the admin tables by domain family;
`COMPANY-presence-empty-source` (D-818) restores the presence line on empty company pages; `REFER-worldwide-verify-return`
is the verify return path; `REFER-coverage-invite-claim` (D-837) is the colleague invite banner. Board and open
pull requests checked 20 Dec 2026.

## What to build (`owns`)

- **`server/companyDirectory.ts`**: make `isJoinedReferrer(candidate, companyDomain, nowMs = Date.now())` also
  require `isReferrerReverifyCurrent(candidate.workEmailVerifiedAt, nowMs, candidate.workEmailBouncedAt)` (from
  `shared/reverify.ts`, D-494/D-724); keep the existing verified-domain and suspension checks and keep paused or
  at-capacity fresh referrers present (D-360 (5)/D-363). Thread one `nowMs` through `computePresentCompanyIds`
  and `presenceForDomain`/`get` so a lookup uses a consistent clock.
- **`server/companySeoDirectory.ts`**: pass the same current clock into `isJoinedReferrer` in
  `createCompanySeoPresence` (optional `now = () => Date.now()` injection is fine for tests); keep `unknown` on
  read failure, never `none`.
- **Tests (red first):**
  - `server/companyDirectory.test.ts` (stale 40-day verification and bounced work email → `referrerPresence:
    "none"`; fresh paused/full/at-capacity > 0 still `present`; existing fresh cases updated to an in-window
    verification date or explicit `nowMs`; one candidate query per lookup unchanged);
  - `server/companySeoService.test.ts` (stale and bounced → `"none"`; fresh paused/full → `"present"`;
    suspended → `"none"`; read failure → `"unknown"`).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, API shape, switch, environment key, dependency, provider call, price, money, login,
identity, privacy, legal-text or ranking-order change. Public responses keep the same `presence` enum and copy.

## 10/10 precheck (D-437)

- **Any seeker:** a company page or search result says “Referrers here” only when at least one non-suspended
  employee there has a current verified work email; a company whose only referrers are stale/bounced says
  “Request now · goes to <Company> employees as they join”, which is true because those fresh employees can
  still join and receive waiting requests.
- **Truth:** public presence uses the same D-494 freshness rule as routing and the admin coverage baseline; no
  claim outruns the supply that can act.
- **First page and other inputs unchanged:** paused/full fresh referrers still count as present; suspended,
  unverified, other-company and unlisted-domain cases stay `none`; SEO failure stays `unknown`; copy and API
  shapes are unchanged.
- **No new cost or risk:** one extra date/bounce check on rows already loaded; no provider, dependency, schema,
  switch or environment key.

## Acceptance

- Red-first `server/companyDirectory.test.ts` and `server/companySeoService.test.ts`; affected directory, SEO and
  baseline suites stay green; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; required CI green on the exact head (D-082).
- No schema, migration, API shape, switch, environment key, dependency, price, money, login, identity, privacy,
  legal-text or ranking-order change.

## Sources

- Fixture run 20 Dec 2026 on main `87ba4ed5e` with `REVERIFY_ENFORCE=true`: stale/bounced `present ids` 1,
  `isOpenReferrer` false; SEO presence `present` for both.
- Code on main `87ba4ed5e`: `server/companyDirectory.ts:37-50,115-136,163-168`;
  `server/companySeoDirectory.ts:62-72`; `server/companyDirectorySource.ts:36-45`;
  `server/referrerAvailability.ts:70-84`; `shared/reverify.ts:35-53`; `wrangler.jsonc:101`;
  `src/worker.ts:29`; `server/flowBaseline.ts:79`; `docs/SUPPLY_SPRINT.md` presence labels.
- Decisions: D-064, D-494, D-724, D-794, D-360 (5)/D-363, D-174, D-153, D-437, D-434, D-515, D-085.

## Status

- 20 Dec 2026: registered by CEO review D-840 (D-515 stand-in, D-064 supply focus); docs-only carrier.
- COMPANY-presence-freshness: done — 3c66aa512 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · b00e — 2026-12-20 — branch agent/queue/company-presence-freshness. `isJoinedReferrer` now also requires `isReferrerReverifyCurrent(workEmailVerifiedAt, nowMs, workEmailBouncedAt)` under `REVERIFY_ENFORCE=true`; one clock threads through `computePresentCompanyIds`, `loadWithPresence`/`get`, `presenceForDomain` and `createCompanySeoPresence` (optional `now` injection), keeping fresh paused/full referrers present, suspended/unverified/other-domain `none`, and SEO failure `unknown`. Red-first `server/companyDirectory.test.ts` and `server/companySeoService.test.ts` failed 4 (`present` instead of `none` for stale/bounced) before the change and pass 76/76 after; affected directory, SEO, search, coverage, radar and similar-company suites passed 920/921 (the one timeout, `companySeoRefresh` hourly registration, passed 8/8 on rerun); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full Vitest run 26,771 passed with only environment failures outside this diff (`scripts/*` macOS `/var` symlink paths) and load flakes that passed in isolation. Live readback after deploy pending.
