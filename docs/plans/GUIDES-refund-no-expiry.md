# GUIDES-refund-no-expiry: the live refund-rules guide says an unclaimed request can "expire unclaimed" while no-expiry is on

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-31000000.md) · `agent/queue/guides-refund-no-expiry` · no dependencies. Implementation needs a separate assignment.

**Human:** A job seeker reading the public `/referral-refund-rules` guide, or its FAQ answer in search results, is told a referral request's charge "comes back if you withdraw before anyone picks it up or the request expires unclaimed" — a state the live product cannot reach, because requests do not expire (D-174). The same answer's last sentence says a waiting request "does not expire", the live `/refund-policy` says the request "stays open until someone answers it or you withdraw it", and the guide's own header comment says its skipwait.me statements take no-expiry from `askNoExpiry`.

## Evidence (31 Dec 2026, origin/main `c5c36a8787`; live web and API `b73b586457b831fd8b9954a87deaa1bcaa6dfd69`, web builtAt `2026-12-30T21:49:49.677Z`; code, curl, rows and open pull requests read)

- **The live page and its FAQPage JSON-LD carry the stale sentence.** `curl -sS https://skipwait.me/referral-refund-rules` (31 Dec 2026 21:58 UTC, HTTP 200, 49,161 bytes) carries the answer twice, visible and as FAQPage JSON-LD: "Does skipwait.me refund a request nobody answers?" → "The moment one can see your referral request, 1 is deducted from your balance, and it comes back if you withdraw before anyone picks it up or the request expires unclaimed. If a claimed request reopens after an employee declines, you can withdraw it, but the referral stays used - a decline does not return it, only a withdrawal before pickup does. A request to a company where no verified employee is available yet waits at no cost and does not expire."
- **Source and prerender.** `client/src/content/guides.ts:1027-1030` (`REFERRAL_REFUND_RULES.faq`); `scripts/prerender-public-pages.tsx:148-151` emits each guide's `faq` as `faqJsonLd` from `GUIDES`. The guide header comment at `client/src/content/guides.ts:929-932` says every skipwait.me statement it carries is taken from the published copy, including "no-expiry from askNoExpiry".
- **Live has no unclaimed expiry.** `shared/askNoExpiry.ts:15` `ASK_NO_EXPIRY_ENABLED = true` (D-174, D-193 (5), D-174-no-expiry-release). `getAskExpiresAtMs` (`shared/referral.ts:192`) and `getAskShelfLifeEndsAtMs` (`:202`) both return `null` while it is on; `server/db.ts:4337` and `:4446` answer `expired: false` / no expiries; `server/askExpirySweep.ts:88` returns `{ processed: 0, failed: 0, skipped: "ask expiry suspended (D-174)" }`.
- **The published money rule already says so.** `shared/moneyCopy.ts:168` `CREDIT_RULE_NO_EXPIRY`: "It stays open until someone answers it or you withdraw it. The charge is refunded once if you withdraw before someone picks it up..."; `REFERRED_REOPEN_SENTENCE_NO_EXPIRY` (`:164-166`) drops "or expires unclaimed". `/refund-policy` renders `CREDIT_RULE` (`client/src/pages/RefundPolicy.tsx:33`).
- **Not covered** (31 Dec 2026, origin/main `c5c36a8787`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files and titles checked): no row, packet, decision or open PR names this answer or `guides.ts:1029`; D-150000 and D-450000 changed only the free-allowance claims; D-1615 covers comparative claims. The Spanish, Hindi and Portuguese guides have no `/referral-refund-rules` twin (0 matches in `guidesEs.ts`, `guidesHi.ts`, `guidesPtBr.ts`). `guides.ts:134` and `:297` are generic category statements, not skipwait.me-specific, and stay. No open PR touches `client/src/content/guides.ts` or `client/src/content/guides.test.ts` (D-314, declared).

## What to build (`owns`)

`client/src/content/guides.ts`, `client/src/content/guides.test.ts`, this packet and its row file.

- **`client/src/content/guides.ts`** — import `ASK_NO_EXPIRY_ENABLED` from `@shared/askNoExpiry`; replace the one FAQ answer to "Does skipwait.me refund a request nobody answers?" with a flag-branched value and change nothing else:
  - while the switch is on (live): `"The moment one can see your referral request, 1 is deducted from your balance, and it comes back if you withdraw before anyone picks it up. If a claimed request reopens after an employee declines, you can withdraw it, but the referral stays used - a decline does not return it, only a withdrawal before pickup does. A request stays open until someone answers it or you withdraw it; it does not expire."`
  - while the switch is off: the present answer byte-for-byte.
  - every other guide, section, FAQ answer, heading, route and link unchanged.
- **`client/src/content/guides.test.ts`** — red-first suite beside the D-450000 one using the same `vi.doMock` pattern: with `ASK_NO_EXPIRY_ENABLED` on the refund-rules FAQ answer carries no `expires unclaimed`, says a request stays open until someone answers it or the seeker withdraws it, and says it does not expire (and the rest of the guide text is unchanged); with `vi.doMock("../../../shared/askNoExpiry", ... ASK_NO_EXPIRY_ENABLED: false)` the same question carries today's expiring sentence byte-for-byte. New expectations fail on current main and pass after the change.

**Not in scope:** `shared/moneyCopy.ts`, `client/src/pages/RefundPolicy.tsx`, `guides.ts:134` and `:297`, the Spanish/Hindi/Portuguese guides, the sitemap or route metadata, the expiry code, `ask-expiry-sweep`, schema, migration, switch values, env keys, dependencies, prices, money, login rule, identity, privacy text, legal text or ranking order.

## Acceptance

- Red-first `client/src/content/guides.test.ts` fails before and passes after; `client/src/pages/policyPages.test.tsx`, `client/src/content/guidesEs.test.ts`, `guidesHi.test.ts`, `guidesPtBr.test.ts` and `forEmployeesFaq.test.ts` stay green.
- `pnpm check`, `pnpm build` (the prerender emits FAQPage JSON-LD from `GUIDES`), and required CI on the exact head (D-082).
- Live readback once released: `curl https://skipwait.me/referral-refund-rules` carries the no-expiry answer and 0 occurrences of "expires unclaimed" in the page and its FAQPage JSON-LD.

## Status

- GUIDES-refund-no-expiry: in progress — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 7fb0 — 2026-12-31 — branch agent/queue/guides-refund-no-expiry.
- GUIDES-refund-no-expiry: todo — registered by CEO review (D-085, D-515 stand-in, money and funnel focus), 31 Dec 2026, origin/main `c5c36a8787`.
