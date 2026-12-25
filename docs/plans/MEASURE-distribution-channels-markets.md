# MEASURE-distribution-channels-markets: distribution, channels and markets have no number

**Built on branch · 25 Dec 2026 · `todo` · Tier 2.** [D-1252](../decisions/D-1252.md) · `agent/queue/measure-distribution-channels-markets` · no dependencies. Implementation: `scripts/measureDistribution.mjs`, `scripts/measureDistribution.test.ts`, `docs/qa/measurement-distribution-channels-markets.md`.

**Human:** The owner's measurement rule names distribution, channels and markets as domains to measure, and says a domain with no measurement is recorded as unmeasured, never described as fine. Today none of the three has a number: no one can say where we actually appear, what each channel produced, or which markets we cover, so "global" is a claim without named markets and no channel can be credited or cut on evidence.

## Evidence (25 Dec 2026)

- The owner's measurement rule (23 Dec 2026, `AGENTS.md`): distribution (live listings, brand profiles, indexed pages per search engine, share of AI answers naming us; a submission never published is a zero), channels (per channel, free channels counted as zero cost, reach/engagement/signups/referrer verifications attributed to the channel that produced them; no attribution is recorded as unattributed), markets (per named geography, never "global": indexed pages, signups, verified referrers, jobs covered).
- Issue #4845 (23 Dec 2026): the 23 Dec measurement baseline read 53 accounts since 30 Aug and no way to attribute a single one to the surface that produced it. `GROWTH-signup-attribution` (D-1245) covers the account-level signup attribution and is in progress.
- `docs/DESIGN-BENCHMARK-AUDIT.md` covers Lighthouse, Core Web Vitals, accessibility, installability, discovery, server/security, awards, peer comparison, field data and the category benchmark; it has no distribution, channel or market numbers.
- `docs/GROWTH_STRATEGY.md` names the channels and the weekly review's one line per channel, but carries no measured reach, signup or referrer number per channel.
- `docs/skipwait-launch-submission-drafts-2026-08-21.md` holds submission drafts; a draft is not a live listing.
- No row, packet or open pull request covers it (board and 83 open pull requests checked 25 Dec 2026); the related rows are `GROWTH-signup-attribution` (signup attribution only) and `REACH-dashboard` (owner; weekly reach and most-searched companies for outreach).

## What to build (`owns`)

- `scripts/measureDistribution.mjs` (new): read-only public measurements — the sitemap and indexed-page counts per search engine, the live directory/brand-profile listings, the public jobs coverage by market (the public jobs APIs and sitemap), and the signup/referrer attribution split from the admin read when available (else recorded as unmeasured with the missing input named). Every number carries its source, date and sample; a zero is stated as zero.
- `scripts/measureDistribution.test.ts` (new, red first): the config, the metric shape, the stated-zero rule, the unmeasured rule and the redaction.
- `docs/qa/measurement-distribution-channels-markets.md` (new): the dated baseline — distribution, channels and markets, each with the metric, our value, the comparable's value, the source, the date and the sample; every domain that cannot be measured recorded as **unmeasured** with the missing input named; the named comparables (top three in the category by traffic and top three by product quality) with the figure's source.
- This packet, `docs/plans/tasks/1468-MEASURE-distribution-channels-markets.json` and `docs/plans/assignments.json` (the row, `node scripts/taskRows.mjs --write` canonical form).

Not in scope: any post, signup, spend or message in the owner's name (D-087/D-089); any runtime, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change; any public comparison page (the standing decision that we publish no competitor comparison pages holds).

## 10/10 precheck (D-437)

- **Truth (D-153):** every number carries its source, date and sample; a zero is stated as zero; a domain with no measurement is recorded as unmeasured with the missing input named.
- **No invented thresholds:** where no standards body publishes a bar, the file says so and marks the number as ours.
- **Read-only:** public reads only; no account, admin session, spend or post.

## Acceptance

- Red-first `scripts/measureDistribution.test.ts` fails before the script and passes after; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- `docs/qa/measurement-distribution-channels-markets.md` records the dated baseline for distribution, channels and markets with the six fields per claim, a stated zero where the number is zero, and every unmeasured domain named with its missing input.
- No runtime, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- `AGENTS.md` "Measure every function, not just the product" and "Additional domains for the measurement rule (owner, 23 Dec 2026)"; issue #4845; D-1245, D-1250, D-1249, D-437, D-153, D-434, D-200, D-085.
- `docs/DESIGN-BENCHMARK-AUDIT.md`, `docs/DESIGN-BENCHMARKS.md`, `docs/GROWTH_STRATEGY.md`, `docs/skipwait-launch-submission-drafts-2026-08-21.md`.

## Status

- MEASURE-distribution-channels-markets: todo — registered by CEO review (D-1252) — 2026-12-25.
- MEASURE-distribution-channels-markets: done — a424db279 — new-provider-19/deepseekv4.1-flash-1214 · da1e — 2026-12-25 — takeover (D-520 (3)): built `scripts/measureDistribution.mjs` (read-only public measurements: sitemap pages/jobs, directory companies, jobs catalog and per-market jobs, indexed pages per engine, channels from an optional admin read, per-market signups/referrers), red-first `scripts/measureDistribution.test.ts` (20 tests) and `docs/qa/measurement-distribution-channels-markets.md` (dated 2026-12-25 baseline with named comparables, six fields per claim, stated-zero rule, unmeasured domains with missing inputs). Gate: `vitest run scripts/measureDistribution.test.ts` 20/20 · `pnpm check` 0 · design-token audit OK · migration lint 0 · deploy triggers OK · `pnpm build` 0 · `queueJsonCanonical --check` and `taskRows --check` pass. Branch `agent/queue/measure-distribution-channels-markets`; PR #5574.
