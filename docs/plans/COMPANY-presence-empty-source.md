# COMPANY-presence-empty-source: company pages with no listed jobs lose the referrer presence line and the share prompt after hydration

| Field | Value |
|---|---|
| Task / tier | `COMPANY-presence-empty-source` / Tier 2 |
| Lane / branch | `company-presence-empty-source` / `agent/queue/company-presence-empty-source` |
| Depends on | none (shares `client/src/pages/explore/CompanyJobs.tsx` and `client/src/pages/ExploreCompany.tsx` with the todo `REFER-company-verify-return` row; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-064, D-439, D-153, D-430) |
| Checked | main `af9a06dda` (live API `4834fab27`, web `e2f7ca72c`, 20 Dec 2026), D-818 |

## Why

D-064 (owner): referrer supply is built first at the companies seekers ask for most. The company page is
where a seeker learns whether verified referrers are there and where they share the page to recruit one
("Know someone at <Company>? Share this page so your request reaches them sooner."). On 20 Dec 2026 the
server-rendered SEO HTML carries the honest presence line, but after hydration the client replaces the jobs
section with `CompanySeoSourceState` whenever the company's careers-source state is not `ready` — which is
every company with no listed jobs, including most top employers — and that component renders no presence
line, no explainer and no share prompt.

Live reads, 20 Dec 2026 (API `4834fab27`, web `e2f7ca72c`):

| Company | `GET /api/company-seo/directory/<slug>` | Raw `/explore/<slug>` HTML | Hydrated `/explore/<slug>` (1280) |
|---|---|---|---|
| Google | `state: "empty"`, `presence: "none"`, `total: 0` | `Request now · goes to Google employees as they join` | no presence line, no "Know someone at Google?" share block |
| Microsoft | `state: "empty"`, `presence: "none"`, `total: 0` | `Request now · goes to Microsoft employees as they join` | no presence line, no share block |
| Amazon | `state: "empty"`, `presence: "none"`, `total: 0` | `Request now · goes to Amazon employees as they join` | no presence line, no share block |
| TCS | `state: "empty"`, `presence: "present"`, `total: 0` | `Referrers here` | no presence line, no share block |
| Wipro | `state: "empty"`, `presence: "none"`, `total: 0` | `Request now · goes to Wipro employees as they join` | no presence line, no share block |
| Go Neutrinos | `state: "empty"`, `presence: "present"`, `total: 0` | `Referrers here` | no presence line, no share block |
| OpenAI (control) | `state: "ready"`, `presence: "none"`, `total: 906` | `Request now · goes to OpenAI employees as they join` | presence line, explainer and "Know someone at OpenAI?" share block all show |

The same empty state covers Infosys, Accenture, Cognizant, Capgemini, ServiceNow, IQVIA, CitiusTech, Lenovo,
KPMG, BlackRock and BNP Paribas (all `state: "empty"` on 20 Dec 2026).

Source on main `af9a06dda`:

- `client/src/pages/ExploreCompany.tsx:243` — `seoDocument && seoDocument.state !== "ready" && retrySeo ?
  <CompanySeoSourceState ... /> : ... <CompanyJobs ... />`: the empty and unavailable states take the
  source-state branch instead of `CompanyJobs`.
- `client/src/pages/explore/CompanySeoDirectory.tsx:68-80` — `CompanySeoSourceState` renders the heading,
  the state line, Retry and the website link only; no presence line, no explainer, no share block.
- `client/src/pages/explore/CompanyJobs.tsx:175-176,201-205` — the presence line (`Verified referrers have
  joined` / `referrerPresenceLabel("none", company.name)`), the no-referrer explainer
  (`noReferrerYetExplainer`) and the share block (`Know someone at <Company>? Share this page so your
  request reaches them sooner.` + `GoalShareButton`) live only in the ready path.
- `client/src/pages/explore/CompanySeoLoading.tsx:64` — the SEO shell renders the presence label from the
  document presence, so the raw HTML has it and hydration removes it.

No open row or pull request covers this: `REFER-company-verify-return` is the referrer sign-in return;
`SEARCH-top-employer-first` (D-797) is the typeahead order; `SUPPLY-kit-truth` (D-814) is the outreach kit;
`ADMIN-supply-counts` (D-805) is the admin baseline; none restores the presence line or share prompt on the
empty-state company page.

## What to build (`owns`)

- **`client/src/pages/explore/CompanyPresence.tsx`** (new): one shared component for the presence line, the
  no-referrer explainer and the share block, used by both `CompanyJobs` and `CompanySeoSourceState`:
  - presence line: `referrerPresenceLabel("none", name)` (`Request now · goes to <Company> employees as
    they join`) or `Verified referrers have joined` for `present`, with the same dot-and-text style as today;
  - no-referrer explainer (`data-testid="company-jobs-waiting-explainer"`): `noReferrerYetExplainer(name)`;
  - share block: `Know someone at <Company>? Share this page so your request reaches them sooner.` with the
    existing `GoalShareButton` (title `<Company> on SkipWait`, text `Work at <Company>? Verify your work
    email on SkipWait to see referral requests for your company. You decide each one.`, URL `/explore/<slug>`).
- **`client/src/pages/explore/CompanyJobs.tsx`**: replace the inline presence/explainer/share markup with
  `CompanyPresence` (same copy, same test ids, same order: presence line and explainer under the heading,
  share block after the list).
- **`client/src/pages/explore/CompanySeoDirectory.tsx`**: `CompanySeoSourceState` renders `CompanyPresence`
  from `document.presence` and `document.name` with the company URL from `document.canonicalPath`
  (`/explore/<slug>`): the presence line and explainer under the heading, the share block after the state
  line and links. `document.presence === "unknown"` renders no presence line (as `CompanySeoLoading` does).
- **Red-first tests**: `client/src/pages/companySeo.test.tsx` — an empty-state company with `presence:
  "none"` shows `Request now · goes to Example Works employees as they join`, the explainer and the
  `Know someone at Example Works?` share block; `presence: "present"` shows `Verified referrers have
  joined` and no explainer; the unavailable state keeps the presence line and share block; a ready company
  keeps today's presence line, explainer and share block; `client/src/pages/explore/companyJobs.test.tsx`
  keeps passing unchanged.
- **`client/src/components/goal/goalBoundary.test.ts`**: add `pages/explore/CompanyPresence.tsx` to
  `MOVED_SURFACES` (the new goal-native component imports `GoalShareButton`).
- **Captures**: `design/goal-ui/captures/company-presence-empty-source/` — 1280 and 390 of the empty-state
  company page with the presence line, explainer and share block.
- **This packet**: Status line, evidence.

No server, API shape, schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **A seeker on Google, Microsoft, Amazon, TCS or Wipro's company page** sees the honest presence line
  ("Request now · goes to <Company> employees as they join" or "Verified referrers have joined") and the
  share prompt, the same as on a company with listed jobs, instead of losing both after hydration.
- **Truth:** the presence verdict is the server's `document.presence`; no referrer is invented; the
  explainer says nothing is spent until a verified employee can see the request (D-439).
- **No regression:** the ready-state company page, the jobs list, filters, the ask drawer, the retry and
  website links, the unavailable state and the SEO metadata stay as today.
- **Failure stays honest:** the unavailable state still says the careers sources could not be checked and
  keeps Retry; the presence line is independent of the careers-source read.
- **No new cost or risk:** one shared client component and its tests; no new read, provider, dependency,
  table or key.

## Acceptance

- Red-first `client/src/pages/companySeo.test.tsx`; affected company-page suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the
  exact head (D-082).
- After deploy, `/explore/google` (1280 and 390) shows `Request now · goes to Google employees as they
  join`, the explainer and the `Know someone at Google?` share block after hydration; `/explore/tcs` shows
  `Verified referrers have joined`; `/explore/openai` is unchanged; 1280/390 captures in
  `design/goal-ui/captures/company-presence-empty-source/`.
- No server, API shape, schema, migration, switch, environment key, dependency, price, money, login,
  identity, privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `4834fab27`, web `e2f7ca72c`): `GET /api/company-seo/directory/<slug>` for
  google, microsoft, amazon, tcs, wipro, go-neutrinos, openai; raw and hydrated `/explore/<slug>` at 1280.
- `client/src/pages/ExploreCompany.tsx:243`; `client/src/pages/explore/CompanySeoDirectory.tsx:68-80`;
  `client/src/pages/explore/CompanyJobs.tsx:175-176,201-205`;
  `client/src/pages/explore/CompanySeoLoading.tsx:64`; `shared/referrerPresenceCopy.ts`.
- D-064, D-439, D-153, D-430, D-437, D-434, D-200, D-085.

## Status

- COMPANY-presence-empty-source: in progress — new-provider-18/deepseekv4.1-flash-1214 · 32dc — 2026-12-20 — branch agent/queue/company-presence-empty-source
- Evidence: `client/src/pages/explore/CompanyPresence.tsx` shared by `CompanyJobs` and `CompanySeoSourceState`; red-first `client/src/pages/companySeo.test.tsx` 13/13 (empty none/present, unavailable, ready), `client/src/pages/explore/companyJobs.test.tsx` 37/37, related share/invite 39/39; `pnpm check`, design-token audit and `pnpm build` pass; 1280/390 captures in `design/goal-ui/captures/company-presence-empty-source/` (`PROOF.md`, `manifest.json`). Live readback after deploy pending.
- COMPANY-presence-empty-source: done — 4426bf0e8 — ZCode DeepSeek V4.1 Flash · d64d — 2026-12-28 — verified live on web/API `ec9e09781a`: `/explore/google`, `/explore/microsoft`, `/explore/amazon` and `/explore/wipro` at 1280 and 390 show the presence line, the no-referrer explainer and the `Know someone at <Company>?` share block after hydration; `/explore/tcs` shows `Verified referrers have joined`; `/explore/openai` is unchanged (presence line, explainer, share block); `companySeo.test.tsx` + `companyJobs.test.tsx` 61/61 on the live release tree; 1280/390 captures present in `design/goal-ui/captures/company-presence-empty-source/`.
