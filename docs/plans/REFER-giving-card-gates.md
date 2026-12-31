# REFER-giving-card-gates: the public giving card and the impact card apply the suspension and D-494 work-email freshness gates

**Registration · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-66000000000.md) · `agent/queue/refer-giving-card-gates` · no dependencies.

**Human:** a verified employee shares their personal link (`/fast/<code>` or `/refer/<company>/<screen-name>`) or their page handle (`/p/<handle>`), and the public giving card sits on it. When that employee is suspended, or their work email bounced or is more than 30 days old, D-494 says nothing is routed to them and the personal link now resolves unavailable (D-32000000, D-27000000001). The giving-card read and the impact card still treat them as a verified employee: the public card answers, and the impact card says the card is ready with the company name and a link that no longer resolves. A person reading the card, or the referrer sharing it, sees a status the rest of the product no longer accepts.

## Evidence

The full evidence is in the decision, recorded on origin/main `0f0ff991d540fdb2c1882408af9fd0c39b6d10b0` (31 Dec 2026):
- `server/givingCardRoutes.ts:209-265` — `verifyFastTrackReferrer`, `resolveLinkReferrerFromDb`, `resolveVanityReferrerFromDb` and `resolveHandleReferrerFromDb` select `profiles` only and check `isVerifiedEmployeeOfCompany`; no `users.suspended`, canonical-person suspension, `workEmailBouncedAt` or `isReferrerReverifyCurrent`.
- `server/givingCardRoutes.ts:385-422` — the three public routes (`/api/giving-card/link/:linkCode`, `/vanity/:companySlug/:vanityAlias`, `/profile/:handle`) serve the public card through those resolvers (`server/_core/index.ts:438`).
- `server/db.ts:2146-2198` — the four `/fast/` and `/refer/` link resolvers now join `users`/`canonicalPeople` for suspension and apply `fastTrackOwnerCurrent` (freshness, fixed D-393 sandbox exempt).
- `server/impactCard.ts:36-54` — `loadImpactCard` gates on `isVerifiedEmployeeOfCompany` alone; passes return `state: "ready"` with `companyName`, `companySlug` and `linkPath` (`:120-125`).
- `server/referrerAvailability.ts:69-74` — `isVerifiedEmployeeOfCompany` checks account type, non-null `workEmailVerifiedAt` and the domain, not suspension or freshness.
- `docs/plans/REFER-suspended-link-unavailable.md:39` and `docs/plans/REFER-stale-link-unavailable.md:16` — both prior fixes explicitly left `server/givingCardRoutes.ts` unchanged.
- Tests today: `server/givingCardRoutes.test.ts` and `server/impactCard.test.ts` have no suspended or stale/bounced case.
- Not covered: rows 1046, 3800, 4620, 95000, 675000, 9400, 228, 230, 32000000, 27000000001, every decision and every open pull request (none touches `server/givingCardRoutes.ts` or `server/impactCard.ts`).

## What to do (`owns`)

`server/givingCardRoutes.ts`, `server/impactCard.ts`, `server/givingCardRoutes.test.ts`, `server/impactCard.test.ts`, this packet and its row file.

1. **Apply the same gate.**
   - In `server/givingCardRoutes.ts`, have `resolveLinkReferrerFromDb`, `resolveVanityReferrerFromDb` and `resolveHandleReferrerFromDb` join `users` and left-join `canonicalPeople` and refuse a suspended user, a suspended canonical person, and (for the link/vanity resolvers) an owner whose `isReferrerReverifyCurrent(workEmailVerifiedAt, nowMs, workEmailBouncedAt)` is false, with the fixed D-393 sandbox identity exempt as `fastTrackOwnerCurrent` (`server/db.ts:2152-2156`) does. `resolveHandleReferrerFromDb` applies the same freshness predicate on its `profiles` row.
   - In `server/impactCard.ts` `loadImpactCard`, add the same suspension and freshness check to the link/profile row (keep the existing inactive-link, same-family and unverified-employee gates), returning `{ state: "insufficient" }` on a refusal.
   - Keep the public responses and error wording unchanged (`404 "This giving card is not available."` for a refused resolve); no card content, counts, copy, share rules or request-scope change.
2. **Red-first tests.** `server/givingCardRoutes.test.ts`: suspended owner, canonical-person-suspended owner, stale (>30 days) and bounced owner each answer 404 on the link, vanity and profile public routes; a fresh verified owner and the fixed sandbox owner still answer 200. `server/impactCard.test.ts`: `state: "insufficient"` for each of the four, sandbox control ready, existing F1/F2/F3 cases unchanged. Update any SQL-contract test that pins the resolver queries.
3. **Validate.** `pnpm check`, affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers green on the branch merged with `origin/main`; no live kind is needed beyond the branch checks (the affected routes are opted-in card reads with no live fixture).

**Not in scope:**
- Any change to D-494, D-724, D-32000000 or D-27000000001 behaviour for other surfaces, the personal-link resolvers or creation guards.
- Any change to the beside-name request card (`/api/giving-card/request/:requestId` keeps its accepted-request scope).
- Any change to card copy, counts, share rules, public response schema, switch, schema, migration, route shape, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.
- Re-opening `REFER-suspended-link-unavailable` or `REFER-stale-link-unavailable`; their cells stand.

## 10/10 precheck (D-437)

- **Truth:** a suspended, stale or bounced owner is never presented as a verified employee on a card; everything else about the card stays exactly as it is.
- **Privacy and consent:** the gate only removes access; no new field is exposed.
- **No surprise:** a refused public read answers the same 404 a missing/opted-out card answers today.

## Acceptance

- Red-first tests in `server/givingCardRoutes.test.ts` and `server/impactCard.test.ts` cover the suspended, canonical-suspended, stale and bounced cases and the fresh and sandbox controls, and all existing cases stay green.
- `pnpm check`, affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`.
- Required CI is green on the exact head.

## Status

- REFER-giving-card-gates: done — fdecd35de5 — DeepSeek V4.1 Flash 1214 · 18f3 — 2026-12-31 — branch agent/queue/refer-giving-card-gates. Giving-card link/vanity/profile resolvers join `users` and left-join `canonicalPeople`, refuse a suspended user or canonical person, and apply `isReferrerReverifyCurrent(workEmailVerifiedAt, nowMs, workEmailBouncedAt)` with the fixed D-393 sandbox referrer exempt; `loadImpactCard` applies the same suspension/freshness gate (returns `insufficient`). Red-first: `givingCardRoutes.test.ts` and `impactCard.test.ts` failed before and pass after (45/45); focused related suites 8 files 120/120; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass on the branch merged with origin/main.
