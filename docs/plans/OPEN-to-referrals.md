# OPEN-to-referrals: referrers find opted-in candidates for their own company's open roles (D-425)

Owner, Dec 1 2026 (D-425). A seeker who chooses to can be found by verified employees at the companies they pick. A referrer sees anonymous cards for their own company only, taps "Interested" for one of their company's open roles, and the seeker decides. Nothing is visible without the seeker's yes, nobody at the seeker's current employer ever sees them, and messaging opens under today's rule.

**Released by `OPEN-release` (D-425 as amended by D-497, Dec 18 2026):** `OPEN_TO_REFERRALS_ENABLED = true` (setting it `false` is the one-line rollback). The pilot allowlist is retired: `OPEN_REFERRAL_PILOT_COMPANIES` stays empty and an empty list admits every **listed** company. Proof and captures: [OPEN-release proof](#open-release-proof--december-18-2026) and `design/goal-ui/captures/open-to-referrals/`.

Why: the owner's growth question ("referrers can see all candidate profiles ... Interested in you / Pending / Shortlisted / Closed", "hrs are the bottlenecks now", "we would be democraticing candidate profiles"). Referrers get a reason to come back (pull, not only push, D-087), and every referral that comes out of it is tied to a real open role at that company, which is what HR acts on. The open, everyone-sees-everyone form was not adopted: it breaks "Your name and resume stay private until they accept" (D-019 (e)), exposes employed seekers to their own colleagues (the leak the own-employer guard exists to stop, D-414 (3), D-415 (2)), floods the scarce side with unsolicited messages (D-087, the DM referrer gate) and reads as outside recruiting at strict employers (D-323).

## Rules every row keeps

1. **Consent is its own.** A seeker opts in explicitly, at the moment after a request is sent ("Let other verified employees at <Company> find you too?") or from settings. Never pre-ticked, never inferred from the employer talent consent (`talentDiscoveryConsents` is for employers; this consent is for referrers at chosen companies). Versioned like that table; revocable at any time, effective at once.
2. **Targets.** The seeker picks up to 5 directory companies and, per company, up to 10 open roles from that company's job list (`catalogJobs`). Discovered (non-directory) companies have no referrers yet and are not targets.
3. **Never the own employer.** A card is never shown to any verified employee of a company that matches a verified work email on any account of the seeker's canonical person (the own-employer guard's person reads, `server/ownEmployerGuard.ts`, `shared/ownEmployer.ts`), at opt-in and again at every read. Blocked pairs never see each other (`server/blockedPairs.ts`).
4. **Anonymous card, fixed fields.** Job function, a level band, region or remote preference, and the target role at the referrer's company. No name, photo, resume, school, employer, free text or link. A card is shown only when at least 3 opted-in seekers at that company share its visible fields; otherwise it shows function and level band only (k = 3, changeable). The seeker sees an exact preview before opting in.
5. **Referrer scope.** Only a verified referrer (`isVerifiedReferrer`) sees cards, only for their own verified company, only while their work email is verified.
6. **Interest is role-tied and capped.** "Interested" requires picking one open role at the referrer's own company. At most 5 interests per referrer per ISO week (changeable, the D-087 link-cap pattern); at most one open interest per referrer-seeker pair.
7. **The seeker decides.** An interest appears in the seeker's **Interested in you** tab with one email (D-060: at most one such email per person per day, preferences respected). Accept turns it into a normal referral request to that referrer for that role through the existing creator and the D-050 personal-link routing; decline is silent to the referrer ("Closed"); no answer in 14 days closes it quietly.
8. **Money unchanged.** The request costs what any request costs under the banded spend (included at that level, then the free monthly allowance, then purchased; D-219), shown before Accept (`GET /api/company-referrals/quote`), charged once at first visibility (D-034), which is at once because the interested referrer can see it. Every decline keeps its charge spent (D-147). No new price. Open question for the owner below.
9. **Messaging unchanged.** Messaging opens only when that referrer accepts the resulting request (the existing DM referrer gate, `server/dmReferrerGate.ts`).
10. **Tabs.** The seeker's requests read as **Interested in you · Pending · Shortlisted · Closed**: Interested in you = open interests; Pending = sent requests waiting on a referrer; Shortlisted = a referrer accepted; Closed = referred, declined, withdrawn or closed.
11. **No paid placement.** Nobody buys visibility, order or interest in this pool (D-006, D-040).
12. **Switch and rollback.** Released by `OPEN-release` (D-497): `OPEN_TO_REFERRALS_ENABLED = true` in `shared/openToReferrals.ts`, with `false` as the one-line rollback. The D-425 pilot allowlist is retired: `OPEN_REFERRAL_PILOT_COMPANIES` is empty and every consumer treats an empty list as every listed company. Off means 404 and no UI anywhere; the hourly `open-referrals-sweep` job does nothing while off.

## The test (watching after release, D-497)

D-497 (Dec 9 2026) drops the two-week pilot at named companies and the second word to widen: the feature is on for every listed company once its sandbox QA and captures pass (met by `OPEN-release`, Dec 18 2026). The pass numbers are watched after release, not waited for: opt-in after a sent request at least 30%; opted-in seekers who receive an "Interested" at least 20%; of those, at least half accepted by the referrer faster than ordinary requests' median; referrer weekly activity up against the two weeks before. Kill at once on any privacy complaint, or if opt-out after an interest exceeds 10%, by setting `OPEN_TO_REFERRALS_ENABLED = false`. Below the pass bar, the numbers go to the owner; no date or watch period holds the release (D-497).

## Rows (each lands alone on green required CI; switch off until OPEN-release)

| Row | Tier | Depends on | Owns |
|---|---|---|---|
| OPEN-contracts | 1 | | `shared/openToReferrals.ts`, `shared/openToReferrals.test.ts` |
| OPEN-migration | 1 | OPEN-contracts | `drizzle/deploy/0131_open_to_referrals.sql`, `e2e/open-referrals-migration.e2e.ts`, `e2e/open-referrals-migration.fixture.ts`, `e2e/open-referrals-migration.metadata.ts` |
| OPEN-schema | 1 | OPEN-migration | `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/openToReferralsSchema.test.ts` |
| OPEN-seeker-optin | 1 | OPEN-schema | `server/openToReferralsStore.ts`, `server/openToReferralsSeekerRoutes.ts`, `client/src/components/requests/OpenToReferralsPrompt.tsx`, `client/src/pages/explore/useAskComposer.tsx` (mount only), their tests |
| OPEN-referrer-cards | 1 | OPEN-schema | `server/openToReferralsCards.ts`, `server/openToReferralsReferrerRoutes.ts`, `client/src/components/referrer-home/OpenCandidates.tsx`, `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx` (mount only), their tests |
| OPEN-interest-inbox | 1 | OPEN-seeker-optin, OPEN-referrer-cards | `server/openToReferralsInterest.ts`, `client/src/components/requests/InterestedInYou.tsx`, `client/src/pages/MyRequests.tsx` (tabs), their tests |
| OPEN-metrics | 2 | OPEN-schema | `shared/openToReferralsMetrics.ts`, `shared/openToReferralsMetrics.test.ts`, `server/openToReferralsMetrics.ts`, `server/openToReferralsMetrics.test.ts`; admin route/panel scope added before later integration |
| OPEN-release | 1 | all above | `shared/openToReferrals.ts` (switch and allowlist only), captures under `design/goal-ui/captures/open-to-referrals/` |

Contracts first (AGENTS.md "Lock contracts before logic"): the contracts row writes the Zod schemas, exact DDL blueprint (consents, targets, interests; unique open pair; transactional weekly cap), card fields and event names. The additive migration has no backfill and is accepted before schema-dependent code. Routes use verified identity, ownership predicates, rate limits, strict private responses and cross-user tests. The referrer service/store adapter must revalidate privacy inputs transactionally; external block and work-email writers do not share an OPEN mutex, so safe locking/gap reads and real-MySQL concurrency proof are mandatory. Register routes in `server/_core/index.ts` only after that adapter is safe; report blocked if it cannot be proven. UI covers loading, empty, error and offline states, with 1280/390 captures.

## OPEN-contracts handoff (D-425; implementation remains off)

The executable contracts are `shared/openToReferrals.ts`; types are inferred from strict Zod schemas. No route, database model, consent or live exposure is created by this row. The shared switch is false and the pilot list is empty. Later rows must refuse before reading data when either gate denies the company. This is loop L4, with L3 for the resulting ordinary referral request.

Continuation receipt, December 1: the official picker resumed `Cline GPT-6 · b421` on `OPEN-contracts`, preserving claim `c5fd176cc`, status commit `edb8f18ec` and integrated branch `6555a319c`. The saved shared-code/test/blueprint draft was read before editing; 40 original draft tests passed, then expanded boundary checks passed 64 tests with the existing quote suite. Current main `5004e6b3a` and `instructions.md`, BRIEF, AGENTS, BUILD_CONTINUITY, PRD, BUGFREE_GATE, collaboration, delegation, the queue/roadmap and D-425–D-430 were checked. D-426 keeps this already-started v1 work resumable; D-430 adds no change to this contract. Owned paths are the two shared files, this packet and its assignment only. Runtime gates, schema, privacy-filter transactions and UI belong to the following rows. No prior PR or original failing-test log was recovered; the saved draft's passing run is baseline evidence, not a claimed red-first run.

### Boundaries and presentation

- `openReferralConsentInputSchema`: explicit current-version grant from `after_request` or `settings`, one controlled profile and 1–5 unique directory-company targets, each with 1–10 distinct catalog role ids. Revocation is the separate `consent: false` branch, with no profile or targets. The actor and canonical person always come from the authenticated session. Replacing targets is a new grant, never inferred consent.
- `openReferralCardSchema`: an opaque viewer/company/consent-bound UUID plus job function and the existing early/mid/senior/executive referral band. Only a matched cohort of at least three distinct eligible canonical people exposes the country-or-remote preference and target catalog role. Below three, the coarse variant omits BOTH preference and role and is returned only when at least three eligible canonical people share its remaining function/band fields; otherwise the card is withheld. The role title comes from that open `catalogJobs` row; it is not seeker text. Country preference is an uppercase two-letter region code; the UI offers a controlled list. No name, account/person id, image, school, employer, resume, free text or URL is accepted. The count itself is not returned. The seeker previews, for each company and role, the matched card built from the body about to be submitted: the most a verified employee there can ever see (D-471, amending "each company's actual variant"); cohort changes and viewer filters may only remove fields from it.
- `openReferralCardsSchema`: at most 50 unique references and an opaque next cursor. The server filters consent, current work verification, own employer across all linked accounts, blocks and role/company status BEFORE grouping and pagination. It recomputes these on every read and interest write; a reference is never authorization by itself.
- `openReferralInterestInputSchema`: opaque card reference, open catalog role id and UUID idempotency key. The role must be one the seeker chose at that directory company and belong to the referrer's currently verified company; coarse cards still choose from the company's job picker without revealing the seeker's original role. Never accept a seeker id, employer override or message.
- `openReferralDecisionInputSchema`: accept requires the unchanged `acceptedAskCostSchema` from the existing quote; decline cannot carry it. Existing request creation revalidates source/cycle, coverage, own-employer, blocks and privacy under its normal locks. A changed quote is a refusal requiring confirmation again; it never closes the interest or commits a partial request. Acceptance of interest creates a pending request; only the referrer's later acceptance unlocks identity, documents and messaging.
- `openReferralInterestSchema`: seeker-owned company/role inbox with open/accepted/closed state and an exact 14-day window. Only accepted interest has a request id. Every close reason is internal; referrer projections say only Closed. An accepted request follows the existing request state machine; the interest's acceptance is not a completed referral.
- Events are the closed `OPEN_REFERRAL_EVENTS` set. Consent, card-read, interest-create/accept/close and request-created events are durable once-per-transition operational events. Public analytics receive only consent-permitted aggregate event names, never references, identity, role text or metadata bags. Views do not count as interest. Metrics use distinct canonical people; duplicate events and retry replays add nothing.

### Preview and disclosure ceiling (D-471, Dec 5 2026)

Ruling on the `OPEN-seeker-optin` block. Binding on OPEN-seeker-optin, OPEN-referrer-cards and OPEN-interest-inbox.

1. **The preview is the ceiling.** Per chosen company and role it shows the `matched` card (function, level band, country or remote, role title) from the exact body about to be submitted, under the heading "The most a verified employee at <Company> can see", with one plain line: referrers see only function and level until at least 3 people match, or no card at all. It never shows the seeker's current variant or any cohort count.
2. **The consent row is the approved field set.** `openReferralConsents` (policy version, function, band, preference) plus its `openReferralTargets` rows, bound by `bodyHash`. No new table, column or migration.
3. **Reads cannot widen it.** Card fields come only from that consent row and its targets, never from the live profile, a resume, an account or request history. Responses are parsed with the strict `openReferralCardSchema` before sending. A matched role is one of that consent's targets at the viewer's company. One shared evaluator computes k after the consent, work-email, own-employer and block filters for card reads and interest writes, and returns only matched, coarse or withheld.
4. **A new field needs a new policy version.** Adding or changing a card field, or lowering k, changes `OPEN_REFERRAL_POLICY_VERSION`; older grants are shown to nobody until the seeker previews and grants again.
5. **One validator for preview and grant.** A no-write preview route runs the same schema and the same own-employer, pilot, directory, open-role and 5-by-10 checks. The grant re-runs them under its locks and refuses whole (409, no partial write) when anything changed since the preview. No preview token is stored. The consent box is unticked and disabled until the preview for the current selection is on screen, and unticks when the selection changes.

Tests the seeker row adds for this: preview and grant refuse the same bodies for the same reasons; a role closed between preview and grant gives 409 with no consent or target row; the preview response contains no count and no variant flag; the consent box cannot be ticked before the preview renders and unticks on a selection change. Tests the cards row adds: a profile edited after the grant does not change the card; a field outside the schema never leaves the server; a grant under an older policy version returns no card.

Pure evaluator boundary: `server/openToReferralsCards.ts` exports strict
`openReferralCohortSnapshotSchema` and `evaluateOpenReferralCohort(snapshot)`.
The caller supplies complete history and canonical-alias eligibility/work-email,
block and open-role data before pagination; consent alone supplies profile/targets.
Results are internal, one per latest consent, ordered by canonical person id.
Non-withheld results expose `eligibleRoleIds` for the write's chosen-target check;
matched results retain all `matchedRoles` and select the lowest eligible matched
role id for display. `projectOpenReferralCard(cardRef, evaluation)` returns only
a strict shared card or null. Grant bindings, locked fresh re-evaluation and role
membership enforcement remain the runtime callers' responsibility.

### Exact additive DDL blueprint for OPEN-migration

The migration row allocates its next-free file number against current main and open PRs. Copy these six table definitions, wrapped with the repository's information-schema guards, without executing them in this contracts row. Existing referenced keys are signed `INT`; match those types. All new event times use JS-generated UTC `DATETIME(3)`, never DB/app clock comparisons. No backfill, seed, historical mutation, foreign-key deletion cascade into existing tables, or feature activation.

```sql
CREATE TABLE IF NOT EXISTS openReferralConsents (
  id INT NOT NULL AUTO_INCREMENT,
  canonicalPersonId INT NOT NULL,
  actorUserId INT NOT NULL,
  idempotencyKey CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  bodyHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  policyVersion VARCHAR(32) NOT NULL,
  consent BOOLEAN NOT NULL,
  source ENUM('after_request','settings') NOT NULL,
  jobFunction VARCHAR(60) NULL,
  levelBand ENUM('early','mid','senior','executive') NULL,
  preferenceKind ENUM('remote','region') NULL,
  countryCode CHAR(2) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY open_consent_person_id (canonicalPersonId,id),
  UNIQUE KEY open_consent_replay (canonicalPersonId,idempotencyKey),
  CONSTRAINT open_consent_person_fk FOREIGN KEY (canonicalPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_consent_actor_fk FOREIGN KEY (actorUserId) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT open_consent_fields_ck CHECK (
    (consent = 0 AND jobFunction IS NULL AND levelBand IS NULL AND preferenceKind IS NULL AND countryCode IS NULL)
    OR (consent = 1 AND jobFunction IS NOT NULL AND levelBand IS NOT NULL AND preferenceKind IS NOT NULL AND
      ((preferenceKind = 'remote' AND countryCode IS NULL) OR (preferenceKind = 'region' AND countryCode IS NOT NULL)))
  )
);
CREATE TABLE IF NOT EXISTS openReferralTargets (
  consentId INT NOT NULL,
  companyId INT NOT NULL,
  catalogJobId INT NOT NULL,
  PRIMARY KEY (consentId,companyId,catalogJobId),
  KEY open_target_company (companyId,consentId),
  CONSTRAINT open_target_consent_fk FOREIGN KEY (consentId) REFERENCES openReferralConsents(id) ON DELETE RESTRICT,
  CONSTRAINT open_target_company_fk FOREIGN KEY (companyId) REFERENCES companies(id) ON DELETE RESTRICT,
  CONSTRAINT open_target_job_fk FOREIGN KEY (catalogJobId) REFERENCES catalogJobs(id) ON DELETE RESTRICT
);
```

```sql
CREATE TABLE IF NOT EXISTS openReferralWeekCounters (
  referrerPersonId INT NOT NULL,
  weekStart DATE NOT NULL,
  used INT NOT NULL DEFAULT 0,
  PRIMARY KEY (referrerPersonId,weekStart),
  CONSTRAINT open_week_person_fk FOREIGN KEY (referrerPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_week_used_ck CHECK (used >= 0 AND used <= 5)
);
CREATE TABLE IF NOT EXISTS openReferralCardGrants (
  tokenHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  referrerPersonId INT NOT NULL,
  seekerPersonId INT NOT NULL,
  consentId INT NOT NULL,
  companyId INT NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (tokenHash),
  KEY open_card_expiry (expiresAt),
  CONSTRAINT open_card_referrer_fk FOREIGN KEY (referrerPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_card_seeker_fk FOREIGN KEY (seekerPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_card_consent_fk FOREIGN KEY (consentId) REFERENCES openReferralConsents(id) ON DELETE RESTRICT,
  CONSTRAINT open_card_company_fk FOREIGN KEY (companyId) REFERENCES companies(id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS openReferralInterests (
  id INT NOT NULL AUTO_INCREMENT,
  publicRef CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  referrerPersonId INT NOT NULL,
  seekerPersonId INT NOT NULL,
  consentId INT NOT NULL,
  companyId INT NOT NULL,
  catalogJobId INT NOT NULL,
  cardTokenHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  idempotencyKey CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  state ENUM('open','accepted','closed') NOT NULL DEFAULT 'open',
  openSlot TINYINT GENERATED ALWAYS AS (CASE WHEN state = 'open' THEN 1 ELSE NULL END) STORED,
  referralRequestId INT NULL,
  closedReason ENUM('declined','expired','revoked','role_closed','access_lost') NULL,
  createdAt DATETIME(3) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  decidedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY open_interest_public_ref (publicRef),
  UNIQUE KEY open_interest_replay (referrerPersonId,idempotencyKey),
  UNIQUE KEY open_interest_pair (referrerPersonId,seekerPersonId,openSlot),
  UNIQUE KEY open_interest_request (referralRequestId),
  KEY open_interest_seeker (seekerPersonId,state,id),
  KEY open_interest_expiry (state,expiresAt,id),
  CONSTRAINT open_interest_referrer_fk FOREIGN KEY (referrerPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_seeker_fk FOREIGN KEY (seekerPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_consent_fk FOREIGN KEY (consentId) REFERENCES openReferralConsents(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_company_fk FOREIGN KEY (companyId) REFERENCES companies(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_job_fk FOREIGN KEY (catalogJobId) REFERENCES catalogJobs(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_request_fk FOREIGN KEY (referralRequestId) REFERENCES referralRequests(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_self_ck CHECK (referrerPersonId <> seekerPersonId),
  CONSTRAINT open_interest_window_ck CHECK (expiresAt = DATE_ADD(createdAt, INTERVAL 14 DAY)),
  CONSTRAINT open_interest_state_ck CHECK (
    (state = 'open' AND referralRequestId IS NULL AND decidedAt IS NULL AND closedReason IS NULL)
    OR (state = 'accepted' AND referralRequestId IS NOT NULL AND decidedAt IS NOT NULL AND closedReason IS NULL)
    OR (state = 'closed' AND referralRequestId IS NULL AND decidedAt IS NOT NULL AND closedReason IS NOT NULL)
  )
);
CREATE TABLE IF NOT EXISTS openReferralOutbox (
  id INT NOT NULL AUTO_INCREMENT,
  eventKey VARCHAR(190) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  eventName ENUM('consent_granted','consent_revoked','cards_viewed','interest_created','interest_accepted','interest_closed','request_created') NOT NULL,
  consentId INT NOT NULL,
  interestId INT NULL,
  createdAt DATETIME(3) NOT NULL,
  deliveredAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY open_outbox_event (eventKey),
  KEY open_outbox_pending (deliveredAt,id),
  CONSTRAINT open_outbox_consent_fk FOREIGN KEY (consentId) REFERENCES openReferralConsents(id) ON DELETE RESTRICT,
  CONSTRAINT open_outbox_interest_fk FOREIGN KEY (interestId) REFERENCES openReferralInterests(id) ON DELETE RESTRICT
);
```

### Transactions, recovery and migration acceptance

1. Lock canonical-person rows in ascending id order for consent, fresh grants, interest writes and acceptance. Latest consent is the greatest id for that person; it must grant the current policy. Consent writes require a UUID idempotency key: store the SHA-256 of canonical validated input in `bodyHash`, return the original result on exact replay and refuse a mismatched body with 409 before writes. A replay never reactivates an old grant superseded by revocation. Revocation appends a row, invalidates old card grants and closes open interests atomically. Changing targets appends a grant with its target rows, supersedes old references and closes old open interests. Lock the same person for grant/revoke/create to prevent stale-consent races. Validate each catalog role's directory company, open status, permitted pilot, listing and the 5-by-10 cap under those locks; the individual foreign keys alone do not prove that relationship.
2. Card grants store only SHA-256 of cryptographically random UUIDs, expiring after 15 minutes by JS time. Bind each to viewer person, seeker person, exact consent and company. Old consent, changed work verification, expired grant, own-employer match or block refuses neutrally. Pagination uses a signed base64url payload and signature bound to the viewer, company, policy and snapshot ordering, with the same short expiry; it never authorizes a card or exposes a person id. Parse it strictly before use. Neither cursor nor card responses are cacheable.
3. Interest creation checks `(referrerPersonId,idempotencyKey)` first: an identical card hash and catalog role replays the prior result; a different binding is 409. Retaining the original card hash allows exact replay after grant expiry. Revalidate every gate before a NEW write. Insert-or-load the UTC Monday counter and lock it; count successful creations across all aliases, including interests later closed. Refuse at five. The nullable generated `openSlot` and pair unique key prevent simultaneous open interests across companies. Counter increment, interest and outbox commit together; a unique-key loser rolls everything back. Refusals and replays never consume quota.
4. Accept locks the interest and uses a stable ordinary creator key derived from its internal id. Request, charge, linkage and accepted interest commit in the SAME transaction. If the creator lacks that transaction seam, the acceptance integration must provide it before shipping; two separate calls cannot implement it. Response-loss retry returns its one request without another debit/event. A stale quote or failed create leaves the interest open. Decline, elapsed 14 days, revoked consent, closed job and lost access close an open interest once, release the pair slot, move no money and send no referrer decline notice. Check JS expiry on writes even when the sweep is late. This timer closes interest only; ordinary requests never expire under D-411.
5. Outbox event keys identify the transition, never the attempt. Map the enum to the shared `open_referrals.` prefix and replay via the existing durable audit/email receipt and lease machinery. Interest email respects preferences, links directly to the inbox and takes the existing canonical-person UTC-day claim (one daily across aliases). A failed delivery stays due, alerts through scrubbed Sentry and retries without another interest/quota charge. Card views use one bounded read-event key, never an event per rendered candidate. No payload bag, email, personal text or document is stored in this outbox.
6. OPEN-migration runs real-MySQL fresh/partial/applied and replay/drift scenarios, signed FK compatibility, concurrent open-pair refusal, multiple historic closed/accepted rows, cross-alias sixth-interest refusal/rollback, exact replay with unchanged usage, unique request, invalid state/window refusal and recovery without data loss. Introspect indexes, generated columns and CHECK equivalence on replay; CREATE IF NOT EXISTS alone is insufficient. Production checksum proof precedes OPEN-schema. Rollback keeps additive tables and receipts. No production schema, server transaction, UI or privacy-filter acceptance is claimed by these shared validators.

## Open questions for the owner (builds proceed on the defaults)

1. Should a request that starts from a referrer's interest be free to the seeker? Default: it costs what any request costs, shown before Accept.
2. "Shortlisted" could read as the company shortlisting the seeker. Recommended label: "Accepted". Default: the owner's "Shortlisted".
3. Pilot companies for the release row. Default: the owner names them at release.

### OPEN-schema continuation receipt — December 3, 2026

Current main `6b3afafee` and `instructions.md`, BRIEF/PRD/AGENTS, BUILD_CONTINUITY,
COLLABORATION, delegation, gate, roadmap and decisions through D-466 were read.
Official takeover `74f0eb2d5` assigned `Codex GPT-6 · 6f78` after two 25-second
lock retries. The prior `7c5d` worktree's staged draft remains untouched; its
six-model/test/manifest changes are recovered into an isolated worktree on the
same published task history, with main's newer REACH and request-title fields
preserved. D-460/D-461 govern the separate RSEARCH rows; this slice preserves
D-425's already-applied, dormant schema without adding a flow or changing policy.

10/10 precheck: models match immutable 0131 columns, nullability, defaults,
ASCII binary keys, generated open-pair slot, indexes, named restrictive foreign
keys and CHECK expressions. Inserts omit generated `openSlot` and retain UTC
milliseconds. Readiness refuses missing storage, columns, indexes or foreign
keys, recovers on a healthy retry, and executes SELECTs only. No new audience,
device, language, entry or network path is introduced; feature journeys remain
the later rows' acceptance. The switch stays false and the pilot list empty.

Production prerequisite verified from actual normal Deploy API logs:
[46817414463](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46817414463)
applied 0131 at 2026-12-02 05:34:42Z and converged on `dbcb8a91a`;
[46851985072](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46851985072)
reported it already applied at 09:37:50Z and converged ready on `b60f64b55`.
Source SHA-256 is `55ecfd8346fc43cbc68d6ac3c6f5ee749d31d1ec7254e511b085def36ff0c07f`;
the runner checks the recorded hash before its skip. No separate privileged
ledger read or database write is claimed. The red-first run on main's runtime
with the recovered test produced 15 failures and 2 passes: missing models,
missing manifests and readiness incorrectly accepting absent OPEN storage.

Validation on main integrated at `6b3afafee`: six focused suites passed 250 tests,
including all 142 OPEN schema/readiness cases; `pnpm check`, `pnpm build`, token
audit, migration lint, deploy-trigger coverage, scope check and whitespace check
passed. The broad local suite hit the unchanged picker verdict-integration test's
20-second timeout; the same test timed out alone, and this session stopped its
broad run without claiming a full pass. Exact-head required CI, real-MySQL journeys
and canonical release readiness remain required. No test timeout or assertion was
changed to hide that result.

### OPEN-seeker-optin continuation receipt — December 5, 2026

Primary `GPT-6.1 Sol · 6bde` read D-425–D-468 against preflight main
`217dc274a4a7c3754e7c0b26a081e0bd8bc68490`, plus `docs/BRIEF.md`,
`docs/PRD.md`, `AGENTS.md`, `docs/BUILD_CONTINUITY.md`, `COLLABORATION.md`,
`docs/DELEGATION.md`, `DESIGN.md`, `docs/MAGIC_GAUGE.md` and `docs/AGENT_READY.md`.
Prior claim `cf251395b` and takeover `c862bbc7f` contain only empty markers;
integration `80764f649` matches that main's content. Remote PR search is pending.
The bound goal is explicit private seeker consent for chosen directory companies
and open roles. D-460/D-461 govern separate RSEARCH rows; D-425 remains this row's
scope. Full implementation, preview binding and acceptance are **UNVERIFIED**.
`OPEN_TO_REFERRALS_ENABLED = false`; the pilot list is empty.

**D-437 10/10 precheck (to prove):**

- Keyboard and screen-reader completion at 1280 desktop and 390/320 phone widths;
  readable in every supported language (currently English), with controlled
  country selection for any country, never free text.
- Consent starts unchecked; the D-471 maximum-fields anonymous preview precedes
  the grant. Exclude own employer across every canonical alias, blocked pairs and
  unsafe viewer cohorts; bind idempotency to the canonical owner and validated body.
- Immediate serialized revocation invalidates grants and closes open interests;
  stale roles refuse without partial effects.
- Loading, empty, error, slow-network and offline states retain choices; only a
  user-requested retry, revalidated before writing, can submit them. Switch off
  means no data reads or UI. No price, login, legal or migration change.

**Human:** After a sent request or in Settings, a seeker wants more genuine
opportunities, fears employer exposure and loss of control, and expects to choose
who may find them. Self-determination (Ryan & Deci 2000) and uncertainty reduction
(Hirsh, Mar & Peterson 2012), as named in `docs/PSYCHOLOGY.md`, support explicit
choices, a maximum-fields preview and immediate revocation: what they would thank us for.

**Historical Technical ruling needed — resolved by D-471:** This checkpoint
asked how a company's exact preview could represent variants that differ by
viewing referrer, and bind approval so later reads cannot widen it. The prior
actual-variant promise is superseded by D-471's maximum-fields preview above.
Primary checked `shared/openToReferrals.ts:47–55` and all six models in
`drizzle/schema.ts:1813–1938`, finding no separately stored approved variant or
field ceiling; `bodyHash` bound validated-input replay, not a stored preview.
D-471 resolves the ruling: the consent row plus its targets and `bodyHash` is the
durable approved ceiling, and cohort/viewer filters may only remove fields.
No new storage is required and no technical-ruling block remains. Runtime
implementation and acceptance remain unverified.

**Historical Recommendation only, not adopted — superseded by D-471:** The prior
proposal called for multiple-viewer preview semantics, a shared viewer-filtered
cohort evaluator, typed actor/selection/policy/expiry-bound confirmation and a
durable approved field set per company/role (or an explicitly chosen viewer).
D-471 does not adopt the extra stored field set or preview token: preview and
grant share one validator, grant revalidates under locks, and existing consent
and target rows set the disclosure ceiling. The shared viewer-filtered evaluator
remains required for card reads and interest writes. Immutable 0131 is unchanged;
this historical recommendation grants no migration or production-write permission.

## OPEN-metrics aggregate boundary — December 5, 2026

D-425 through D-473 checked; D-471 changes preview/card rows, while D-472/D-473
add no metrics scope change. This step owns the two shared and two server metrics
files plus this packet and the OPEN-metrics assignment only. No mounted route,
Drizzle reader, UI, migration, new event collection or activation is supplied.
`OPEN_TO_REFERRALS_ENABLED` remains false; the pilot allowlist remains empty.

10/10 precheck: an administrator deciding whether the pilot helps real seekers
and referrers sees each numerator, denominator, timing sample, gap and missing
source. No empty history becomes a success. The later private admin route/panel
must prove administrator denial before reads, no-store, keyboard/screen-reader
names and phone/desktop loading, empty, error and offline recovery, in each
supported language and network condition. Human: uncertainty reduction
(`docs/PSYCHOLOGY.md`, Hirsh, Mar & Peterson 2012): show what is measured and what
still needs evidence; the administrator should thank us for the same disclosure
if they inspect the calculation. Growth loop L4; no money, messaging or routing
change. Fixture arithmetic proves no signed-in or live journey.

Exports: shared strict `openReferralMetricsQuerySchema`,
`openReferralMetricsSnapshotSchema`, `openReferralMetricsReportSchema`,
`openReferralMetricSchema`, `OPEN_REFERRAL_METRICS_REASONS` and inferred
`OpenReferralMetricsQuery`, `OpenReferralMetricsSnapshot`,
`OpenReferralMetricsReport`, `OpenReferralMetric`, `OpenReferralMetricsReason`,
`OpenReferralMetricsTiming`. Server exports `OpenReferralMetricsSource` with
`loadSnapshot(query): Promise<OpenReferralMetricsSnapshot>`,
`buildOpenReferralMetrics(query, snapshot)` and `getOpenReferralMetrics(query, source)`.
The latter validates before source work and propagates source failures for the
future route to log and present; it never manufactures an empty report.

Exact source boundary for the next step (a consistent MySQL snapshot, no seeded
fallback):

- Query: explicit `startAt`, `endExclusive` (exactly 14 UTC days, midnight start)
  and 1–5 unique directory `companyIds`. Never infer a pilot/deployment date.
- `people`: one canonical `personId` with explicit `none`/`sandbox`/`operator`
  exclusion covering every alias. Resolve request seekers and transition actors
  through their user-to-canonical-person mapping; missing classification is
  unavailable. Excluded people participate in neither side's metrics.
- `consents`: all append-only history before the end, projecting `id`,
  `canonicalPersonId -> personId`, `consent -> granted`, source, policyVersion,
  createdAt. `targets`: consentId/companyId/catalogJobId for that history.
  The greatest consent id wins, including settings revokes after after-request
  grants. The cohort is distinct people with a current-policy scoped grant active
  at period start or granted during it; `activeAtEnd` is a separate count.
- `interests`: id, consentId, seekerPersonId, referrerPersonId, companyId,
  catalogJobId, `referralRequestId -> requestId`, createdAt. Include historic
  request links before the period so they cannot enter the ordinary baseline.
  Replay rows and repeated targets/roles add no person. Request links count the
  seeker's decision; they establish no referrer approval.
- `requests`: id, canonical seekerPersonId, resolved directory companyId,
  createdAt, `coverageVisibleAt -> firstVisibleAt` (null stays null). Include
  records needed for all scoped transition activity in the two pre-pilot weeks
  and the reporting period, plus interest-linked requests. `transitions`: id,
  referralRequestId -> requestId, canonical actorPersonId, operationKey, action,
  resultingStatus, createdAt. Normalize other actions/statuses to `other`.
  Deduplicate (requestId, operationKey); first actual `approve`, or `review`
  resulting in `approved`, is acceptance. Passes never supply acceptance timing.
- `prompts`: null until durable eligible exposure and exact request-to-consent
  attribution exist; future rows need personId/requestId/consentId/createdAt.
  Consent source `after_request` alone proves neither exposure nor attribution.
- `privacyComplaints`: null until an actual structured OPEN privacy source
  exists; future rows need id/personId/companyId/createdAt and exact kind
  `open_referrals_privacy`. Safety reports currently have neither the category
  nor OPEN linkage. Erasure requests are never complaint evidence.
- `pilot`: null until the named companies/start are recorded; supplied metadata
  must match the query. Every unavailable dataset is null, not an empty array.
  Arrays represent supplied observations only, never independently verified
  completeness or production proof. No outbox input exists: cards_viewed names
  the seeker consent and cannot identify an active viewing referrer.

Six metrics expose measured/unavailable discriminants, closed reasons, counts,
samples, gaps and individual threshold gates: attributed opt-in (>=30%), seekers
receiving interest (>=20%), actual acceptance faster than the ordinary median
(>=50% of recipients), weekly referrer activity, opt-out after interest (>10%
kills), and structured privacy complaints (any kills). Timing medians are nullable;
negative/missing durations are omitted with gaps. Interest-to-acceptance is
labelled `interest_created`; OPEN and ordinary speed comparisons both use
`first_visibility`, never unlike clocks. Ordinary timing uses only non-OPEN
requests created in the reporting period with actual acceptance transitions.
Activity counts distinct actors creating interests or deciding requests
(approve/review/pass), with current and previous weeks and both pre-pilot weeks;
its gate compares the current week to the preceding two weeks' mean.

The report is labelled `supplied_snapshot`. Its verdict has no pass branch:
`kill` requires the structured complaint or opt-out threshold; otherwise it is
`unavailable`. Missing pilot, exposure, attribution, privacy source, the six OPEN
tables' absent erasure integration and unverified release evidence are explicit.
The source reader must preserve nulls/gaps and later prove query completeness;
this contract cannot certify it. Route/UI, exact-release CI and signed-in
1280/390 journeys remain the following step, after their exact paths enter scope.

## OPEN-referrer-cards executable implementation plan

Paths: `server/openToReferralsReferrerRoutes.ts`, `server/openToReferralsReferrerRoutes.test.ts`, `server/openToReferralsReferrerService.ts`, `server/openToReferralsReferrerService.test.ts`, `server/openToReferralsReferrerStore.ts`, existing `server/openToReferralsCards.ts`/`server/openToReferralsCursor.ts`, `server/_core/index.ts`, `client/src/components/referrer-home/OpenCandidates.tsx`, `OpenCandidateInterest.tsx`, `openCandidates.test.tsx`, and `GoalReferrerHome.tsx` (mount only). Signatures: `registerOpenToReferralsReferrerRoutes(app: Express, deps: OpenReferralReferrerRouteDeps): void`; `createOpenToReferralsReferrerService(options: OpenReferralReferrerServiceOptions): OpenReferralReferrerService` (`cards`, `roles`, `createInterest`); store `transaction<T>(operation: (tx: OpenReferralReferrerTransaction) => Promise<T>): Promise<T>` (interface only; add adapter here). Existing helpers: `evaluateOpenReferralCohort(input: OpenReferralCohortSnapshot): readonly OpenReferralEvaluation[]`, `projectOpenReferralCard(cardRef: string, evaluation: OpenReferralEvaluation): OpenReferralCard | null`, `createOpenReferralCursorCodec(rootSecret: string): OpenReferralCursorCodec`. `OpenCandidates` props are `{companyDomain: string; companyName: string}` per its existing test.

Keep switch false and pilot empty; use current work-email verification, no new age cutoff. 0131 adds no mutex shared with external block/work-email writers: prove safe locking/gap-range reads and concurrent changes on real MySQL or report blocked. Register routes only after the real adapter passes this gate. Test off/auth/rate/schema refusals; D-471 ceiling, policy, privacy filters and k; cursor scope/staleness; role ownership, replay, pair/quota races/rollback; real-MySQL isolation and cross-user behavior; UI privacy, loading/empty/error/offline and lost-response retry. No activation or production proof is implied.

## OPEN-interest-inbox integration preflight — December 7, 2026

**Historical preflight — technical-ruling blocker resolved by D-480 (2)(b).**
The [executed receipt](../qa/open-interest-inbox-preflight-20261207.md) records
that, at that checkpoint, the strict interest-decision body could not carry the
seeker's résumé/note, and the ordinary creator owned its transaction with no
transaction-sharing seam. Its 101 passing focused tests are historical baseline
evidence, not current acceptance proof.
Do not implement acceptance as separate creator and interest commits. Lock the
seeker-confirmed request-selection contract and typed same-transaction creator
integration first, preserving existing quote/spend, privacy, ownership and replay
checks. The prerequisite source adapters and mounts remain unimplemented despite
merged partial carriers. D-480 resolves the contract/atomicity ruling, not its
implementation: source runtime/UI remain unimplemented and acceptance/CI/release
unverified, with the switch false and pilot list empty.

10/10 precheck: a seeker reviewing interest sees the real company/role, exact
cost and their selected note/résumé before confirming. Keyboard/screen-reader,
1280/390/320, supported-language, empty/error/slow/offline paths preserve choices;
retry creates one request/debit and only the referrer's later acceptance opens
identity/documents/messaging. Human: autonomy and uncertainty reduction
(`docs/PSYCHOLOGY.md`, Ryan & Deci 2000; Hirsh, Mar & Peterson 2012) require explicit
selection and truthful progress. They would thank us for control and no partial
charge. No surface or new product policy is supplied by this handoff.

### D-480 (2)(b) implementation ruling — December 7, 2026

Acceptance never auto-attaches a résumé or synthesizes a pitch. **Accept & prepare
request** routes the seeker into the existing `/ask` composer prefilled with the
interest's `companySlug`, `catalogJobId` and bound `openInterestRef`, or uses an
inline composer for owned `attachmentIds`, `personalPitch` and confirmed
`acceptedCost` validated by `acceptedAskCostSchema`. Extend
`openReferralDecisionInputSchema`'s `accept` branch in `shared/openToReferrals.ts`
with required `attachmentIds` (1–3 positive integers) and `personalPitch` (trimmed,
non-empty reason).

The canonical seeker inbox API contract will be exported from
`shared/openToReferrals.ts`, using the existing
`client/src/components/requests/requestsApi.ts` fetch/response boundary. The typed
endpoints will be `GET /api/open-referrals/seeker/interests` and
`POST /api/open-referrals/seeker/interests/:interestRef/decision`; both are
default-off and `no-store`.

Request creation is direct-referrer-only through the existing D-050 personal-link
routing. Never accept a referrer ID from the request body: derive and bind the
target from the locked interest. Refuse if verified company access, blocked-pair,
role or consent checks fail.

Extract `createCompanyReferralRequestInTx(tx, userId, input)` in `server/db.ts`,
keeping `createCompanyReferralRequest` as its thin transaction wrapper.
`openToReferralsInterest.ts` must run request creation, banded debit,
`openReferralInterests` transition (`state = 'accepted'`, `referralRequestId`) and
`open_referrals.interest_accepted` / `request_created` events inside one MySQL
transaction, with the seeker-confirmed cost. D-480 adds
`shared/openToReferrals.ts`, `shared/openToReferrals.test.ts`, `server/db.ts`,
`server/_core/index.ts`, `client/src/components/requests/requestsApi.ts` and
`client/src/pages/myRequests.openToReferrals.test.tsx` to `OPEN-interest-inbox.owns`,
along with `server/db.opportunityFirstLook.test.ts`. Its existing in-memory
fixture executes the real `createCompanyReferralRequest` DB transaction; extend
it with coverage for the creator wrapper and OPEN rollback/replay regression.
This in-memory transaction rollback/replay proof is distinct from, and does not
replace, mandatory real-MySQL acceptance/e2e proof. This preserves main's
ruling; it is not proof of a runtime implementation or activation.

### OPEN-referrer-cards implementation receipt — December 16, 2026

`new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · d923` built the missing runtime on fresh carrier `agent/queue/open-referrer-cards-complete` from main `cb2b1b467`. Implementation: `server/openToReferralsReferrerStore.ts` (typed store interface + Drizzle adapter: SERIALIZABLE transactions with FOR SHARE reads, chunked reads, card grants, interest/idempotency/pair lookups, locked UTC-Monday counter, outbox insert), `server/openToReferralsReferrerService.ts` (`createOpenToReferralsReferrerService`: viewer company + verified access + D-057/D-408 session gate, complete private snapshot through `evaluateOpenReferralCohort`, k-anonymity, signed 15-minute snapshot-bound cursor, hash-bound 15-minute card grants, role-tied interest with exact replay, pair uniqueness, five-per-ISO-week quota, `interest_created` outbox row in the same transaction, bounded deadlock retry), `server/openToReferralsReferrerRoutes.ts` and its `server/_core/index.ts` registration (off switch answers 404 before body parsing, identity or storage; verified access + session proof before any read; fixed refusal bodies; scrubbed 503), `client/src/components/referrer-home/OpenCandidates.tsx` and `OpenCandidateInterest.tsx` (strict card fields only, loading/empty/error/offline, paginated cards, server role search, idempotent retry reusing the key while the role is unchanged) mounted behind `OPEN_TO_REFERRALS_ENABLED` in `GoalReferrerHome.tsx`. The switch stays false and the pilot list empty. The goal boundary/coverage registries (`client/src/components/goal/goalBoundary.test.ts`, `client/src/test/goalPagesBoundary.test.ts`, `docs/plans/GOAL_UI_COVERAGE.md`) name the two new goal-styled components.

Proof run locally: 46 focused Vitest tests (service 26, routes 10, client 10) passed; `pnpm check`, `pnpm build`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` passed; full local Vitest 20487 passed with the three macOS-only process-test failures (`scripts/branchHygiene.test.ts`, `scripts/syncClone.test.ts`, `scripts/syncTidy.test.ts`) that fail identically on clean main here and are unrelated. Real-MySQL concurrency proof is committed as `e2e/open-referrals-referrer.e2e.ts` (lock wait from a second connection against a block insert and a work-email update; replay; pair and quota races) for the required CI e2e job; it was not run locally because this machine has no Docker/MySQL. Required CI, that e2e run, signed-in 1280/390 captures under `design/goal-ui/captures/open-to-referrals/` and activation remain unverified; nothing is live while `OPEN_TO_REFERRALS_ENABLED` is false.

## OPEN-release proof — December 18, 2026

Session `DeepSeek V4.1 Flash 1214 · 87e9` (branch `agent/queue/open-release`) released the feature under D-425/D-471/D-480/D-497 and the D-528 10/10 bar.

**Release change.** `OPEN_TO_REFERRALS_ENABLED = true`; `OPEN_REFERRAL_PILOT_COMPANIES` stays empty as the retired allowlist (empty admits every listed company). The seeker store now uses the same retired-allowlist rule as the referrer service and interest decision (`server/openToReferralsStore.ts`), removing the panic path where empty denied every company for seekers while allowing referrers.

**Defects found by sandbox QA and fixed in the release.**
- `server/openToReferralsSweep.ts` (registered as hourly `open-referrals-sweep` in `shared/scheduledJobs.ts` and `server/scheduledJobRegistry.ts`, before the two search sweeps) implements what the packet's transaction acceptance item 5 and rule 7 promise: closes open interests after their exact 14-day window with one `open_referrals.interest_closed` outbox event (releasing the pair slot and closing any unsent interest email), and delivers pending `interest_created` rows as one short, anonymous email per canonical person per UTC day with a direct `/requests` link. Failed sends stay due with a scrubbed Sentry capture and no PII; suppressed addresses close without retry; nothing runs while the switch is off.
- `GET /api/company-referrals/quote?catalogJobId=...` (used by the seeker's accept composer) now resolves the job level through `resolveAskJobContext` when banded sales is off, instead of throwing on an empty URL; production stays on the banded path (`BANDED_SALES_ENABLED=true`).
- The phone GoalShell header no longer overflows horizontally (84 px at 390) when the Claim offer pill, Give a referral door, credits pill and alerts are all visible; the offer pill hides below 500 px.
- The seeker opt-in editor's selected-company row wraps long company names instead of forcing 15 px of horizontal overflow at 390.

**Sandbox proof.** Real Express server, real built client bundle and real MySQL 8.0.46 on the local e2e schema (no WorkOS keys, dev-auth plane, fictional accounts and company only): `e2e/open-referrals-release.e2e.ts` starts a server with the released production sales configuration (`BANDED_SALES_ENABLED=true`) and drives the whole journey at 1280×900 and 390×844: seeker Settings opt-in → ceiling preview → consent; two more opted-in seekers meet k=3 (one via `after_request`); verified referrer sees exactly three anonymous cards at their own company (no names/resumes) → role-tied Interested; seeker sees it under **Interested in you** with the real quote → Accept with her own résumé and note creates the normal pending request; administrator `GET /api/admin/open-referrals/metrics` panel renders aggregate-only data with no seeker email or name. All 18 captured states pass 0 horizontal overflow and 0 axe WCAG 2.2 AA findings; fixtures fail the journey on any page error or 5xx. Captures and raw results: `design/goal-ui/captures/open-to-referrals/` and `PROOF.md`.

`e2e/open-referrals-sweep.e2e.ts` proves the sweep on real MySQL (idempotent expiry, pair-slot release, skipped closed-interest email, exclusive claims, failure reset, daily cap, canonical recipient resolution). `server/openToReferralsSweep.test.ts` (14), the focused OPEN suites (445) and `server/askQuoteRoute.test.ts` (10) pass; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass. `Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8`, `Human:` explicit opt-in, anonymous cards, seeker decides, immediate revoke; `Agent: read 4 · act 4` (documented public/private endpoints unchanged, no automation of consent). Required CI on the exact PR head, the deploy, and the post-deploy canonical live check remain to be confirmed by the pull request and the release report (D-520 (4)); the 24 h Sentry watch follows the flip as monitoring (D-497).

## Status
- OPEN-release: make-green takeover — Claude Code · db76 — 2026-12-18 — branch agent/queue/open-release (PR #3136 red on e2e: 8 failures). Causes and fixes: (1) `/requests` opened on "Interested in you" even with nothing to decide, hiding the seeker's own requests (reconfirm and referral-title journeys, perf readiness); it now opens there only when an open interest waits, otherwise on the first tab holding a request, and waits for the inbox's first answer so the tab never jumps. (2) A verification refusal on the referrer cards (403, no step-up code) showed a retry box that cannot help; it now shows "Verify your work email to see open referrals." with a link to `/verify`. The "People open to referrals" section now follows the requests waiting for review (the referrer's time-bound next step) instead of pushing them below the first phone screen. (3) The coach journeys' strict mock list gains the sent-state `GET /api/open-referrals/seeker/state`. E2E accounts (seed and dev sign-in) carry no canonical person, unlike real sign-in, so both reads refuse them; production sign-in always links one.
- OPEN-release: done — 996acbb33 — DeepSeek V4.1 Flash 1214 · 87e9 — 2026-12-18 — branch agent/queue/open-release: `OPEN_TO_REFERRALS_ENABLED = true` with `OPEN_REFERRAL_PILOT_COMPANIES` retired (empty = every listed company across seeker store, referrer service and interest decision; `false` is the rollback); `server/openToReferralsSweep.ts` hourly job closes the 14-day interest window and delivers one D-060 interest email per canonical person per UTC day, registered as `open-referrals-sweep`; legacy catalog-job quote level fix; phone header and opt-in editor overflow fixes; real-server/real-MySQL journey `e2e/open-referrals-release.e2e.ts` and `e2e/open-referrals-sweep.e2e.ts`; 1280/390 captures + `PROOF.md` under `design/goal-ui/captures/open-to-referrals/`. Focused 445 + 14 + 10 tests, typecheck, token audit, migration lint, deploy triggers and build pass; exact-head required CI, deploy and live verification follow in the release report (D-520 (4)); 24 h Sentry watch is post-flip monitoring (D-497).
- OPEN-interest-inbox: done — 86dda771b — DeepSeek V4.1 Flash · 94aa — 2026-12-17 — branch agent/queue/open-interest-inbox-complete: `server/openToReferralsInterest.ts` (GET `/api/open-referrals/seeker/interests`, POST `/api/open-referrals/seeker/interests/:interestRef/decision`, off-switch 404 before identity/storage, private no-store, 120/min per-route rate limit, strict contracts), `createCompanyReferralRequestInTx(tx, userId, input)` in `server/db.ts` with a server-only `directReferrerId` bound from the locked interest through that routing, one transaction for request/banded debit/interest state/outbox `interest_accepted` + `request_created`, D-471 consent/role/own-employer/verified-referrer/block/expiry revalidation with closure reasons and one `interest_closed`, idempotent accept replay, quote-price-changed/insufficient-credit/attachment refusals keep the interest open, `requestsApi` fetchers, `InterestedInYou.tsx` quote-before-accept resume+pitch panel, `MyRequests.tsx` Interested in you · Pending · Shortlisted · Closed tabs (old layout untouched while off). Focused: 28 server routes/store + 36 `db.opportunityFirstLook` (including transaction rollback/replay) + 8 component + 6 page tests, plus 151 existing MyRequests/boundary tests green; `pnpm check` and design-token audit green. `OPEN_TO_REFERRALS_ENABLED` stays false; required CI, real-MySQL concurrency/e2e, outbox email worker, 1280/390 captures and activation remain unverified.
- OPEN-seeker-optin: make green — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · bfc8 — 2026-12-17 — PR #2728: merged origin/main `593384557` (conflicts kept both sides in `client/src/test/goalPagesBoundary.test.ts`, `docs/plans/GOAL_UI_COVERAGE.md`, `docs/plans/OPEN-to-referrals.md` and `server/_core/index.ts`); local `pnpm check`, focused 105 tests and build green on `43df4f18f`; PR body ten-gate evidence updated; exact-head CI and landing pending.
- OPEN-seeker-optin: done — 7639b727e — DeepSeek V4.1 Flash · f180 — 2026-12-16 — branch agent/queue/open-seeker-optin-complete: seeker consent store/routes, D-471 ceiling preview/editor UI, after-send and settings mounts; 22 server + 7 client tests green, switch off; required CI/release unverified.
- OPEN-metrics: done — ZCode · 7a9f — 2026-12-17 — code head 1c72c74de: D-531 fresh carrier built the Drizzle snapshot reader (`server/openToReferralsMetricsReader.ts`), private admin route `GET /api/admin/open-referrals/metrics` behind `OPEN_TO_REFERRALS_ENABLED = false` and the `/admin/open-referrals` goal panel with focused tests (reader 4, route 17, panel 10; 199 focused checks across 11 touched suites), typecheck, design-token audit, deploy-trigger and migration checks and production build; `OPEN_TO_REFERRALS_ENABLED` stays false; required CI, signed-in 1280/390 captures, real-MySQL snapshot proof and OPEN-release activation unverified.
- OPEN-referrer-cards: done — 7f701c9bf — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · cdcf — 2026-12-17 — branch agent/queue/open-referrer-cards-complete, [PR #2732](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2732). CodeQL flagged 3 missing rate limits on the three referrer routes; mounted one `express-rate-limit` middleware per route (60/min default, test-overridable window/limit) after the off switch and before identity/storage work (429 with Retry-After and fixed body, window recovery) with a red-first route test (route suite 11/11, focused 219/219), and merged latest main. Exact-head CI (typecheck, unit shards, build, e2e, CodeQL) green on `6ac7b02a0`; local `pnpm check`, token audit, migration lint, deploy triggers and build pass; the e2e base also drops `referralOutcomeReports` before 0145 (same BUG-2366 fix as the referrer-passkeys branch, pinned in `scripts/e2eServerBase.test.ts` and `scripts/migrationGateCleanup.test.ts`, 66/66) so the migration gate passes on current main; switch stays off until OPEN-release.
- OPEN-seeker-optin: fresh carrier — ZCode · 6f6e — 2026-12-16 — D-531: PR #2131 merged only the shared seeker contract and client model; the runtime the packet owns (`server/openToReferralsStore.ts`, `openToReferralsSeekerRoutes.ts`, `OpenToReferralsPrompt.tsx`, `useAskComposer` mount) is absent on main `43c9d1da7`, so the row keeps todo and moves to absent fresh carrier `agent/queue/open-seeker-optin-complete`.
- OPEN-referrer-cards: built — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · d923 — 2026-12-16 — branch agent/queue/open-referrer-cards-complete: store/service/routes + `_core/index.ts` registration + goal referrer-home UI (switch off, pilot empty); focused 46/46, check/build/audits green, real-MySQL e2e committed for CI; required CI, e2e MySQL run, 1280/390 captures and activation UNVERIFIED (see receipt above).
- OPEN-interest-inbox: fresh carrier — ZCode · 6f6e — 2026-12-16 — D-531: PR #2349 merged only docs and shared contracts; `server/openToReferralsInterest.ts`, `createCompanyReferralRequestInTx`, `InterestedInYou.tsx`, the `MyRequests` tabs and `requestsApi` wiring are absent on main `43c9d1da7`, so the row keeps todo and moves to absent fresh carrier `agent/queue/open-interest-inbox-complete`.
- OPEN-metrics: fresh carrier — ZCode · 6f6e — 2026-12-16 — D-531: PR #2143 merged only the shared types and pure calculator; the Drizzle reader, admin route and admin panel are absent on main `43c9d1da7`, so the row keeps todo and moves to absent fresh carrier `agent/queue/open-metrics-complete`.
- OPEN-release: waits on its two unbuilt dependencies — ZCode · 6f6e — 2026-12-16 — D-531: the OPEN runtime is absent on main `43c9d1da7`, so the switch and allowlist are not flipped here; `OPEN_TO_REFERRALS_ENABLED = false` and `OPEN_REFERRAL_PILOT_COMPANIES` stays empty until the runtime, sandbox QA and 1280/390 captures exist.
- OPEN-release: pilot wait removed, not built — Claude Fable 5.2 · c904 — 2026-12-09 — D-497 amends D-425 (4): no two-week pilot at named companies and no second word to widen. The release turns the feature on for every listed company once sandbox QA and captures pass; this packet's pilot wording is read under D-497; the pass numbers are watched after release; off at once on a privacy complaint.
- OPEN-interest-inbox: in progress — GPT-6.1 Sol · 2255 — 2026-12-08 — [PR #2349](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2349): implementation begins with these typed endpoints and atomicity; source runtime/UI acceptance, CI and release remain unverified, switch off, pilot empty.
- OPEN-referrer-cards: integration and compatibility fix complete — GPT-6.1 Sol · f7df — 2026-12-06 — carrier [draft PR #2194](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2194), `agent/queue/open-referrer-cards`: shared contracts, filtered cohort evaluator and signed cursor implemented; focused suites 192/192, evaluator suite 40/40, and `pnpm check` green. Actual routes/services/UI, required CI and signed-in/live acceptance remain unverified; switch off, pilot list empty.
- OPEN-metrics: takeover — GPT-6.1 Sol · d626 — 2026-12-05 — `agent/queue/open-metrics` at `6bbdcfcb1`: strict aggregate contract and source-injected pure calculator; red-first 2 missing-module suites, then focused 16/16, `pnpm check` and whitespace check passed. Drizzle reads, private admin route/panel, required CI and signed-in/live proof remain unimplemented/unverified; feature off, no commit or publication by this worker.
- OPEN-seeker-optin: current-main integration/implementation under way — Codex GPT-6 · de10 — 2026-12-06 — `agent/session/de10-open-seeker-optin`: integrating `origin/main` `27d24e590`; historical preview block resolved by D-471 maximum-fields preview; runtime/UI/CI and acceptance UNVERIFIED; `OPEN_TO_REFERRALS_ENABLED = false`, pilot list empty.
- OPEN-contracts: built — Cline GPT-6 · b421 — 2026-12-01 — `agent/queue/open-contracts`: strict shared contracts, 55 contract tests and six-table migration blueprint; 64 focused tests, typecheck and repository audits passed; full gate and protected PR CI pending, feature off.
- OPEN-migration: make green — GPT-6.1 Sol · 1af9 — December 2, 2026 — [#1876](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1876): replay metadata and FK drift setup repaired without changing the six-table DDL; all 17 isolated real-MySQL 8.0.46 scenarios pass, including partial/replay, drift refusal, concurrent pair uniqueness and quota rollback. Required CI and production checksum acceptance pending; feature off.
- OPEN-schema: built — Codex GPT-6 · 6f78 — 2026-12-03 — `agent/queue/open-schema`: recovered six 0131 models and read-only readiness declarations; red-first 15 failures, focused 250/250, typecheck/build/audits passed; full local suite hit an unchanged picker timeout, protected CI/MySQL journeys/live readiness pending; feature off.
