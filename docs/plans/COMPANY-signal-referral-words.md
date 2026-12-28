# COMPANY-signal-referral-words: the company responsiveness block still says "askers" and "asks answered this month"

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1520.md) · `agent/queue/company-signal-referral-words` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker searches a company and opens its page (`/explore/<company>`). The "Company responsiveness" block under the jobs asks "What askers can expect here – from real activity, updated monthly." and, when there is enough activity, labels one figure "asks answered this month". "Asker" is not a word a seeker uses; "ask" is SkipWait's internal unit, and D-180 (owner, Oct 24 2026) fixed referral wording as the only user-facing term. The same block renders on `/company/claim`. The fix is two strings in two synced files, with tests.

## Evidence (28 Dec 2026; main `4ed110eb1`; live https://skipwait.me, headless Chrome 390x844 and 1280x900, signed out)

- **The two strings.** `shared/companySignalCopy.ts:4` — `intro: "What askers can expect here – from real activity, updated monthly."`; `:6` — `answeredThisMonth: "asks answered this month"`. Both were written into `design/goal-ui/content.json` (`:1096`, `:1098`) on 21 Oct (`D-104`), before D-180 fixed public terminology.
- **D-180 (owner, Oct 24 2026, frozen terminology rule).** "Combine the concept of ask and referral ... having ask referral confuses users just use referral term only." D-180 records: "User-facing surfaces, seeker and referrer, use referral vocabulary; the ask/referral split ... is internal routing only." Recommended public forms are "referral request" and "Request a referral". D-153's writing rule has names state the actual thing plainly.
- **Where it renders.** `client/src/pages/ExploreCompany.tsx:308-325` (`Responsiveness`, mounted at `:235`) renders `<h2 className={EYEBROW}>{COMPANY_SIGNAL_COPY.intro}</h2>` at `:313` and uses `COMPANY_SIGNAL_COPY.answeredThisMonth` as the `<dt>` of the shown state at `:333`. `client/src/components/explore/CompanyResponseSignal.tsx:12-26` (`CompanyResponseSignalView`) renders the same `intro` (`:15`) and `answeredThisMonth` (`:19`), and `client/src/pages/CompanyClaim.tsx:113` mounts that view on `/company/claim`.
- **Live readback, 28 Dec 2026, signed out at 390x844.** On `/explore/stripe`, `/explore/google`, `/explore/wipro`, `/explore/salesforce` and `/explore/microsoft`, the section `[data-testid="company-response-signal"]` is present and visible with the heading text "What askers can expect here – from real activity, updated monthly." (CSS uppercases it) and "Not enough data yet …". `GET /api/companies/<slug>/response-signal` answered `200 {"signal":{"state":"insufficient"}}`, so the block is on and the heading is painted on every company page whether or not figures are shown. The shown-state label cannot be seen live today because no sampled company has reached `state: "shown"`; it is pinned by `client/src/components/explore/companyResponseSignal.test.tsx:36-48` and `ExploreCompany.tsx:333`.
- **The sync pin.** `shared/companySignalCopy.test.ts:8-12` asserts `content.companySignal` equals `COMPANY_SIGNAL_COPY` verbatim, so both files must change together.
- **Not covered** (28 Dec 2026, main `4ed110eb1`; `docs/plans/rows/` 1,695 files and open pull requests checked): no row, packet, decision or open PR names the company responsiveness signal copy. `D-180-referral-words` (row `0409`, done) swept `shared/moneyCopy.ts`, `server/planGates.ts`, goal nav, `/onboarding` and `/requests` only; `D-104` is the signal's own metric decision (Oct 21) and `D-176` its availability rule; `COMPANY-seo-initials` (D-1352) and `COMPANY-presence-empty-source` are other company-page defects; no open PR touches `shared/companySignalCopy.ts`, `shared/companySignalCopy.test.ts` or `design/goal-ui/content.json`.

## What to build (`owns`)

- **`shared/companySignalCopy.ts`** — change `intro` to `"What to expect when you request a referral here – from real activity, updated monthly."` and `answeredThisMonth` to `"referral requests answered this month"` (D-180's public forms; exact wording stays changeable inside those forms). Every other field unchanged.
- **`design/goal-ui/content.json`** — update `companySignal.intro` (`:1096`) and `companySignal.answeredThisMonth` (`:1098`) to the exact same strings, keeping the rest of `companySignal` and every other entry unchanged (the verbatim sync pin).
- **`client/src/components/explore/companyResponseSignal.test.tsx`** — red-first assertions: the rendered heading matches the referral wording and not `/askers/i`; the shown state shows "referral requests answered this month" (and not `/asks answered/i`); keep the existing flag-off, 404, error, malformed, singular-day, insufficient and `referrers inside` cases green. `shared/companySignalCopy.test.ts` keeps its verbatim equality pin unchanged and passes once both files match.
- **`docs/plans/COMPANY-signal-referral-words.md`** and its row file **`docs/plans/rows/1689-COMPANY-signal-referral-words.json`** — row state only.

**Not in scope:** `shared/companyResponseSignal.ts`, `server/companyResponseSignal.ts`, the `/api/companies/:slug/response-signal` or reply-signal API shape, any number, `MIN_SIGNAL_N`, any switch or environment key, the `usualFirstReply` / `referrersInside` / `disclaimer` / `insufficient` / `source` strings, the `D-176` coverage question, or any route, schema, migration, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker, any device:** the heading reads in referral words on `/explore/:slug` and `/company/claim` at 390, 320 and 1280; no layout or section change.
- **Keyboard and screen reader:** the heading and `<dt>`/`<dd>` structure is unchanged; only the text changes.
- **Truth (D-153, D-180):** every word uses the public "referral request" noun; no internal "ask"/"asker" wording remains in this block; the disclaimer, minimum and hidden-figure rule are unchanged.
- **Empty, error, offline:** unchanged (`insufficient`, flag-off, 404, network-error and malformed-payload states keep today's behaviour).

## Acceptance

- Red-first `client/src/components/explore/companyResponseSignal.test.tsx` assertions fail before the change and pass after; `shared/companySignalCopy.test.ts` passes (verbatim content.json equality holds).
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run shared/companySignalCopy.test.ts client/src/components/explore/companyResponseSignal.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release: `/explore/stripe` (and any other company page) renders `[data-testid="company-response-signal"]` with the referral-worded heading; `grep -c "askers"` on that section is 0; the shown-state test renders "referral requests answered this month".
- No API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Main `4ed110eb1`: `shared/companySignalCopy.ts:3-8`; `design/goal-ui/content.json:1096-1098`; `client/src/pages/ExploreCompany.tsx:235,308-325,329-342`; `client/src/components/explore/CompanyResponseSignal.tsx:12-26`; `client/src/pages/CompanyClaim.tsx:113`; `shared/companySignalCopy.test.ts:8-12`; `client/src/components/explore/companyResponseSignal.test.tsx:36-48`.
- Live probe 28 Dec 2026: `https://skipwait.me/explore/{stripe,google,wipro,salesforce,microsoft}` at 390x844 and 1280x900 (section visible, heading text); `GET /api/companies/<slug>/response-signal` → `200 {"signal":{"state":"insufficient"}}`.
- Decisions: D-180, D-173, D-153, D-104, D-437, D-434, D-200, D-085, D-515. Row: `0409-D-180-referral-words` (done).

## Status

- COMPANY-signal-referral-words: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 7c3d — 2026-12-28 — branch agent/queue/company-signal-referral-words
- COMPANY-signal-referral-words: done — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 7c3d — 2026-12-28 — PR #6352; `COMPANY_SIGNAL_COPY.intro` is "What to expect when you request a referral here – from real activity, updated monthly." and `answeredThisMonth` is "referral requests answered this month" in `shared/companySignalCopy.ts` and `design/goal-ui/content.json` (verbatim sync pin holds); red-first test 4bc20fba2 failed (old heading, 7 pass), fix e12901165; focused companySignalCopy + companyResponseSignal 10/10, `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; live readback pending release.
