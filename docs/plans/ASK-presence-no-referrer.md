# ASK-presence-no-referrer: the ask drawer and /ask at a company with no verified referrers say only "Only verified <Company> employees can see it" and never "goes to <Company> employees as they join"

| Field | Value |
|---|---|
| Task / tier | `ASK-presence-no-referrer` / Tier 2 |
| Lane / branch | `ask-presence-no-referrer` / `agent/queue/ask-presence-no-referrer` |
| Depends on | none (shares `client/src/pages/explore/AskDrawer.tsx` and `client/src/pages/Ask.tsx` with the todo `ASK-evidence-signed-out`, `PITCH-ui`, `ASK-drawer-refund-phone` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-064, D-439, D-153, D-430) |
| Checked | main `c51c326aa` (live API `4834fab27`, web `e2f7ca72c`, 20 Dec 2026), D-832 |

## Why

D-439 (owner): a company with no verified employee yet is never a dead end; it shows "Request now · goes
to <Company> employees as they join" and the explainer "Send your request now. It goes to verified
<Company> employees as they join SkipWait, and nothing is spent until one can see it." The company page
shows that line (and D-818 restores it on the empty-state page), but the ask drawer where the seeker
actually sends — and the `/ask` page — show only "Only verified <Company> employees can see it", which
implies verified employees are already there. At a company with no referrers (Google, Microsoft, Amazon,
TCS, Wipro and most top employers) the seeker never sees the honest "as they join" line in the composer.

Live reads, 20 Dec 2026 (API `4834fab27`, web `e2f7ca72c`):

| Read | Answer |
|---|---|
| `/explore/google` → `Ask for a referral` drawer (1280 and 390) | `Only verified Google employees can see it`; `Referrers see your job link and reasons...`; `Uses 1 from your balance when a verified employee can see it`; no `Request now · goes to Google employees as they join` and no explainer |
| `GET /api/company-seo/directory/google` | `state: "empty"`, `presence: "none"`, `total: 0` |
| `/explore/tcs` → drawer (1280) | `Only verified TCS employees can see it`; `GET /api/company-seo/directory/tcs` → `presence: "present"` |
| `GET /api/companies` | 749 companies, 0 carry `referrerPresence` (the list omits it, D-174 public-payload); `GET /api/companies/google` → `referrerPresence: "none"` |

Source on main `c51c326aa`:

- `client/src/pages/explore/AskDrawer.tsx:237` — `{company ? <GoalVerifiedMark>{`Only verified ${company.name}
  employees can see it`}</GoalVerifiedMark> : null}`; `company: PublicCompany | null` (`:76`) carries
  `referrerPresence` when it comes from the company page (SEO document or `/api/companies/:slug`).
- `client/src/pages/Ask.tsx:145` — the same mark; `company` comes from `useCompanyDirectory()`
  (`:71-72`), whose list omits `referrerPresence`; `useCompany(slug)` (`client/src/lib/companyDirectory.ts:64`)
  reads `/api/companies/:slug` with presence.
- `shared/referrerPresenceCopy.ts` — `referrerPresenceLabel("none", name)` and `noReferrerYetExplainer(name)`.
- `client/src/pages/explore/CompanyJobs.tsx:175-176` — the presence line and explainer pattern.

No open row or pull request covers this: `COMPANY-presence-empty-source` (D-818) is the company page's
presence line and share prompt; `ASK-evidence-signed-out` is the signed-out verified-employers loading
state; `PITCH-ui` is the pitch builder; `ASK-drawer-refund-phone` is the refund sentence; none shows the
D-439 presence line in the ask drawer or `/ask`.

## What to build (`owns`)

- **`client/src/pages/explore/AskDrawer.tsx`**: when `company?.referrerPresence === "none"`, render under
  the `Only verified <Company> employees can see it` mark the honest line
  `referrerPresenceLabel("none", company.name)` (`Request now · goes to <Company> employees as they join`)
  and the explainer `noReferrerYetExplainer(company.name)` (`data-testid="ask-waiting-explainer"`), in the
  same dot-and-text style as the company page; when `present` or `undefined`, keep today's mark only (no
  invented presence).
- **`client/src/pages/Ask.tsx`**: resolve the company detail with `useCompany(company?.slug ?? "")` (the
  existing hook; one read only when a company is resolved) and pass the detail's `referrerPresence` to the
  same presence line and explainer under the `Only verified <Company> employees can see it` mark; while the
  detail is loading or absent, keep today's mark only.
- **Red-first tests**: `client/src/pages/exploreDrawer.test.tsx` — a drawer with `referrerPresence: "none"`
  shows `Request now · goes to <Company> employees as they join` and the explainer; `present` shows the
  mark only; `undefined` shows the mark only; `client/src/pages/ask.test.tsx` — `/ask` with a company detail
  `referrerPresence: "none"` shows the line and explainer; `present`/loading shows the mark only; the
  existing `Only verified <Company> employees can see it` assertions stay passing.
- **Captures**: `design/goal-ui/captures/ask-presence-no-referrer/` — 1280 and 390 of the drawer on
  `/explore/google` (presence none, line and explainer) and `/explore/tcs` (presence present, mark only).
- **This packet**: Status line, evidence.

No server, API shape, schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **A seeker at Google, Microsoft, Amazon, TCS or Wipro** who opens the ask drawer or `/ask` reads that no
  verified employees have joined yet and the request goes to them as they join, instead of only "Only
  verified <Company> employees can see it".
- **Truth:** the presence verdict is the server's `referrerPresence` (SEO document or `/api/companies/:slug`);
  no referrer is invented; the explainer says nothing is spent until a verified employee can see it (D-439).
- **No regression:** the drawer's fields, cost line, send, the `/ask` page, the company page, the
  `Only verified <Company> employees can see it` mark and the `present`/`undefined` states stay as today.
- **Failure stays honest:** a failed detail read on `/ask` leaves the mark only, never an invented presence.
- **No new cost or risk:** one existing detail read on `/ask` when a company is resolved, one shared copy
  helper; no new provider, dependency, table or key.

## Acceptance

- Red-first `client/src/pages/exploreDrawer.test.tsx` and `client/src/pages/ask.test.tsx`; affected ask and
  drawer suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build`
  pass; required CI green on the exact head (D-082).
- After deploy, the `Ask for a referral` drawer on `/explore/google` at 1280 and 390 shows `Request now ·
  goes to Google employees as they join` and the explainer; `/explore/tcs` shows the mark only; `/ask` with a
  Google company shows the line; 1280/390 captures in `design/goal-ui/captures/ask-presence-no-referrer/`.
- No server, API shape, schema, migration, switch, environment key, dependency, price, money, login,
  identity, privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `4834fab27`, web `e2f7ca72c`): `/explore/google` and `/explore/tcs` ask drawer
  at 1280 and 390; `GET /api/company-seo/directory/google|tcs`; `GET /api/companies` and
  `GET /api/companies/google`.
- `client/src/pages/explore/AskDrawer.tsx:76,237`; `client/src/pages/Ask.tsx:71-72,145`;
  `client/src/lib/companyDirectory.ts:64`; `shared/referrerPresenceCopy.ts`;
  `client/src/pages/explore/CompanyJobs.tsx:175-176`.
- D-064, D-439, D-153, D-430, D-437, D-434, D-200, D-085.

## Status

- ASK-presence-no-referrer: done — 1004fe324 — new-provider-18/deepseekv4.1-flash-1214 · 4896 — 2026-12-20 — branch agent/queue/ask-presence-no-referrer. When `company.referrerPresence === "none"`, `client/src/pages/explore/AskDrawer.tsx` now renders under the `Only verified <Company> employees can see it` mark the dot-and-text line `referrerPresenceLabel("none", company.name)` (`Request now · goes to <Company> employees as they join`) and the explainer `noReferrerYetExplainer(company.name)` (`data-testid="ask-waiting-explainer"`); `client/src/pages/Ask.tsx` resolves the company detail with `useCompany(company?.slug ?? "", { enabled: Boolean(company) })` (the hook gained the optional `enabled` option so no read runs without a company) and shows the same line and explainer from the detail's `referrerPresence`; `present`, `undefined`, loading and failed reads keep today's mark only. Red-first tests: `client/src/pages/exploreDrawer.test.tsx` 3 new (27 pass), `client/src/pages/ask.test.tsx` 4 new (26 pass), related ask/company suites 60 pass; synthetic 1280/390 captures in `design/goal-ui/captures/ask-presence-no-referrer/` (4 scenarios passed: Google none shows the line and explainer, TCS present shows the mark only, no overflow, no unmocked calls, no page errors); `pnpm check`, design-token audit, migration lint, deploy triggers, queue canonical and `pnpm build` pass. Live readback after deploy pending.
