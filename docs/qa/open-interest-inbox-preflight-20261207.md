# OPEN-interest-inbox integration preflight — December 7, 2026

Session `Codex GPT-6 Cline10 · 9336`, claim `2c1d8d0a8`, task branch
`agent/queue/open-interest-inbox`. Source checked on integrated head `402f2bc9d`
against main `8e143c448`. Instructions/BRIEF/PRD/AGENTS, continuity,
collaboration, delegation, quality gates, OPEN packet and D-478 were read.
Prior Cline10 privacy-link PR #2208 is merged; it is not reopened here.
This receipt records a contract gap, not completed OPEN implementation.

## Observed boundaries

- `shared/openToReferrals.ts:85` accepts only decision, UUID replay key and
  accepted cost. Its strict schema rejects seeker-selected résumé ids and note.
- `server/db.ts:2032` requires `personalPitch` and `attachmentIds` for the normal
  creator; the REST handler refuses an empty attachment list at
  `server/privateReferralRoutes.ts:851`. OPEN consent contains neither. Choosing
  an old document or writing reasons for the seeker would invent consent.
- `createCompanyReferralRequest(userId, input)` at `server/db.ts:2290` resolves
  its own database and starts its own transaction at line 2321. No exported
  `createCompanyReferralRequestTx`, transaction input or linkage callback exists.
  A separate OPEN transaction cannot satisfy atomic request/debit/interest/outbox
  commits required by the packet's Transactions §4.
- Merged prerequisites provide contracts, the cohort evaluator, cursor and client
  selection model. No OPEN route is mounted in `server/_core/index.ts`; concrete
  seeker/referrer adapters and inbox integration remain unimplemented. A merged
  prerequisite is not flow proof.

## Executed probe

Run from the task worktree. This parses the real TypeScript AST and imports the
real validators; it performs no database, provider or product writes.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { openReferralDecisionInputSchema, OPEN_TO_REFERRALS_ENABLED,
  OPEN_REFERRAL_PILOT_COMPANIES } from './shared/openToReferrals.ts';
import { companyReferralRequestBodySchema } from './shared/companyReferralRequest.ts';
const acceptedCost = { units: 1, band: 'mid', source: [
  { bucket: 'free', units: 1, cycleKey: '2026-12' },
] };
const decision = { decision: 'accept',
  idempotencyKey: '318f129a-e604-4df2-bf7e-6445ef489c60', acceptedCost };
const selection = { attachmentIds: [71], personalPitch: 'I shipped this migration.' };
assert.equal(openReferralDecisionInputSchema.safeParse(decision).success, true);
assert.equal(openReferralDecisionInputSchema.safeParse({ ...decision, ...selection }).success, false);
assert.equal(companyReferralRequestBodySchema.safeParse({ catalogJobId: 11,
  ...selection, expectedCost: acceptedCost }).success, true);
const source = ts.createSourceFile('db.ts', readFileSync('server/db.ts', 'utf8'),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const creator = source.statements.find(s => ts.isFunctionDeclaration(s)
  && s.name?.text === 'createCompanyReferralRequest');
assert.ok(creator && ts.isFunctionDeclaration(creator) && creator.body);
assert.equal(creator.parameters.length, 2);
assert.equal(creator.parameters[1]?.type?.getText(source), 'CreateCompanyReferralInput');
let internalTransactions = 0;
function walk(node) {
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
    && node.expression.name.text === 'transaction') internalTransactions += 1;
  ts.forEachChild(node, walk);
}
walk(creator.body);
assert.equal(internalTransactions, 1);
assert.equal(source.statements.filter(ts.isFunctionDeclaration).some(s =>
  s.name?.text === 'createCompanyReferralRequestTx'
  && s.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)), false);
assert.equal(OPEN_TO_REFERRALS_ENABLED, false);
assert.deepEqual(OPEN_REFERRAL_PILOT_COMPANIES, []);
console.log('PASS: decision accepts quote only; ordinary input accepts selected resume/note; creator owns one transaction; feature remains off.');
JS
```

All assertions pass. The expanded probe also reports
`creatorParameters: ["userId", "input"]`, `creatorOwnTransactionCalls: 1`,
`exportedCreateCompanyReferralRequestTx: false`, `featureEnabled: false`,
`pilotCompanies: []`.

Focused baseline on the same integrated head:

```text
LANG=en_US.UTF-8 pnpm exec vitest run shared/openToReferrals.test.ts shared/companyReferralRequest.test.ts server/openToReferralsReferrer.test.ts --maxWorkers=1
Test Files  3 passed (3)
Tests       101 passed (101)
Duration    18.87s
exit 0
```

The additional root `pnpm check` was stopped after more than ten minutes with no
compiler diagnostics on a host whose load exceeded 400. It did not finish; a
passing typecheck is **not** claimed. This handoff changes documentation only;
no runtime build or production journey was run.

## Bounded closing work

Lock a shared request-selection contract: the seeker chooses and confirms the
note and owned unattached résumé before accepting, or a bound existing-composer
handoff preserves those selections and interest identity. Keep quoted cost and
existing creator validation; never infer documents or synthesize reasons.

Expose the existing creator body through a typed transaction seam. One
transaction owns canonical-person/privacy locks, fresh consent/company/role
checks, wallet/quote/debit, request, interest linkage and durable events. Keep the
public creator compatible. Prove rollback after request/debit/linkage failure,
concurrent accept/decline/revoke, stale quote, cross-alias ownership and response
loss on real MySQL. Finish prerequisite adapters/mount before composed UI proof.
These are existing acceptance requirements, not new prices or permissions.

No request, charge or notice is created by this handoff. Runtime/UI, exact CI,
signed-in desktop/phone journeys and canonical release remain **UNVERIFIED**.
Switch false, pilot empty. No package, lockfile, schema, migration or production
setting changed; dependencies are symlinked.

## Update — December 17, 2026 (OPEN-interest-inbox built)

`DeepSeek V4.1 Flash · 94aa` implemented this historical gap on the fresh carrier
`agent/queue/open-interest-inbox-complete` (code `86dda771b`): `createCompanyReferralRequestInTx(tx, userId, input)` is
extracted in `server/db.ts` with a server-only `directReferrerId` bound from the locked interest; `server/openToReferralsInterest.ts`
adds the strict private inbox and decision routes and runs request creation, banded debit, interest state and outbox events in one
transaction. `InterestedInYou.tsx` and the `MyRequests` four-tab layout mount behind `OPEN_TO_REFERRALS_ENABLED = false`.
Focused tests and typecheck pass; required CI, real-MySQL concurrency/e2e proof, the outbox email worker, signed-in 1280/390
captures and activation remain unverified.
