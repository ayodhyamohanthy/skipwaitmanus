# D-057 referrer continuity: execution split, not a shipped feature

> Read `docs/BRIEF.md` first. This packet implements the approved planning assignment; source work requires each child's own normal picker claim.

| Field | Value |
|---|---|
| Parent | `D-057-referrer-continuity`, §3b |
| Planning branch/session | `agent/architect/d057-referrer-continuity`, GPT-6.1 Sol · 1d65 |
| Risk | Tier 1 implementation family; this change is docs/registry only |
| Audited main | `00eb6acb5f94d4dba933c7c726c10b7334ac7296`, November 30, decisions through D-424 |
| Prior outcome | `afbf01948` was claim-only, no published packet/PR; official takeover `f4d37a32c` preserves it |
| Goal / loop | Preserve referrer participation and private progress through job changes; L4 employee request-inbox and L6 saved progress |

## 1. Outcome and authority

A person proves a personal email/password or Google login inside the portal, then keeps the same private record after a new work-email code or a gap. A personal session shows the record/seeker side, not company-referrer powers. The omitted Find nudge offers that real linking flow before work-email-only users job-hunt. Planning completes only the packet/queue split below: no source claim, SQL, implementation, migration, provider call, recipient email or activation is created by registration.

Binding owner text:

- **D-057:** "from inside the portal a signed-in referrer can add a personal login ... to the same account, proven at the time of linking"; "the old company's access ends, and the record carries over"; during a gap, "with referrer features off until a current work email is verified"; "the record stays private". Linking never merges people with separate credits, requests or referrals.
- **D-245:** a personal-login session proves its current work email in that same account/session; standalone code login is not an in-session step-up.
- **D-398:** a chosen screen name stays with its person; old links reach them or nobody, never a new owner.
- **D-400:** no route, script, job, alias or administrator may suspend, demote, merge away or lock out the founder; use the existing fixed admin-identity helper, never another definition.
- **D-406/D-408:** personal link/code, password/social and work-email-bound passkeys keep their approved boundaries. No personal method on referrer-facing sign-in.
- **D-414/D-415:** own-employer privacy covers the canonical person, every company directory domain and subdomains; the Find nudge follows real continuity, not an unbuilt settings link.
- **D-200/D-223/D-309/D-370:** file-owned pieces, normal claims, output dependencies only, protected PR auto-merge on exact green required CI. No model or independent-review dependency; shared filenames alone do not stop isolated development.
- **D-421/D-422:** the mobile switches remain off with their comparison/phone acceptance; Group work remains parked. Neither decision releases continuity by implication.

## 2. Current source audit

Find symbols before relying on drifting line numbers. Inspected source, not runtime acceptance:

| Boundary | Current evidence and implication |
|---|---|
| Canonical identity | `drizzle/schema.ts:5-31,59-73`: one unique primary email anchor and exact provider/subject/openId aliases; identity audits are not single-use source/session proofs. `users.canonicalPersonId` is not unique. Ambiguous canonical users must be refused, never consolidated. |
| Login resolution | `server/db.ts:169-270`, `resolveLoginIdentity`: exact subject first; a new verified email otherwise allocates/locks its primary-email person. Additional-email ownership must be unique across ordinary login and explicit linking to avoid split people. |
| Provider completion | `server/_core/workosSession.ts:60-85`, `completeWorkosLogin`: resolves before `beforeSession`, then mints cookies. Do not use it to attach a target credential to a logged-in source. |
| Google/password proof | `workosAuth.ts:294-329,355-425` has ordinary login state/callback; `passwordWorkosClient.ts:18-25` has email-only create/reset; `passwordWitness.ts:18-60` records setter inbox proof. A dedicated linking purpose must preserve the source session and commit a matching witness atomically. |
| Work-email enrollment | `privateReferralRoutes.ts:695-769`, `workEmailOtp.ts:193-205`, `db.ts:1713-1780`: authenticated in-portal receipt/profile upsert and recoverable delivery exist, but do not form a complete session/version-bound move/alias/history transition. Existing alternative enrollment callers must use the same new guard after activation. |
| Employment/session proof | `profiles` at `schema.ts:75-84`, `getVerifiedWorkEmailAccess` at `db.ts:1344-1347`; D-245 checks profile domain/time. Current code-session, future work-passkey and ended-credential behavior must consume one explicit employment/version boundary, not alias ownership alone. |
| History | `db.ts:1352-1370,1427-1444`: impact requires work access; the broad summary also ensures a wallet. New private gap history must be read-only aggregates for the same canonical user, not a relaxation of active inbox, document or conversation access. |
| Links and privacy | `db.ts:1471-1504` retains chosen names and checks current profile at public resolution; `ownEmployerGuard.ts:45-69` reads current verified profiles across aliases. Historical employment must not be projected as current. |
| UI | `goal/settings/AccountSection.tsx:9-40` has verification/sessions/deletion, not linking or gap controls; `GoalReferrerImpact.tsx:45-97` gates the record; `GoalResetPassword.tsx:21-24` reads ordinary reset tokens. Reuse goal primitives with a distinct linking-fragment branch. |
| Find | `components/goal/nav.ts:9-19`, `GoalAppShell.tsx:28-54`, `Explore.tsx:53-79`; `/jobs` instead uses `JobExplorer.tsx:3-6` and `DiscoveryFrame.tsx:14-31`. A single shared nudge implementation needs both actual mounts. |
| Sign-out | `routers.ts:22`, `accountSessions.ts:66-95` and OTP/WorkOS logout are separate entry points. Sensitive pending proof must follow actual scoped/global revocation, not merely a cleared browser cookie. |

Primary provider evidence: [WorkOS identity linking](https://workos.com/docs/authkit/identity-linking), [authentication API](https://workos.com/docs/reference/authkit/authentication), and the pinned [Node v10.12.0 response](https://github.com/workos/workos-node/blob/v10.12.0/src/user-management/interfaces/authentication-response.interface.ts)/[serializer](https://github.com/workos/workos-node/blob/v10.12.0/src/user-management/serializers/authentication-response.serializer.ts). Exact `GoogleOAuth` method plus verified email is required; an absent optional method is not proof. A WorkOS profile lookup is not a password-setter witness. No SDK/provider call or inbox acceptance was exercised by this planning audit.

## 3. Decided technical boundaries under D-200

1. **Separate proof from attachment.** A ten-minute durable intent binds the active/fresh source canonical user/person, selected session digest, purpose/method, target, source revocation and expected employment version. Proof acquisition never resolves another local person or installs its session. Same-source finalization commits ownership, alias/witness/audit and one recoverable result atomically.
2. **One email owner.** Introduce a unique verified-email ownership boundary consumed by ordinary first-subject resolution and explicit linking. Preserve exact-subject precedence and unverified isolation. Another person, another canonical user or an apparently empty account is refusal/private review, never transfer, freeze or merge. Existing primary-email fields remain historical compatibility, not a competing additional-email allocator.
3. **Migration before models/runtime.** Contracts lock the exact blueprint before the additive migration. Required storage: unique email owners, durable source-bound intents/proof/result receipts, append-only employment events/version and additive alias retirement metadata. Existing audits are not authorization state. The migration child reserves the next free number and verifies real MySQL replay plus production checksum/schema before dependent code lands; none is reserved here.
4. **Current employment is not login ownership.** A new work-email receipt attaches the new work alias to the same canonical user while changing current employment atomically. Ended credentials never restore a previous company/gap. Private history remains read-only; company actions, D-245 proofs, work passkeys, links, allocation and delivery use current employment/version. Retirement/ownership and recovery survive switch rollback.
5. **Two independent creation switches, both initially false.** `REFERRER_CONTINUITY_ENABLED` for personal linking/private record/Find; `REFERRER_EMPLOYMENT_CHANGE_ENABLED` for move/gap creation. The personal release does not turn on employer mutation. No env key, dependency or provider/dashboard setting is planned. Use the existing OAuth callback URI with purpose dispatch, not a new allowlist setting.
6. **One integration owner.** New linking and employment services can build independently after storage; only integration changes existing DB/auth/session/enrollment/delivery boundaries. It mounts real APIs after both services exist, never stubs/no-ops. The UI/Find/QA/release chain consumes that composed result.
7. **No hidden policy default.** Unsettled old-work cases refuse before mutation and hold only employer/gap release; personal linking/history/Find proceed. Exact owner questions and recommendations are in the employer-release packet. This registration neither answers them nor claims a partial feature complete.

## 4. Runnable child rows: append in this exact order

Each has its own packet, lane and `agent/queue/d057-continuity-<suffix>` branch; all use shared §3b row `D-057-referrer-continuity`, epic `D-057`, Tier 1 and D-424 sync. Status goes in its own packet. Existing queue rows/order/claims are preserved.

| Suffix / packet | Output dependencies | File-owned outcome | Initial state |
|---|---|---|---|
| [contracts](D-057-referrer-continuity-contracts.md) | parent planning, D-057-session-gate | shared schemas, off switches and exact persistence blueprint | todo |
| [migration](D-057-referrer-continuity-migration.md) | contracts | additive SQL, real-MySQL replay and production checksum/schema acceptance | todo |
| [storage](D-057-referrer-continuity-storage.md) | migration | matching models/reconcile and scoped ownership/intent readers | todo |
| [linking](D-057-referrer-continuity-linking.md) | storage | password/Google proof and atomic alias attachment services | todo |
| [employment](D-057-referrer-continuity-employment.md) | storage | versioned move/gap service, ended-credential guard and pure private history | todo |
| [integration](D-057-referrer-continuity-integration.md) | linking, employment | single existing-flow resolver/auth/enrollment/access/delivery cutover and mounted API | todo |
| [ui](D-057-referrer-continuity-ui.md) | integration | Settings, private record and purpose-bound password UI | todo |
| [find](D-057-referrer-continuity-find.md) | ui | real personal-login nudge on both existing discovery frames | todo |
| [qa](D-057-referrer-continuity-qa.md) | find | composed real-MySQL identity/race/privacy and browser matrix | todo |
| [release](D-057-referrer-continuity-release.md) | qa | personal linking/private record/Find activation and exact live proof | todo |
| [employment-release](D-057-referrer-continuity-employment-release.md) | release | owner-approved old-work disposition, employer/gap activation and exact live proof | owner |

No edge is added solely for a shared filename. Registration creates no source branch/claim and inherits no PASS from another row. `DEVICE-SIGNIN-referrer-passkeys` remains its own implementation; the audit saw PR #1754 with takeover `bd38925bc`, GPT-6.1 Sol · a7dd, and owner-present seeker release #1755. Integrate the actual current output, never duplicate or unpark it. Existing password, founder, own-employer, review-delivery, shell and automated-bug repairs retain their scope/holders. Group rows remain parked under D-422.

## 5. Owner question: old-employer work, not whether continuity is approved

The exact allocation/claim/accepted-work, document/conversation, credit/redelivery/notice and old-post/pending-notification disposition is not settled by D-057. Preserve every existing row/ledger/grant while unanswered; do not infer a refund or continued former-company privilege from "keep my record". The [employment-release packet](D-057-referrer-continuity-employment-release.md) owns the single question, rated recommendation and release condition. Only that row starts at `owner`; the other ten build through normal claims with switches off.

## 6. Verification, observability and definition of done

Implementation children write consumer-visible regressions first: verified proof/collision, cross-user/session denial, unique ownership under real DB contention, source revocation/suspension/founder protection, response-loss recovery, current employer and all-domain privacy, no old credential resurrection, chosen-name permanence and no money/document policy side effect. Tests cannot be source-text/default/echo assertions. Each child has exact commands and acceptance; no weakened existing tests. Runtime requires the repository gate and exact required CI. No independent-review/model gate.

Read-only aggregate history has no wallet creation, request IDs, seeker identity/files, DMs, ratings or public score. Metrics are private count-only link-start/proved/committed/denied, method-specific completion, recovery/conflict, move/gap refusal and Find acted/dismissed counts; use existing consent-respecting activity rails with closed reasons and no raw address, credential, query, fragment or provider payload. No production funnel baseline was read; no conversion gain is claimed. L4/L6 success is retained same-person participation and less lost progress; annoyance is repeated nudge/confusing conflict/re-auth failure.

UI reference lock is the existing goal Settings/step-up flow and `DESIGN.md`; one black action and one mobile step, not a redesign. Browser proof at 1280/390 plus the 320x568/390x664 constraint is mandatory for changed UI. Local provider doubles must be labeled simulated; real inbox/Google capability, canonical separate web/API SHAs, readiness/active revision and the 24-hour Sentry watch remain release evidence, not a fixture claim. Rollback stops new operations but retains proven ownership, retired-credential denial and recoverable results.

This planning row is done when all eleven packet-backed rows are registered, preserved queue content/order and dependency acyclicity are proven with the real validator, docs/links agree, and its protected PR has exact green required CI. The product stays unimplemented/unverified until child proof and releases exist. No runtime tests, migration or UI screenshots are claimed for a docs-only plan.

## 7. Recommendation quality and stop conditions

Architecture 9/10, not rounded up. Strongest counterargument: extra durable state and a coordinated resolver cutover increase migration/integration risk. The unique owner constraint, one integration owner, source-bound receipts, real MySQL races and independent creation switches address that risk. Missing for 10/10: the owner's exact old-work policy and observed provider/composed/production proof. Do not wait on one model, reuse an old review or pass a fixture off as that evidence.

A changed authoritative decision or provider capability pauses only its affected operation; update the exact contract/packet through normal routing. A missing local package/database/browser is a session issue under D-407, not a fabricated global block. Never make an owner call, merge people, alter money/legal/login rules, bypass CI or overwrite another writer to complete a packet.

## Status

D-057-referrer-continuity: planning-only landing handoff — GPT-6.1 Sol · a977 — 2026-12-01 — [PR #1812](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1812); real 506-row validator, preservation/order and packet links pass; scripts rerun: 105 files passed/1 failed, 2,435 tests passed/1 failed/1 skipped; isolated classifier: 53 passed/1 failed (400-commit fixture, unchanged 20 s timeout; local infrastructure limitation, not a global task block); exact-head required CI pending; runtime acceptance unverified.
