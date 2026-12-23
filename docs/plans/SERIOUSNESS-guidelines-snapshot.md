# SERIOUSNESS-guidelines-snapshot: /guidelines serves its rules, and the site makes one reply promise

| Field | Value |
|---|---|
| Task / tier | `SERIOUSNESS-guidelines-snapshot` / Tier 2 |
| Lane / branch | `seriousness-guidelines-snapshot` / `agent/queue/SERIOUSNESS-guidelines-snapshot` |
| Depends on | none |
| Checked | main `8bb870a` (23 Dec 2026), live `/guidelines` served HTML |

## Why

Two honesty defects on trust surfaces. `/guidelines` shipped only the short version plus a cover paragraph in its
served HTML (17,884 bytes, no "For seekers", no section text), while every other policy page ships its body, so a
crawler, link preview or no-JS visitor got a guidelines page with no rules in it. And the landing footer promised
"usually within one business day" while `/contact`, `/refunds` and `/cancellations` all commit to two.

## What changed (`owns`)

- **`scripts/prerender-public-pages.tsx`**: the `/guidelines` snapshot renders all six sections, with section 01
  reading `MONEY_SENTENCE` from `shared/moneyCopy.ts` so it cannot drift from the page.
- **`shared/landingContent.ts`**: the footer Support line now reads "Self-serve answers first, then email. Replies
  within 2 business days.", one promise everywhere, matching the policies rather than raising them.

No pricing, money flow, auth rule, schema or server change.

## Status

- SERIOUSNESS-guidelines-snapshot: in progress — Instinct · 23 Dec 2026 — branch
  `agent/queue/SERIOUSNESS-guidelines-snapshot`; the designer lane's patch applied cleanly to main `8bb870a`, and
  `scripts/prerenderPublicPages.test.ts`, `scripts/agentReadPublicPages.test.ts` and
  `client/src/pages/support.promises.test.tsx` pass (3 files / 124 tests). The served-HTML curl and the 1280/390
  captures remain, after deploy.
