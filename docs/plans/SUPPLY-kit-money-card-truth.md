# SUPPLY-kit-money-card-truth: the founder's D-064 supply kit states the free allowance without production's verified-card condition

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-3600000.md) · `agent/queue/supply-kit-money-card-truth` · no dependencies.

**Human:** the founder copies the answer to "Do the people I refer pay?" from `docs/SUPPLY_SPRINT.md:128` (and §7's "Money wording" at `:246` and the "Never promise" line at `:138`) when an employee or seeker asks what SkipWait costs. The kit says "3 free referrals every month at any level; extra referral requests use the balance." with no mention of the verified card production requires (`FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true`), so the founder's script tells a person the monthly free referrals need no card while the live `/pricing` Free card and `shared/moneyCopy.ts` say "3 free referrals a month at any level with a verified card; no carry-forward."

## Evidence (30 Dec 2026; origin/main `bbf0d3f2ee`; live API `e3bba65126f62d8469e5ce951d58c9c32cec0785`; kit, shared copy, test and live `/pricing` read)

- **The rule.** D-219 (3), D-079, D-1259: production unlocks the 3 monthly free referrals only after a verified card. `wrangler.jsonc:130` `"FREE_CREDITS_REQUIRE_CARD_VALIDATION": "true"`; `shared/planFamily.ts:102` `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true`; `shared/moneyCopy.ts:28` `FREE_ALLOWANCE_LINE` = `3 free referrals a month at any level with a verified card; no carry-forward.`; `:63` `FREE_ASKS_CHIP` = `3 free referrals every month with a verified card`; `:66` `ASK_COST_SENTENCE` = `${FREE_ASKS_CHIP}; extra referral requests use your balance.` (D-150000). Live `GET https://skipwait.me/pricing` on 30 Dec 2026 19:09 UTC (live API `e3bba65126f62d8469e5ce951d58c9c32cec0785`, `/api/health/ready` ready) carries "3 free referrals a month at any level with a verified card; no carry-forward." (1 occurrence).
- **The kit's three money places omit it.**
  - `docs/SUPPLY_SPRINT.md:128` ("If they ask: *Do the people I refer pay?*"): "3 free referrals every month at any level; extra referral requests use the balance. Plans are on sale: … Referrers are never paid and never ask you for money. See https://skipwait.me/plans." (D-173, D-180, D-219) — no card condition.
  - `docs/SUPPLY_SPRINT.md:138` ("Never promise"): "That every referral request is free. Three referrals a month at any level are free; extra referral requests use the balance, and plans are on sale (`shared/moneyCopy.ts`, D-173, D-180, D-219)." — no card condition.
  - `docs/SUPPLY_SPRINT.md:246` (§7 "Money wording"): "Use the current shared sentences (`shared/moneyCopy.ts`, D-173, D-180, D-219): \"3 free referrals every month; extra referral requests use your balance. Referrers are never paid and never ask you for money.\" Plans are on sale: …" — quotes the pre-D-150000 sentence.
- **No pin sees it.** `scripts/supplyKitContract.test.ts:43-49` asserts `toContain("3 free referrals")` and `Referrers are never paid`, the decline rule and `not.toMatch(/requests are free|referrals are free/i)`; it has no card-condition assertion, and the kit's text passes today.
- **Why it matters.** D-150000 fixed the same omission on the shared money strings, `/pricing` intro, `/help`, guides, locale landing answers and route descriptions (live `/pricing` states the condition 1/1 in the Free card) but did not touch `docs/SUPPLY_SPRINT.md`; the kit is the founder's script for the money objection (D-064) and cites `shared/moneyCopy.ts` as its source while quoting a sentence that no longer exists there.
- **Not covered** (30 Dec 2026, origin/main `bbf0d3f2ee`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): no row, packet or decision names the kit's money answer or a card-condition pin in `supplyKitContract.test.ts`; `MONEY-free-card-claims` (D-150000) owns the shared money strings, public guides, locale landing answers and route descriptions and does not list `docs/SUPPLY_SPRINT.md` in its owns; the four SUPPLY-kit rows (D-814, D-18000, D-46000, D-50002) are done for other lines; no open pull request changes `docs/SUPPLY_SPRINT.md` or `scripts/supplyKitContract.test.ts`.

## What to build (`owns`)

`docs/SUPPLY_SPRINT.md`, `scripts/supplyKitContract.test.ts`, this packet and its row file.

- **`docs/SUPPLY_SPRINT.md:128`** — the "Do the people I refer pay?" answer states the verified-card condition with the count, any-level rule and no-carry-forward, matching `FREE_ALLOWANCE_LINE`: "3 free referrals a month at any level with a verified card; no carry-forward; extra referral requests use your balance. Plans are on sale: … Referrers are never paid and never ask you for money. See https://skipwait.me/plans." Keep "(D-173, D-180, D-219) Count this objection in section 5."
- **`docs/SUPPLY_SPRINT.md:138`** — "Three referrals a month at any level with a verified card are free; extra referral requests use the balance, and plans are on sale (`shared/moneyCopy.ts`, D-173, D-180, D-219)."
- **`docs/SUPPLY_SPRINT.md:246`** — quote the current shared sentence with the condition: "3 free referrals every month with a verified card; extra referral requests use your balance. Referrers are never paid and never ask you for money." Keep the rest of the bullet unchanged.
- **`scripts/supplyKitContract.test.ts`** — red-first pins beside the `:43-49` money case: import `FREE_ALLOWANCE_LINE` / `FREE_ASKS_CHIP` from the shared money copy and assert the kit's answer line and §7 wording carry the verified-card condition (`toContain("with a verified card")`, `toContain(FREE_ALLOWANCE_LINE)` for the answer line, `toContain(FREE_ASKS_CHIP)` for §7), assert `:138` states the condition, and assert the old un-conditioned "3 free referrals every month; extra referral requests use your balance." is gone; keep every existing case green.
- No change to the kit's other lines, the outreach templates, `/refer` link, reward sentence, panel-reading or first-look wording; no change to `shared/moneyCopy.ts`, product copy, switches, schema or any runtime behaviour. The kit is static markdown with no switch; the pins tie its words to `shared/moneyCopy.ts` so a drift fails the test.

## Red-first test (fails before the change)

- New assertions in `scripts/supplyKitContract.test.ts` fail on today's `docs/SUPPLY_SPRINT.md` (no "with a verified card" in the three money places and the old un-conditioned sentence is present); they pass after, and the existing `toContain("3 free referrals")` and other cases stay green.

## 10/10 precheck (D-437)

- **Truth (D-153):** the founder's money answer, "Never promise" line and §7 money wording state the same verified-card condition as `shared/moneyCopy.ts`, the Free card and `/pricing`.
- **Any reader:** copy-only in a markdown doc; no layout, control or route.
- **Privacy and truth:** no price, plan content, legal or privacy sentence changes; only the free-allowance condition.
- **No new cost or risk:** three sentences and their pins; no runtime, data or provider change.

## Acceptance

- Red-first pins in `scripts/supplyKitContract.test.ts` fail before and pass after; `scripts/supplyKitContract.test.ts`, `shared/moneyCopy.test.ts` and `shared/planFamily.test.ts` are green; `pnpm check` and required CI on the exact head pass (D-082).
- Only the three money places in `docs/SUPPLY_SPRINT.md` and the new pin change; no change to shared money copy, product copy, schema, migration, switch, environment key, dependency, price, money rule, login rule, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `bbf0d3f2ee`: `docs/SUPPLY_SPRINT.md:128,138,246`; `scripts/supplyKitContract.test.ts:43-49`; `shared/moneyCopy.ts:28,63,66`; `shared/planFamily.ts:102`; `wrangler.jsonc:130`.
- Docs: `docs/decisions/D-3600000.md`; `D-219.md`; `D-079.md`; `D-1259.md`; `D-150000.md`; `D-173.md`; `D-180.md`; `D-814.md`; `D-18000.md`; `D-46000.md`; `D-50002.md`; `D-064.md`; `D-153.md`; `D-437.md`; `D-434.md`; `D-200.md`; `D-085.md`; `D-515.md`.
- Live readback, 30 Dec 2026 19:09 UTC: `GET https://skipwait.me/api/health/ready` → ready, commitSha `e3bba65126f62d8469e5ce951d58c9c32cec0785`; `GET https://skipwait.me/pricing` → "3 free referrals a month at any level with a verified card; no carry-forward." (1 occurrence).

## Status

- SUPPLY-kit-money-card-truth: done — 6ef043d6ee — ZCode DeepSeek · 16f2 — 2026-12-30 — branch agent/queue/supply-kit-money-card-truth; all three kit money places now state the verified-card condition (`:128` "3 free referrals a month at any level with a verified card; no carry-forward. Extra referral requests use your balance…", `:138` "Three referrals a month at any level with a verified card are free…", `:246` §7 quotes "3 free referrals every month with a verified card; extra referral requests use your balance…"); red-first pin in `scripts/supplyKitContract.test.ts` imports `FREE_ALLOWANCE_LINE`/`FREE_ASKS_CHIP` from `shared/moneyCopy.ts`, failed before (1) and passes after (10/10 file; 69/69 with `moneyCopy`/`planFamily`); `pnpm check`, design-token audit, deploy-trigger check and migration lint pass on the branch merged with origin/main; docs and test only, no runtime or live surface change; exact-head CI recorded in the PR.
