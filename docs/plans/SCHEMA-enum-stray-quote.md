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
