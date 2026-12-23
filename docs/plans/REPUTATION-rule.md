# REPUTATION-rule: one standing score, and the consequences published where a person reads them

| Field | Value |
|---|---|
| Task / tier | `REPUTATION-rule` / Tier 2 |
| Lane / branch | `reputation-rule` / `agent/queue/reputation-rule` |
| Checked | main `6a0fe88e1` (23 Dec 2026) |

## Why

The owner, 23 Dec 2026: "Make sure we appreciate good actors and penalise bad actors"
(`phonemsg-01MAG9SPNSC8PV5FBT0HA3GBY0`), then "users should have this clarity of bad acting penalty
:bans, suspension etc , and good actor rewards" (`phonemsg-01MAG9TGVYQ7JKQPTGRJN2C94`). The reward half
had been sitting as badges and priority; the penalty half as the no-show ladder. One rule replaces both.

## What this row ships

- **`AGENTS.md`**: the reputation section, with every signal carrying a threshold, a sample window and a
  stated zero where the number is zero, plus what the score does and what it never buys.
- **`client/src/pages/Guidelines.tsx`**: section 06 rewritten as the actual ladder (warning, restriction,
  suspension, permanent ban, appeal) and a new section 07 naming what raises standing, what it gets a
  person, and what lowers it.
- **`scripts/prerender-public-pages.tsx`**: the `/guidelines` snapshot carries both sections, so a
  crawler and a no-JS visitor read the same rules a signed-in person does.

## What it does not ship yet

The scoring itself. `shared/noShowPolicy.ts` and the call object live on `agent/queue/NO-SHOW-ban` and
are not on main, so the suspension and ban lines in section 06 describe enforcement that is not deployed.
**This page must not go live before that ladder does**, because a published consequence the product does
not enforce is the same defect as an enforced consequence nobody published, in the other direction.

The score that orders the referrer queue is not built either. Until it is, no ordering claim is made
anywhere user-facing.

## Acceptance

- `scripts/prerenderPublicPages.test.ts`, `scripts/agentReadPublicPages.test.ts` and
  `client/src/pages/support.promises.test.tsx`: 124 tests passing on this branch.
- The served `/guidelines` HTML contains sections 06 and 07 (curl after deploy).
- Landing held until `NO-SHOW-ban` is on main.
