# SUPPLY-kit-first-look-24h: the D-064 supply kit tells a newly verified referrer their posted role's first look lasts 48 hours — the product gives 24

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-50002.md) · `agent/queue/supply-kit-first-look-24h` · no dependencies. Implementation needs a separate assignment.

**Human:** The founder's D-064 supply kit includes the "After they verify" message sent to every employee who becomes a verified referrer; its posted-role bullet says referral requests on a posted role "come to you first for 48 hours", and the §7 table repeats that they "go to the poster alone for 48 hours". Since D-220 (owner, 25 Oct 2026) the poster's first look is 24 hours, and `REFER-first-look-24h` (D-1014, done 21 Dec 2026) set the product to `OPPORTUNITY_FIRST_LOOK_HOURS = 24` and updated the ask notice, the lapsed-release notice and `/ask`. The kit is now the one surface still telling the retired 48-hour window.

## Evidence (30 Dec 2026; origin/main `b38d4e00e9`; live `GET /api/health/ready`; code and kit read)

- **The two kit sentences.** `docs/SUPPLY_SPRINT.md:118` ("**After they verify**" message template): "Hiring on your team? Post the role at https://skipwait.me/post-opportunity. Referral requests on it come to you first for 48 hours." `docs/SUPPLY_SPRINT.md:241` (the §7 "Posted roles (D-022, D-220)" row): "Referral requests on it go to the poster alone for 48 hours, then to colleagues." They are the only two occurrences of `48` in the kit.
- **The rule is 24 hours.** `docs/DECISIONS.md:107` (`| D-220 | 2026-10-25 |`): "A referral request that matches a posted internal job goes first to whoever posted it; if the poster does not accept within 24 hours, it moves to the next eligible referrers" (owner, Oct 25 ~17:48 IST). `docs/decisions/D-022.md:15` records the sync: "48 h first-look window superseded by D-220 (24 h poster first-match window)".
- **The product is 24 hours.** `shared/companyOpportunities.ts:9-10,20-24`: "the poster alone sees that ask for the first 24 hours (D-220, which shortened D-022's 48 hours)"; `export const OPPORTUNITY_FIRST_LOOK_HOURS = 24`. `server/db.ts:3557` ask notice: "You have the first look for 24 hours; if you cannot take it, it opens to other verified employees."; `:4383` release notice: "The poster's 24-hour head start on this request lapsed." `client/src/pages/Ask.tsx:31-32,287` reads the constant: "The employee who posted this role sees your referral request first, for ${OPPORTUNITY_FIRST_LOOK_HOURS} hours." Tests pin 24 hours at `server/companyOpportunities.contract.test.ts:119-127`, `server/db.opportunityFirstLook.test.ts:359-371,559-570` and `client/src/pages/ask.test.tsx:402`. Row `1403-REFER-first-look-24h` (D-1014) is `done` and its packet status (`docs/plans/REFER-first-look-24h.md:137`) records the fix.
- **Live check.** `GET https://skipwait.me/api/health/ready` answered `commitSha: "508e36cb775b568aa1f4b8fca5e9971ddfae661c"`; at that commit `shared/companyOpportunities.ts:21` is `OPPORTUNITY_FIRST_LOOK_HOURS = 24` while `docs/SUPPLY_SPRINT.md:118,241` still say "48 hours".
- **Not covered** (30 Dec 2026, origin/main `b38d4e00e9`; `docs/plans/rows/`, `docs/decisions/` searched for `SUPPLY_SPRINT`, `first look`, `48 hours`; open pull requests list checked): `REFER-first-look-24h` (D-1014) changed the product, not the kit; `SUPPLY-kit-truth` (D-814), `SUPPLY-kit-door-reward-truth` (D-18000) and `SUPPLY-kit-panel-reading-truth` (D-46000, row 46000, `todo`) fixed other kit lines; no row, packet, decision or open pull request names these two sentences.

## What to build (`owns`)

`docs/SUPPLY_SPRINT.md`, `scripts/supplyKitContract.test.ts`, this packet and its row file.

- In `docs/SUPPLY_SPRINT.md`:
  - `:118` — replace "Referral requests on it come to you first for 48 hours." with "Referral requests on it come to you first for 24 hours."
  - `:241` — replace "Referral requests on it go to the poster alone for 48 hours, then to colleagues." with "Referral requests on it go to the poster alone for 24 hours, then to colleagues."
  - Keep every other word of the template and the table row.
- In `scripts/supplyKitContract.test.ts` (D-814 contract), add a red-first case: the kit contains `come to you first for 24 hours` and `go to the poster alone for 24 hours`; it does not contain `first for 48 hours` or `alone for 48 hours`. It fails on origin/main `b38d4e00e9` and passes after; the existing kit contract cases stay green.
- **Shares files** with `SUPPLY-kit-panel-reading-truth` (D-46000, row 46000, `todo`), which owns the same kit file and contract test for its four panel sentences: whoever lands second merges current main and keeps both changes (D-309).
- **Not in scope:** no code, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy text, legal text or ranking-order change; no change to the live 24-hour window, its notices or any other kit statement; no outreach is sent.

## Acceptance

- Red-first `scripts/supplyKitContract.test.ts` case fails before the kit edit and passes after; `node scripts/queueJsonCanonical.mjs --check`, the focused vitest file and required CI on the exact head pass (D-082).
- Readback after merge: `docs/SUPPLY_SPRINT.md:118` and `:241` say 24 hours and `scripts/supplyKitContract.test.ts` guards both; the D-46000 panel sentences are kept.

## Sources

- `docs/SUPPLY_SPRINT.md:118,241`; `docs/DECISIONS.md:107` (D-220); `docs/decisions/D-022.md:15`; `shared/companyOpportunities.ts:9-10,20-24`; `server/db.ts:3557,4383`; `client/src/pages/Ask.tsx:31-32,287`; `server/companyOpportunities.contract.test.ts:119-127`; `server/db.opportunityFirstLook.test.ts:359-371,559-570`; `client/src/pages/ask.test.tsx:402`; `docs/plans/rows/1403-REFER-first-look-24h.json`; `docs/plans/REFER-first-look-24h.md:137`; `scripts/supplyKitContract.test.ts`.
- Live read 30 Dec 2026: `GET https://skipwait.me/api/health/ready` → `commitSha: 508e36cb775b568aa1f4b8fca5e9971ddfae661c`.
- Decisions: D-220, D-022, D-1014, D-814, D-18000, D-46000, D-064, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- SUPPLY-kit-first-look-24h: done — ae38ee9ace — DeepSeek V4.1 Flash · 83c9 — 2026-12-30. `docs/SUPPLY_SPRINT.md:118` and `:241` now say 24 hours (D-220, D-1014); red-first case in `scripts/supplyKitContract.test.ts` fails before the edit and passes after (9/9).
