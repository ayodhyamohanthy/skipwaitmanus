# D-057 continuity QA: same person through linking, employer change and a gap

> Read `docs/BRIEF.md`, [the parent](D-057-referrer-continuity.md) and implementation child packets.

| Field | Value |
|---|---|
| Task / tier | `D-057-referrer-continuity.qa` / 1 |
| Lane / branch | `d057-continuity-qa` / `agent/queue/d057-continuity-qa` |
| Depends on | `D-057-referrer-continuity.find` |
| Checked | main `00eb6acb5f94d4dba933c7c726c10b7334ac7296`, D-424 |

## Goal, authority and scope

Prove the composed feature, not registration or mocked success. D-057 requires one private person/record; D-245 separates employment step-up; D-398 fixes chosen-name ownership; D-400 protects founder access; D-414/D-415 cover own-employer privacy; D-065 forbids real payments; D-370 keeps required CI. The parent audit names the concrete unresolved active-work policy. Until answered, test its refusal with unchanged data, not an invented outcome.

Own new `e2e/referrer-continuity.e2e.ts`, `e2e/fixtures/referrerContinuity.ts`, `design/goal-ui/captures/d057-continuity/qa/**`, and this packet. Existing public QA navigation/credentials, production settings, real provider data, workflows and implementation source are read only. Findings go to the owning implementation row with a failing consumer regression; do not broaden this QA row into an unrelated fix. No plaintext credential leaves repository secrets/runner; no test signs in as a real administrator or founder.

## Harness and evidence

Use `docs/LOCAL_E2E_DATABASE.md` and the existing real-server/MySQL e2e stack. Seed isolated fictional people, two employers, verified aliases and keyed referral/ledger fixtures; clean up only those rows. Use local mail capture and injected test-only provider clients at the real route-registration boundary. Do not add a production bypass, a special auth cookie, a force-verified flag or a runtime fake provider. For browser proof, run the actual app against this isolated composed API. Label external Google/password exchange as simulated when it is simulated; it does not establish real provider/inbox acceptance. New e2e files must be collected by the existing harness with no narrowed journeys or waived assertions.

## Required journey matrix

1. Work-email-origin person P begins with nonzero private referral history and its own wallet. Add personal password through the delivered purpose-bound setter; P's canonical person/user/openId remain, one alias/witness/audit/result commits, wallet/requests unchanged. Sign out, sign in using that personal password and then D-406 email-code entry: both resolve to P. No second person is allocated.
2. Repeat with Google, exact Google attestation and verified email. Missing/wrong method, pending/unverified email, another subject, a forged target, wrong state/source session and provider cancellation/failure are refusals with no alias or account switch. A pre-planted password without setter inbox proof remains unusable.
3. Two independent database connections race P versus Q for the same personal email/subject, and explicit linking versus ordinary first login. One owner wins; the loser remains unchanged. Verify unique constraints, no mixed canonical user, one committed operation/audit and no money/referral movement. Do not use an in-memory lock fixture as this evidence.
4. Spend/consume an intent once, lose the HTTP response, reload and obtain the same owner-bound result. Repeat callbacks/confirmations create nothing twice. Crash between alias/witness/audit/result writes rolls back. An unknown provider outcome never produces a local success or an automatic replay of a consumed token.
5. Start a ceremony, then sign out, revoke that session, revoke others, suspend/unsuspend, or switch account before completion. Its pending proof is refused. Cookie renewal preserves session binding but extends neither proof time nor interactive authentication time. Another alias/session cannot adopt the pending result.
6. P links a usable personal login, verifies a new employer with the authenticated in-portal receipt, and keeps history. Old-company queue/preview/claim/accept/review links, notifications/Slack and availability no longer grant access. Current-company actions still require current employment proof. An ended work-email login/passkey never restores the former employer; a recycled inbox never enters P's private record. A stale employment version cannot move or revive it.
7. P enters a gap with its personal login, sees aggregate private history and the seeker side, but has no referrer actions or new delivery. Without a usable personal login, gap creation refuses before mutation. Old employment step-up proofs/cookies/passkeys cannot restore powers. Returning to a job requires new in-portal proof.
8. While owner policy is unresolved, a source with old-employer allocated/claimed/accepted work or an active document grant receives `active_referrals_require_policy`; profile, aliases, allocation, delivery, document grants, deadlines and every keyed ledger row remain unchanged. Once answered, extend this exact matrix with the recorded disposition before employer release. Never interpret an unresolved case as a refund, transfer, retained document grant or silent close.
9. Linked aliases cannot request their current employer across any directory domain/subdomain. Unverified/historical domains do not become current proof. Existing request replays still return the original request without an extra debit. Blocks and pre-acceptance name/document protection hold throughout.
10. Founder-protection fixtures cover direct, sibling and verified-alias paths, conflicting credentials and global revocation without any remove/demote/lockout. Use synthetic fixtures and the existing admin identity helper; no real founder session/data.
11. Find on both app/discovery frames prompts only the proven work-email-only person, preserves query/company/job and remains optional. Dismissal is session scoped; linking completion removes it. Settings/record sheets, source reauth, expired/error/offline/recovery and focus return work at 1280/390 and the 320x568 mobile constraint. Account menu/Sign out remain reachable.
12. With both creation flags off, existing entry/UI/method behavior is unchanged. After a successful local link/retirement, switching creation off does not erase ownership, re-enable an ended credential or abandon a pending committed result.

**D-433 journeys:** a referrer with one claimed, one accepted-not-Referred and one Referred request at company A, one active grant, one live post and one pending review email moves to company B (and separately enters a gap). Prove: the claimed and accepted asks reach another A referrer and never the leaver; the accepted ask's documents are no longer readable by the leaver; the Referred request stays in the private record with its grant revoked; the post is closed; the pending email is not sent; the seeker's wallet and ledger are unchanged; one seeker notice per request and one leaver summary. Replay of the same operation changes nothing more.

## Verification and done

Run the new journey once after its coherent implementation, the affected existing personal-link/queue/own-employer/password/step-up controls, and required CI on the exact composed head. Capture actual pixels in a clean browser and inspect them. Record separate app/API/expected SHAs, seed class, real versus simulated auth, command/run links and matrix outcomes here; no private data, credentials, tokens or raw internal logs. No green claim for unexercised cells.

Real WorkOS Google-method and password/inbox capability acceptance is a separate explicit release prerequisite. If unavailable, identify the exact gap and leave release unverified; a missing local database is not a task-wide block. Reuse existing approved test accounts/routes where they can prove a path; never obtain demo secrets from another session, create an administrator demo or request provider settings as a workaround.

Commit/push `test(identity): prove referrer continuity on real MySQL`; update this Status. Protected auto-merge only; both feature switches remain off. QA completion is not production activation or an owner answer.

## Build-ahead dependency handoff (December 1, 2026)

- Inspected main `78774b8a17568ef5a63bc1fe8616acb1b040a3a6` from claim `d0642270e`. No continuity contract, linking/employment service, composed route or continuity UI exists on that head. Published contracts tip `def72bcbc` contains claim/takeover markers only, not `shared/referrerContinuity.ts` or the exact persistence blueprint required before migration/storage.
- Published dependency carriers are documentation-only: [storage #1821](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1821) at `57646001e`, [linking #1824](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1824) at `82c6c12ac`, [employment #1825](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1825) at `e7ceca048`, [UI #1826](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1826) at `6d528b61a`, and [Find #1833](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1833) at `5c302dc86`. Their file lists contain no implementation to compose. No dependency branch is imported or edited by this QA handoff.
- Resume against the published exact contracts/blueprint, verified migration and matching models, real route/provider-injection boundary, and actual Settings/record/Find UI. Then implement both owned e2e files and exercise the entire matrix above; simulated provider attestations must remain explicitly labelled. Do not guess interfaces, add fake successful journeys, narrow collection/assertions, or treat a docs-only dependency PR as a built feature.
- This is unfinished dependency work under D-315/D-407, not a task-wide block or QA completion. No real-MySQL journey, race, provider/inbox ceremony, browser capture or production acceptance has run. Both creation switches retain their release holds; the unresolved old-work policy retains its refusal requirement. Keep this carrier draft and report `review`, not `blocked` or `green`.

## Status

D-057-referrer-continuity.qa: registered — GPT-6.1 Sol · 1d65 — 2026-12-01 — composed journeys, concurrency, provider capability and captures remain unverified; no tests run by registration.
- 2026-12-01 — Claude Code · cb1d — re-synced to D-433 (owner's old-company disposition); docs only.
- D-057-referrer-continuity.qa: in progress — GPT-6.1 Sol · c247 — 2026-12-01 — branch `agent/queue/d057-continuity-qa`; published dependency evidence recorded above; composed journeys, real-MySQL races, provider capability and captures remain unverified.
- D-057-referrer-continuity.qa: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 7c02 — 2026-12-18 — branch agent/queue/d057-continuity-qa. First composed real-MySQL slice in `e2e/referrer-continuity.e2e.ts` + `e2e/fixtures/referrerContinuity.ts`: personal password link keeps one canonical person/user/openId, alias/owner/audit rows, wallet/ledger unchanged, idempotent committed replay, `resolveLoginIdentity` resolves to the same user; wrong reset token, revoked session chain and closed switch refuse with no identity mutation. Simulated WorkOS/password client and mail capture at the dependency boundary; local `skipwait` MySQL, 2/2 pass (evidence `design/goal-ui/captures/d057-continuity/qa/PROOF.md`); cleanup leaves zero fixture rows. Remaining matrix cells (Google/callback, two-connection races, response-loss/crash, employment move/gap/policy, own-employer, founder protection, Find/UI 1280/390/320 browser, D-433 hand-back, captures) are unverified; no completion, release or production claim.
