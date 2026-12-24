# REFER-concerns: answer referrers' fears where they decide (D-511)

**The owner, Dec 10 2026:** "most are getting scared to sign in because their employer will terminate for referring unknown guys ... this is our main blocker", and "i want to answer the concerns of referrers". Read `docs/TRUST.md` first: which fears are true, and the one rule, "never tell a person their fear is a myth when part of it is true".

Three rows, each at the moment the fear stops a referrer:

1. **`REFER-door`** (packet `docs/plans/LANDING-link-first.md` §2): before any work email, the policy question (No is told to pass), Accept and Pass to press, and the five employer-rules points.
2. **`REFER-fears-signin`** (Tier 1, sign-in surface; copy and layout only): the work-email step (`GoalReferrerCodeForm.tsx`, `GoalOtpSignIn.tsx`, `GoalVerify.tsx`) shows, beside the field and before the code is sent:
   - "What your employer sees: nothing from us. We send one code to this address and never contact your employer."
   - "Seekers never see your name or work email."
   - The five points of `shared/employerRulesCopy.ts` as marks, each with one line when pressed.

   Everything else on the page stays as it is: the work-email code only, never personal email, social or password (D-030), and no new step before the code.
3. **`REFER-honest-vouch`** (Tier 1, acceptance): when a referrer accepts, they choose one of two:
   - "I know their work";
   - "Profile match: I haven't worked with them".

   The choice is stored with the acceptance and goes to the referral packet as the honest answer to the employer form's "How do you know this person?". It is never shown to other referrers and never ranks or scores anyone. It is the real answer to the policy fear, because honesty becomes the default (`docs/TRUST.md` open item 2; `docs/GROWTH_STRATEGY.md` move 7). It extends `VOUCH-evidence` and does not replace it.

**Measure (D-457).** Record field-free, consent-gated counts for:
- `/refer` policy answers (yes, unsure, no);
- work-email sign-ins started and finished from the door;
- vouch choices, only after a confirmed new acceptance; retries and replays add no count.

Review at 200 answers. Referring stays free, so no revenue moves.

**Never.** Name an employer. Say an employee is safe from their employer's rules. Call a policy a myth. Pressure a referrer with guilt, streaks, rankings or "requests are waiting".

## REFER-honest-vouch implementation contract

**Moment and 10/10 target.** An employee deciding whether to accept wants an honest answer for their employer's form without being pushed to vouch for work they do not know. Preserve autonomy and protect their standing at work (`docs/TRUST.md`, sources): neither choice is preselected or inferred. Every new acceptance starts unanswered, alongside the existing `FIRSTVISIT-accept-confirm` step and `ethicsConfirmed` confirmation. Keyboard and screen-reader users, desktop and phone users, and every supported language get the same explicit choice. Loading, empty, error, offline and conflict states never claim the answer was saved; a retry preserves the current choice, while another request or new acceptance starts unselected.

### Migration first; retain the same task

- The migration is `drizzle/deploy/0148_referral_acceptance_vouch.sql`. The [coordination record](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7603522092) first reserved 0147 against main `3cd3bbc77`, but `ALERTS-migration` (#2483) landed `0147_seeker_job_alerts.sql` on December 11. The takeover therefore moved this migration to 0148, the next free number on main `30b31ee51`; no open pull request adds a deploy migration at 0148.
- Add only nullable `referralTransitionEvents.vouchBasis VARCHAR(32) DEFAULT NULL`, without backfill or rewriting existing events. The application admits exactly `known_work` ("I know their work") or `profile_match` ("Profile match: I haven't worked with them"). Legacy null means unanswered, never a guessed choice. Guard compatible replay and refuse incompatible column definitions without repair. Rollback retains the column and every recorded answer.
- `agent/queue/refer-honest-vouch` is the migration-only checkpoint: SQL, real-MySQL proof in `e2e/referral-vouch-migration.e2e.ts`, and these coordinating docs. No Drizzle model, readiness declaration, runtime read/write or UI lands here. Required migration proof covers apply-twice, populated legacy preservation, both answer values, compatible replay and drift refusal; all proof is pending.
- Exact production pipeline application, checksum, schema readback and canonical readiness proof must precede schema consumers. Then the same `REFER-honest-vouch` row continues on fresh carrier `agent/queue/refer-honest-vouch-runtime`, including matching `drizzle/schema.ts` and SELECT-only `server/schemaReconcile.ts` declarations. The row stays `todo`: the original branch's merged migration PR cannot complete the feature (D-373 (6)). No child task or claim is created. Checked through D-512: its billing-host ruling does not affect this scope; D-511 remains the product authority, with D-370/D-223 governing bounded implementation.

### Acceptance, replay and privacy

- Validate the shared `vouchBasis` contract at API and store boundaries for a genuinely new acceptance. Persist the answer atomically on the existing `pending → approved` transition event, action `approve` or `review`, with its accepting account, operation key and revision. Never overload `referrerMessage` or `referenceId`. Pass/decline, deadline extension and Mark as referred require no vouch answer and remain usable.
- Idempotent replay returns the original stored answer without overwriting it, inserting another event or repeating side effects. A different answer returns 409, never a success claiming the new choice was saved. Legacy null is not filled by replay. Conflict and uncertain-response recovery reread the authorized acceptance before reporting success.
- A genuine-acceptance lookup must match `fromStatus = pending`, `resultingStatus = approved` and action `approve`/`review` in the current acceptance epoch for the accepting account. Exclude `approved → approved` deadline-extension events; do not borrow another employee's or a previous acceptance's answer.
- Project only to the authorized accepting account's private accepted view and referral packet, through explicit `server/referrerAskView.ts` and shared-packet allowlists. Preserve current status, block, work-email/session and document-access checks, including revocation after step-back/lapse. No answer in seeker views, queue/previews, other referrers' views, rankings or scores. D-019(e), D-038, charging/refund rules and sign-in stay unchanged.
- Consent-gated, field-free choice counts increment only after the server confirms a new committed acceptance (`replayed: false`), never on selection, failed requests, conflicts or duplicates. No account, request, company, operation or other identifying analytics fields.

### Full-flow wiring and required proof

| Existing path | Required runtime work on the fresh carrier |
|---|---|
| `client/src/pages/MyCompanyInbox.tsx`, `client/src/components/goal/GoalDecisionBar.tsx` | Button and keyboard acceptance open confirmation with an unselected answer; preserve ethics confirmation and Pass. |
| `client/src/pages/conversation/ReferrerConversation.tsx`, `client/src/pages/ReferralConversation.tsx`, `client/src/lib/threadApi.ts` | Carry the typed answer through actual conversation callbacks, request bodies, validated reads and accepting-account packet projection. |
| `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx` | The actual email-review acceptance carries the same explicit answer through the existing review-link endpoint and work-email step-up; declining remains independent. |
| `server/privateReferralRoutes.ts`, `server/db.ts`, `server/referrerAskView.ts`, `shared/referralVouch.ts` | Validate every acceptance entry, commit once, compare replay answers and allowlist private reads. |
| `shared/referralPacket.ts`, `client/src/components/referrer/ReferralPacket.tsx` | Feed the accepting account's honest answer to "How do you know this person?" without inventing a legacy answer or bypassing the packet's existing release/access gates. |

Named regressions in the row's `owns` must cover both choices across inbox, conversation and email review; missing/invalid answers on new acceptance; same-answer replay, conflicting-answer 409, legacy null, transaction rollback and concurrent acceptance; an extension after acceptance; cross-account/seeker/queue exclusion, revoked access and no duplicate counts. Preserve decline/extend/Mark as referred and money/privacy/sign-in pins. Runtime typecheck, focused suites, build, exact required CI, signed-in desktop/phone journeys with 1280/390 captures and canonical release proof remain owed. Migration proof alone is not feature acceptance.

## Status

- `REFER-fears-signin`: takeover — ZCode · 0374 — 2026-12-16 — branch agent/queue/refer-fears-signin — salvaged DeepSeek V4.1 Flash · adff uncommitted work (D-520 (3)): `ReferrerFears` lines and five marks mounted in GoalReferrerCodeForm, GoalOtpSignIn and GoalVerify; sign-in-finish telemetry after a verified code. Focused tests 65/65 and typecheck pass; required CI, captures and live proof remain unverified.
- `REFER-honest-vouch`: **landed and live** — Claude Code · db76 — 2026-12-11. PR #2504 merged as `46d0782cd` on green required CI; Deploy API run 48736254711 and Deploy Web run 48736254743 put both on `46d0782cd` (`/api/health/ready` ready, schema reconciled). Live referrer journey run 48739034786 passed every step at 1280/390/320: the accept step asks “How do you know this person?” with neither answer preselected beside the official-process tick, Accept stays disabled until both, and the accepted view shows “I know their work · only you see this answer.” The live QA acceptance scripts answer with a profile match, the demo referrer's only honest answer. Remaining: the D-457 counts are reviewed at 200 answers.
- Earlier: built, pull request open — Claude Code · db76 — 2026-12-11 — branch agent/queue/refer-honest-vouch-runtime. Every accept path (queue, conversation, email review link, claimed `/referrer?request=` review) now asks “How do you know this person?” with neither answer preselected, beside the unchanged official-process tick; the server refuses a missing or unknown answer before any state change and stores it on the genuine acceptance event. Same-answer replay returns the stored answer; a different answer is 409 `vouch_conflict`; legacy acceptances stay unanswered. Only the accepting account sees its answer (its conversation, and the packet once `REFERRAL_PACKET_ENABLED` is on). Counts are field-free, consent-gated and fire once per confirmed new acceptance. A conflict or lost response rereads the authorized acceptance before any success; a failed attempt keeps the choice. A page from before the question (cached, or between the API and Pages deploys) gets a refusal that says to reload. `GoalDecisionBar` is not mounted on any page, so it needs no change. Proof so far: typecheck, focused server/shared/client suites, e2e journeys updated (the mobile journey captures the step at 390 and 320). Still owed: exact required CI, deploy, and the live referrer journey at 1280/390. Production applied `0148_referral_acceptance_vouch.sql` in Deploy API run 48720042461 (migrate-db: "apply 0148_referral_acceptance_vouch.sql", "migration gate passed: 1 applied"), and canonical `/api/health/ready` answered `ready` on `c11f89dc9`; runtime consumers start here.
- Earlier: migration ready for review — Claude Code · db76 (takeover from the quiet GPT-6.1 Sol · dea9 claim) — 2026-12-11. `agent/queue/refer-honest-vouch` carries only `0148_referral_acceptance_vouch.sql` (moved from 0147, which `ALERTS-migration` took) and `e2e/referral-vouch-migration.e2e.ts`. The proof passed 9/9 locally on a fresh CI-prepared MySQL 8.0.46 base:
  - apply twice;
  - populated legacy history kept, with every old event still unanswered;
  - both answers stored;
  - a compatible earlier column kept;
  - six incompatible definitions refused with `ER_DUP_FIELDNAME` and left unchanged.
  The registry stays `todo`. Still unverified: production apply, checksum and readiness, then runtime on fresh `agent/queue/refer-honest-vouch-runtime`, acceptance and release.
- Earlier: migration building — GPT-6.1 Sol · dea9 — 2026-12-11 — 0147 reserved (superseded by the line above).
