# SCHEMA-enum-stray-quote

## State and scope boundary

Tier 2, lane `schema-enum-stray-quote`, branch `agent/queue/schema-enum-stray-quote`. Investigation first, then a schema fix if the defect is real. No product code until the source is identified.

## What was seen

In the `e2e journeys (shard 1/4)` log of `2127dec48` (25 Dec 2026), the harness that compares the migrated database with the head schema printed:

```
alertChannelDeliveries.channel            migrated enum('slack','teams','whatsapp')            head enum('slack','teams','whatsapp'')
privacyErasureRecovery.recipientAlgorithm migrated enum('a256gcm')                            head enum('a256gcm')
referrerRequestEmailOutbox.status         migrated enum('pending','leased','sent','failed','unknown','skipped')
                                          head enum('pending','leased','sent','failed','unknown','skipped')
```

and the same shape for roughly twenty columns. In each case the head's last value carries a trailing quote.

## What is not claimed

That this caused the catalog-sync e2e failure it was found beside. Those assertions are `expect(first).toEqual({ processed: 300, failed: 0 })` in `e2e/catalog-sync-scale.e2e.ts` tests 219, 220 and 221, which returned `itemFailures: 2` from a `catalogJobs` upsert. A malformed enum in another table does not explain that insert, and this row does not pretend it does.

## Acceptance

- The source of the trailing quote is identified: either the schema definitions, or the harness formatter that prints the head type. The row names which, with the file and line.
- If it is the schema: the definitions are corrected and the drift report prints clean on a run whose e2e executes the journeys.
- If it is the formatter: the row closes as a reading error, and the harness stops printing a type that is not the one it compares.

## Findings (26 Dec 2026)

**Source: the schema definitions, mangled by drizzle-kit's MySQL serializer.**

- `drizzle/schema.ts` defined 25 enum columns through `customType` whose `dataType` returned a lowercase `enum('a','b') CHARACTER SET … COLLATE …` string (for example `alertChannelKind` at `drizzle/schema.ts:1024-1026`, `erasureRecipientAlgorithm` at `:2519-2521`).
- drizzle-kit 0.31.x's MySQL serializer (`node_modules/drizzle-kit/bin.cjs`, `handleEnumType` at `:17701-17705`, called from the `sqlType.startsWith("enum")` branch at `:17739`) assumes the type is exactly `enum('a','b')`: it takes everything after the first `(`, drops the last character, splits on commas, strips the first and last character of each value, escapes quotes and rebuilds `enum(...)`. A `CHARACTER SET … COLLATE …` suffix therefore lands inside the last value: `enum('slack','teams','whatsapp') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin` becomes `enum('slack','teams','whatsapp'') CHARACTER SET utf8mb4 COLLATE utf8mb4_b')`.
- The 17 existing uppercase `ENUM(...)` customType definitions in `drizzle/schema.ts` bypass the case-sensitive `startsWith("enum")` branch and pass through verbatim, which is why they never appeared in the drift report.
- The 26 differing columns in the report are exactly the deploy-owned tables whose migrations create the correct `enum(...)` type while the head push creates the mangled type. `referralProofLinks` (migration 0170) was not in `DEPLOY_OWNED_TABLES`, so its base-pushed and head-pushed columns were both mangled and matched; the same defect existed there.

## Fix

- `drizzle/schema.ts`: all 25 customType enum `dataType` strings now spell `ENUM(...)` in uppercase (matching the existing uppercase definitions); MySQL normalizes `COLUMN_TYPE` back to lowercase `enum(...)` and keeps the explicit charset/collation.
- `scripts/e2e-server.mjs`: `referralProofLinks` added to `DEPLOY_OWNED_TABLES` (migration 0170 creates it), so the base push drops it and the migration creates the correct shape.
- `server/schemaEnumDdl.test.ts`: red-first pin — no customType enum `dataType` starts with lowercase `enum(`, and `drizzle-kit export` contains no mangled `'') CHARACTER SET` type while the fixed enums export with their exact type.
- `server/alertChannels.test.ts`, `server/seekerJobAlerts.test.ts`: four direct `getSQLType()` assertions updated to `ENUM(`.
- `scripts/e2eServerBase.test.ts`: 0170 added to the deploy-owned table list test.
- `scripts/migrationGateCleanup.test.ts`: the exact deploy-owned drop list updated with `referralProofLinks`.

## Status

- SCHEMA-enum-stray-quote: built on `agent/queue/schema-enum-stray-quote` (26 Dec 2026, session `new-provider-18/deepseekv4.1-flash-1214 · 961c`) — source identified as the 25 lowercase customType enum `dataType` strings mangled by drizzle-kit's `handleEnumType`; fixed to uppercase `ENUM(` in `drizzle/schema.ts`, `referralProofLinks` added to `DEPLOY_OWNED_TABLES`, red-first `server/schemaEnumDdl.test.ts` plus four updated `getSQLType()` assertions; focused 19 files / 465 tests pass with Node 22; local `drizzle-kit export` has no mangled enum; local MySQL 8.0.46 drift comparison (base `fe9733002` push + 121 deploy migrations twice + head push, isolated databases because another session held `skipwait`): differing columns 26 → 0, the pre-existing extra-table/extra-key warnings (`funnelDaily`, `groupInstitutionApprovals`, `groupPlanEmailDayClaims`) unchanged; CI e2e journeys shard 1 log on `ad07b91e1` shows the migration gate passed with 0 differing columns and 0 missing columns/keys. Unverified: exact-head CI on `facd01951` and live release.
