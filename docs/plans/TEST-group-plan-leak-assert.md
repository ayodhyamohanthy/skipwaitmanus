# TEST-group-plan-leak-assert

**Row:** TEST-group-plan-leak-assert · **Branch:** `agent/queue/group-plan-leak-assert` · opened 19 Dec 2026.

## Why

The Group Plan acceptance journey failed on main twice tonight, at `e2e/group-plan.e2e.ts:446`:

```
expect(JSON.stringify(buyerProposal.body)).not.toContain(String(requestIds[0]));
Expected substring: not "11"
Received string: {"role":"buyer","proposal":{"id":"da8cdb87-…","groupId":"29cbd6f3-b6ab-44bd-9703-908911f642af",
  "state":"sent","createdAt":"2026-12-19T10:00:00.000Z","updatedAt":"2026-12-19T10:00:00.000Z"}}
```

A referral request id is a small integer. The check searched the serialized body for its two characters, so
it matched the digits `11` inside the group's UUID (`9089**11**f642af`) and reported a privacy leak that was
not there. The buyer proposal view carries five fields — `id`, `groupId`, `state`, `createdAt`, `updatedAt` —
and no request id.

Because the match depends on a generated UUID, the failure appears at random and teaches everyone to re-run
a red rather than read it. On 19 Dec 2026 it blocked every merge to main for the evening: the suite reports
`863 passed (10.7m), 1 failed, 2 skipped`, so the eleven-minute job failed on this line every time.

## What this changes

`e2e/privacyLeak.ts` adds `findRequestIdLeak(body, requestId)`, a walk that reports the first place a body
carries the id: a leaf equal to it as a number or as a string, at any depth, inside arrays, or a key named
`requestId`/`requestIds`. Digits inside a longer string are not a leak, because a UUID and an ISO timestamp
both contain arbitrary digits and neither carries the id.

`e2e/group-plan.e2e.ts:446` asserts `findRequestIdLeak(buyerProposal.body, requestIds[0])` is null. The
distinctive-string check above it (`"My own final note"`) is untouched, and so is every other privacy
assertion in the journey.

## Proof

`scripts/privacyLeak.test.ts` requires the check to fail on each kind of planted leak, so the assertion can
be shown to fail rather than assumed to:

| planted leak | reported |
| --- | --- |
| number under an ordinary key | `request is the request id as a number` |
| number under `requestId` | `requestId is a request id key` |
| string `"11"` | `request is the request id as a string` |
| four levels deep | `proposal.meta.audit.request.id is the request id as a number` |
| inside an array of objects | `requests[1].id is the request id as a number` |
| inside an array of primitives | `ids[1] is the request id as a number` |
| `requestId` key with an innocent value | `proposal.requestId is a request id key` |
| `requestIds` key | `requestIds is a request id key` |

And the real body from the failing run passes, while the old substring check still fails on it — both
asserted in the same test file, so the regression is pinned from both sides. A number that merely starts
with the id (`1100`) and a timestamp containing `11` are asserted not to be leaks. The same eleven cases were
also run directly against the module with `node --experimental-strip-types`, all passing.

## Not in scope

The product routes, the Group Plan privacy rules and any other journey. No price, money-rule, login-rule,
identity, privacy, legal, schema, migration, dependency or API-shape change.
