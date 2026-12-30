# AGENT-llms-free-allowance-card: the AI-assistant files state the free allowance without the verified-card condition

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-160000.md) · `agent/queue/agent-llms-free-allowance-card` · no dependencies. Implementation needs a separate assignment.

**Human:** A person asks an AI assistant what skipwait.me costs; the assistant reads `/llms.txt` or `/llms-full.txt` and answers "a free monthly allowance of referral requests". On production the free allowance is 3 a month at any level **with a verified card** and no carry-forward (`shared/moneyCopy.ts:28`), and a Free seeker without a validated card opens locked at 0 allowance. The answer the assistant gives is not true for that person.

## Evidence (30 Dec 2026, origin/main `673836843c`; live web/API `d0ecec37f0`)

- The rule: D-219 (3) — free allowance 3 referrals a month at any level with a verified card, no carry-forward; `wrangler.jsonc:124` `FREE_CREDITS_REQUIRE_CARD_VALIDATION: "true"`; `shared/planFamily.ts:101-102` `FREE_REFERRALS_PER_MONTH = 3`, `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true`; `shared/moneyCopy.ts:28` `FREE_ALLOWANCE_LINE = "3 free referrals a month at any level with a verified card; no carry-forward."`; live `https://skipwait.me/pricing` reads that sentence.
- What the files say: `client/public/llms.txt:10` and `client/public/llms-full.txt:10` — "Seekers get a free monthly allowance of referral requests; paid plans add more. Current prices and plan contents are only on the pricing page below."; `client/public/llms-full.txt:63` — "What does it cost? A free monthly allowance of referral requests; paid plans add more. Current prices are only on https://skipwait.me/pricing". Neither file contains "verified card" or "no carry-forward".
- Live readback 30 Dec 2026 (web/API `d0ecec37f0`): `GET https://skipwait.me/llms.txt` line 10 and `GET https://skipwait.me/llms-full.txt` lines 10 and 63 carry the sentences above; live `/pricing` carries "with a verified card; no carry-forward."
- Tests today: `scripts/llmsTxt.test.ts` has no pin on the free-allowance sentence; its line-shape pins (`:41`, `:1507`) and D-9995 route-parity pins (`:1543-1558`) do not cover it. No open pull request touches either llms file (30 Dec 2026).
- Not covered: D-90000 / row `90000-PLANS-snapshot-verified-card` owns `scripts/prerender-public-pages.tsx` only; D-150000 / row `150000-MONEY-free-card-claims` (PR #7022) owns `shared/moneyCopy.ts`, the guides, `shared/publicRoutes.ts`, the ES/PT landing answers and the `/employer` snapshot and its owns does not include either llms file or `scripts/llmsTxt.test.ts`; D-1327 is guide copy; `FREE-credits-card-gate` (1556, done) and `FREE-credits-card-release` (1294, owner) are the card entry point/release; no row, packet or decision names the llms allowance wording.

## What to build (`owns`)

`client/public/llms.txt`, `client/public/llms-full.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- `client/public/llms.txt:10` and `client/public/llms-full.txt:10`: "Seekers get 3 free referrals a month at any level with a verified card; no carry-forward. Paid plans add more. Current prices and plan contents are only on the pricing page below." (the `FREE_ALLOWANCE_LINE` fact from `shared/moneyCopy.ts`).
- `client/public/llms-full.txt:63`: "What does it cost? 3 free referrals a month at any level with a verified card; no carry-forward; paid plans add more. Current prices are only on https://skipwait.me/pricing".
- Red-first pins in `scripts/llmsTxt.test.ts`: both files contain "with a verified card" and "no carry-forward" beside the allowance sentence; neither contains "free monthly allowance"; existing pins stay green (D-9995 route parity `:1543-1558`, line shape `:41`/`:1507`).
- No other line, route, API, server, schema, migration, switch, environment key, dependency, price, plan contents, money, login, identity, privacy, legal text or ranking change; no edit to `scripts/prerender-public-pages.tsx` (row 90000).

## Not in scope

No change to `/pricing`, `/plans`, the snapshot (row 90000), prices, plan contents, the free-card switch, or any guide copy.

## Acceptance

- Red-first pins fail before and pass after; `scripts/llmsTxt.test.ts` and `pnpm check` pass; required CI green on the exact head.
- Live readback after deploy: `GET https://skipwait.me/llms.txt` and `/llms-full.txt` state the 3-a-month, verified-card, no-carry-forward fact; no unconditional "free monthly allowance" sentence remains.

## Sources

- Code on origin/main `673836843c`: `client/public/llms.txt:10`; `client/public/llms-full.txt:10,63`; `shared/moneyCopy.ts:28`; `shared/planFamily.ts:101-102`; `wrangler.jsonc:124`; `scripts/llmsTxt.test.ts:41,1507,1543-1558`.
- Live reads 30 Dec 2026: `GET https://skipwait.me/api/health/ready` → `d0ecec37f0a58f2685625084c70e936def36ca86`; `/llms.txt`, `/llms-full.txt`, `/pricing` read at web `d0ecec37f0`.
- Decisions: D-160000, D-219, D-079, D-443, D-153, D-90000, D-437, D-434, D-200, D-085, D-515, D-9995.

## Status

- AGENT-llms-free-allowance-card: registered by the CEO review (D-160000), 30 Dec 2026 — row `docs/plans/rows/160000-AGENT-llms-free-allowance-card.json`, `status: todo`, `syncedTo: D-160000`.
- AGENT-llms-free-allowance-card: in progress — DeepSeek V4.1 Flash · 74c1 — 2026-12-30 — branch agent/queue/agent-llms-free-allowance-card.
- AGENT-llms-free-allowance-card: takeover — DeepSeek · 9875 — 2026-12-30 — branch agent/queue/agent-llms-free-allowance-card; copy and red-first pins verified (3 fail on old copy, 98 pass on new), running full gate and opening PR.
- AGENT-llms-free-allowance-card: done — 287db7357c — DeepSeek V4.1 Flash · 74c1 + DeepSeek · 9875 — 2026-12-30 — branch agent/queue/agent-llms-free-allowance-card — `client/public/llms.txt:10`, `client/public/llms-full.txt:10,63` now state "3 free referrals a month at any level with a verified card; no carry-forward." (D-219 (3), `FREE_ALLOWANCE_LINE`) and drop the unconditional "free monthly allowance" sentence; red-first pins in `scripts/llmsTxt.test.ts` fail on old copy (3 failed | 95 passed) and pass on branch (101/101); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass, built `dist/public/llms*.txt` read back the conditioned fact; exact-head required CI and post-deploy live readback pending (unverified).
