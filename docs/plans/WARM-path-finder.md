# Packet WARM-path-finder: client-local / zero-retention LinkedIn connections matcher for BYOR invites (D-426, D-475)

> Read `docs/BRIEF.md`, `docs/PSYCHOLOGY.md` and `docs/DECISIONS.md` (D-019, D-087, D-090, D-414, D-426, D-475) first. Builds dark behind `WARM_PATH_FINDER_ENABLED = false` until `WARM-path-finder` releases it.

## 1. Human moment & 10/10 precheck (D-437, D-442, D-454)

- **Human:**
  1. **Who and when:** a job seeker who wants a referral at a target company (especially one with no verified referrer on SkipWait yet) and has hundreds of 1st-degree LinkedIn connections exported as `Connections.csv`, wondering *"Who do I already know at Stripe or Wipro?"*
  2. **Want, fear, expect:** wants an instant list of their own contacts at target companies paired with a ready-to-copy one-time SkipWait BYOR invite link (D-090); **fears** uploading their private address book to a startup's database or having SkipWait spam their contacts behind their back (LinkedIn's infamous dark pattern, explicitly banned in `docs/GROWTH_playbook.md` §F and D-087); expects 100% control, zero contact storage, and zero automated messages.
  3. **Principle:** effort reduction (Fogg B = MAP) + autonomy (Ryan & Deci 2000) + trust by architecture — parsing and matching happen **entirely in browser memory** against the public company directory. Clearing/leaving releases the UI's contact references for garbage collection; JavaScript cannot guarantee secure byte erasure. No company-normalization request is needed.
  4. **Would they thank us?** Emphatically yes: seeing *"Parsed in your browser · 0 names or emails leave your device · SkipWait never messages anyone"* turns address-book anxiety into deep product trust.
- **10/10 precheck:**
  - **Privacy by construction (stronger than server delete):** CSV parsing runs 100% client-side in browser memory (`shared/warmPathFinder.ts`). Contact names, email addresses, URLs and positions **never** leave the browser in any HTTP request, query string, analytics event, or Sentry breadcrumb, and are never written to `localStorage`, `sessionStorage` or `IndexedDB`.
  - Handles LinkedIn's real `Connections.csv` quirks: 3-line `"Notes:"` preamble before the header row, UTF-8 BOM, quoted commas/newlines, localized column headers where present, missing `Company` cells, and files up to 25,000 rows (< 5 MB) in under 150 ms.
  - Excludes the seeker's own current verified employer (`ownEmployer` domains) when signed in, groups matches by target company (putting the seeker's active waiting-request companies first!), and lets the seeker generate/copy a standard D-090 BYOR invite link or company `/referrer?company=<domain>` invite link to send **themselves** via LinkedIn DM, WhatsApp or email.

## 2. Three file-owned rows

1. **`WARM-contracts` (Tier 1, `todo`, dependsOn: `[]`)**
   - Owns: `shared/warmPathFinder.ts`, `shared/warmPathFinder.test.ts`, `docs/plans/WARM-path-finder.md`, `docs/plans/assignments.json`.
   - Delivers `WARM_PATH_FINDER_ENABLED = false`, strict RFC-4180 LinkedIn `Connections.csv` parser (handling preamble notes, BOM, quoted fields, 5 MB / 25,000-row bounds), company-name normalizer & deterministic matcher against `PublicCompany[]` (`shared/companies.ts`) + seeker waiting-request companies, and red-first privacy/bounds tests proving no PII serializer exists.
2. **`WARM-ui` (Tier 1, `todo`, dependsOn: `["WARM-contracts"]`)**
   - Owns: `client/src/pages/goal/warm-paths/GoalWarmPaths.tsx`, `client/src/pages/goal/warm-paths/warmPaths.test.tsx`, `client/src/App.tsx`, `functions/_middleware.ts`, `scripts/seoRouteCoverage.test.ts`, `client/src/pages/goal/seeker-small/GoalShareHub.tsx`, `docs/plans/GOAL_UI_COVERAGE.md`, `docs/plans/GOAL_UI_MIGRATION.md`, `docs/plans/WARM-path-finder.md`, `docs/plans/assignments.json`.
   - Delivers `/warm-paths` (linked from `/share` and waiting-request sent states when enabled): explicit consent checkbox before file selection, step-by-step LinkedIn export instructions, instant in-memory match grouped by company, one-tap BYOR / coverage link copy per company, and a prominent `Clear from memory` button (plus automatic clear on unmount). Zero network requests carrying contact names/emails pinned by test!
3. **`WARM-path-finder` (retained parent -> Tier 1 release row, `todo`, dependsOn: `["WARM-contracts", "WARM-ui"]`)**
   - Owns: `shared/warmPathFinder.ts`, `shared/warmPathFinder.test.ts`, `design/goal-ui/captures/warm-path-finder/**`, `AGENTS.md`, `docs/PRD.md`, `docs/plans/ROADMAP-versions.md`, `docs/plans/WARM-path-finder.md`, `docs/plans/assignments.json`.
   - Flips `WARM_PATH_FINDER_ENABLED = true` after real Chromium network-inspection proof (0 contact bytes transmitted), 1280/390/320 captures, axe WCAG 2.2 AA clean scan, and 24 h Sentry watch. Rollback: `WARM_PATH_FINDER_ENABLED = false`.

## D-477 UI Addendum (`WARM-ui`)

- Adopt the approved `Network.tsx` Warm Path Finder UX in `GoalWarmPaths.tsx` using `--g-*` tokens: `"WARM PATH FINDER · 100% BROWSER MEMORY (D-475)"` eyebrow, `"0 bytes uploaded"` status badge, explicit checkbox consent gate (`consented`) required before the CSV file picker activates, `Clear from memory` action, and per-company matched connection cards with one-tap personal invite-message copy (`referrerSignInHref()` / company domain).
- Wire `GoalWarmPaths` CSV parsing cleanly to `parseLinkedInConnectionsInBrowser` (whether exported directly from `shared/warmPathFinder.ts` by `WARM-contracts` or wrapped for the component in `WARM-ui`) — **never** include a `"Try with sample Connections.csv"` fixture button (`D-086` / `D-087` forbid fake/sample data in product UI).

## Contract handoff (`WARM-contracts`)

- `parseLinkedInConnectionsInBrowser(text: string): WarmConnectionsParseResult` returns `{ ok: true, connections, totalRows, missingCompanyRows }` or `{ ok: false, code, message }`. Failure is all-or-nothing: no partial contacts, raw CSV, field value or parser exception appears in it. The UI keeps this value in local component state only, never React Query, analytics, error context, storage or an API body.
- The pure scanner accepts UTF-8 BOM, CRLF/LF/CR, a bounded `Notes:` preamble, reordered columns, quoted commas/newlines and doubled quotes. First name, last name and company headers are required; URL, email, position and connected-on are optional. Explicit header aliases cover English, French, German, Spanish, Portuguese, Italian, Dutch and Hindi. Unknown/duplicate columns, malformed quoting/widths, invalid details or unsafe non-HTTPS/non-LinkedIn profile URLs refuse with fixed messages. Blank-company records are counted but omitted; an empty export succeeds with an empty list.
- Bounds: at most 5,000,000 UTF-8 bytes, 25,000 nonblank data records (including missing-company records), seven columns and 4,096 raw characters per field; the contact schema applies narrower field limits. No browser API, network/storage dependency, PII serializer or module-level contact cache is provided. The under-150-ms target is measured on a 25,000-record fixture, not a timing-sensitive unit assertion.
- `normalizeWarmCompanyName(name)` performs Unicode/Latin-accent, punctuation, whitespace and trailing legal-suffix normalization. `matchWarmConnections(connections, companies: readonly PublicCompany[], options?: WarmMatchOptions): readonly WarmCompanyMatch[]` uses exact normalized directory names/slugs and existing `COMPANY_NAME_ALIASES`, never fuzzy, substring or domain inference. Ambiguous names are withheld across the full directory **before** own-employer exclusions.
- Options are `waitingCompanySlugs` and `ownEmployerDomains`; groups carry `{ company, connections, isWaiting }`. Waiting targets follow their supplied order, then companies sort by name/slug; contact order is preserved. All directory domains and subdomains use the existing shared own-employer predicate. The signed-in UI must resolve **all** verified work domains of the canonical person before matching; loading/failure must not be represented as an empty domain list. Visitors may supply none. Company names in the export are self-reported, not proof anyone currently works there.
- `WARM-ui` owns consent before file reads, accessible loading/empty/error/offline states, clearing references on replacement/unmount, field-free telemetry, and user-initiated invite-link copy through existing flows. `WARM-path-finder` retains composed Chromium network inspection, viewport/accessibility proof and activation. `WARM_PATH_FINDER_ENABLED` stays false; this child adds no route or user surface, migration, provider, invitation, account lookup or money change (loop L2).

## Current verification boundary

The local candidate passes the 98 focused parser/brief/register tests and a strict ES5-targeted compile of the new contract and test. Chromium parses/matches 25,000 fictional contacts with zero requests or instrumented storage/transport calls and the switch off. The measured final cold parse is **860.9 ms**, not the **150 ms** target; host load was 221.94 on 12 CPUs during profiling, so this is not isolated performance proof. The row remains unfinished pending that target and protected CI. The existing config-contract scan timed out, and scope/queue scripts reported `spawnSync git ENOBUFS`; neither is a passing validation claim. No UI or activation acceptance is inferred.

## Status

- Packet written and split into `WARM-contracts`, `WARM-ui` and retained release row `WARM-path-finder` (D-475) — Claude Code — 2026-12-05. Switch `WARM_PATH_FINDER_ENABLED` starts `false`.
- `WARM-ui`: synced to `D-477` (approved `Network.tsx` browser-memory CSV card & zero-sample-button rule) — Antigravity — 2026-12-05.
- `WARM-contracts`: GPT-6.1 Sol · 60ee — 2026-12-06 — takeover `66d8dd33b` preserves predecessor claims/merges; parser/matcher, focused proof and consumer contract added on the existing branch. Protected CI and the 150-ms target remain unverified; UI/browser release acceptance and activation remain unverified.
