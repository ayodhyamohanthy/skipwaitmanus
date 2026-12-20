# PRIVACY-export-completeness: the personal-data export still returns the ten sections from before later features, so the person's job alerts, saved roles, blocks, reports, verified employers, consents, outcomes, circles, drives, notifications, preferences, feedback, suggestions, drafts, agent grants, login aliases and referrer-side history are missing

| Field | Value |
|---|---|
| Task / tier | `PRIVACY-export-completeness` / Tier 1 |
| Lane / branch | `privacy-export-completeness` / `agent/queue/privacy-export-completeness` |
| Packet | `docs/plans/PRIVACY-export-completeness.md` |
| Depends on | none (shares `server/db.ts` with every open db row; whoever lands second merges current main and keeps both changes) |
| Checked | main `3678e94d7` (live API `d3212d019`), 20 Dec 2026, D-917 |

## Why

The Privacy Policy tells a signed-in person that Settings gives them a copy of the personal data
held for their account:

- `client/src/pages/TrustPrivacy.tsx:14-20` — summary line: "Export or delete your data anytime
  from Settings."
- `client/src/pages/TrustPrivacy.tsx:72` — §08 Retention & your rights: "You can export your data
  or request account deletion review anytime from Settings".
- `client/src/pages/TrustPrivacy.tsx:76` — §09 Your account controls: "When signed in, Settings
  gives you a copy of the personal data held for your account".
- `server/dataExport.ts:25-35` — the export ZIP's `README.txt`: "Each file is one section of the
  data we keep for you, as JSON:".

The export payload is still the ten sections written before the later features landed. On main
`3678e94d7`, `server/db.ts:1600-1626` `exportUserData(userId)` returns exactly:

`account`, `profile`, `referralRequests` (only `jobSeekerId = userId`, `:1605`), `uploadedDocuments`,
`acceptedConversations`, `publishedOpportunities`, `creditWallets`, `creditTransactions`,
`privacyRequests`, `pushDevices` (consent/device state, timezone and quiet hours only, `:1613-1624`).

Everything added to a person's account since then is absent, although the same schema tables are
personal records the person owns and the erasure workflow already deletes for them
(`server/privacyErasureSteps.ts`):

| Person's data on main `3678e94d7` | Table (schema line) | In export? |
|---|---|---|
| Account preferences: time zone, date format, language, giving-card flags | `accountPreferences` (`drizzle/schema.ts:443`) | no |
| In-app notifications | `notifications` (`:1957`) | no |
| Saved roles | `savedRoles` (`:1296`) | no |
| Saved job-search alerts and watched-company alerts | `seekerJobAlerts` (`:929`), `seekerAlerts` (`:905`) | no |
| Slack/Teams alert channel state (channel, status, hint only — never the webhook URL) | `alertChannelDestinations` (`:978`) | no |
| People they blocked | `userBlocks` (`:1929`, `blockerUserId`) | no |
| Reports they filed | `safetyReports` (`:405`, `reporterUserId`) | no |
| Companies they suggested | `companySuggestions` (`:460`, `submitterUserId`) | no |
| Feedback they submitted (without screenshot blobs) | `userFeedback` (`:3276`, `userId`) | no |
| Verified past employers | `seekerVerifiedEmployers` (`:3902`, `userId`) | no |
| Verified login aliases | `verifiedLoginAliases` (`:323`) | no |
| Open-to-referrals consent, referrer-search consent/exclusions, talent consent/hidden companies | `openReferralConsents` (`:2870`), `referrerSearchConsents` (`:3619`), `referrerSearchExclusions` (`:3638`), `talentDiscoveryConsents` (`:1196`), `seekerTalentHides` (`:1268`) | no |
| Private outcome reports they wrote | `referralOutcomeReports` (`:1422`, `reporterPersonId`) | no |
| Referral circles and drives they belong to or created | `referralCircleMembers` (`:1666`), `referralDrives` (`:1574`), `referralDriveRoles` (`:1600`) | no |
| Requests they saved or passed as a referrer | `referralRequestSaves` (`:1747`), `referralRequestPasses` (`:1754`) | no |
| Draft requests they wrote | `askDrafts` (`:1023`, `userId`) | no |
| Agent grants they created (metadata only — never key hashes) and their paused state | `seekerAgentGrants` (`:2596`), `seekerAgentControls` | no |
| Requests they reviewed as a referrer | `referralRequests` where `referrerId = userId` — `:1605` filters only `jobSeekerId` | no |
| Passkey device names and last-used times | `passkeyCredentials` (`deviceName`, `createdAt`, `lastUsedAt`) | no |

A person's export therefore omits most of what SkipWait now holds about them: their alerts, saved
roles, blocked people, reports, verified past employers, consents, outcomes, groups, notifications,
preferences, suggestions, drafts, agent grants and referrer-side history. The README sentence and
the Privacy Policy's "copy of the personal data held for your account" are untrue while this
stands (D-153, D-437 10/10 trust). The live QA privacy mode also cannot catch it: it validates the
ten pinned sections (`scripts/liveQaPrivacy.mjs:35-39` `EXPORT_SECTIONS`, `:167-170` exact ZIP
member list) and `server/dataExport.test.ts:10-13` only checks the ZIP wrapper.

## Steps

1. In `server/db.ts` `exportUserData(userId)` add one top-level section per group above, each
   selecting **only the signed-in person's own rows** by the owning user/canonical-person column
   with an explicit field allow-list (never `select()` with wildcards, never another person's
   private text). Keep every existing section and key byte-compatible; the ZIP builder already
   writes one JSON file per top-level key and lists it in `README.txt` (`server/dataExport.ts:18-36`).
   Include for each group:
   - `accountPreferences`, `notifications`, `savedRoles`, `jobAlerts` (`seekerJobAlerts` and
     `seekerAlerts`), `askDrafts`, `verifiedEmployers` (`companyName`, `emailDomain`, `verifiedAt`,
     `createdAt`), `loginAliases` (`provider`, `normalizedVerifiedEmail`, `verifiedAt`, `createdAt`,
     `retiredAt`), `companySuggestions`, `userFeedback` (description/steps/type/timestamps — never
     screenshot bytes, storage keys or contact email), `blocks` (`blockedUserId`, `reason`,
     `createdAt`), `safetyReports` (own filed reports: `id`, `reason`, `details`, `status`,
     `createdAt`, `updatedAt`), `alertChannels` (`channel`, `isActive`, `verifiedAt`,
     `destinationHint` — never ciphertext, lookup digest, verification code or its hash).
   - `consents`: open-referral consent (`consent`, `source`, `policyVersion`, `createdAt`),
     referrer-search consent and excluded companies (company name/domain when available),
     talent-discovery consent (`policyVersion`, `grantedAt`, `revokedAt`), hidden companies
     (`companyName`, `companyDomain`, `createdAt`).
   - `outcomeReports` (`requestId`, `reporterRole`, `value`, `shareWithPartner`,
     `includeInCompanyCounts`, `createdAt`, `updatedAt`) for the person's canonical person id,
     never the partner's report; `circles` (`circleId`, `role`, `joinedAt`, `leftAt`), `drives`
     (`title`, `companyDomain`, `state`, `createdAt`, joined role title per drive) and
     `requestSaves` / `requestPasses` (`referralRequestId`, `createdAt`, `reason`) for the person's
     own rows.
   - `agentGrants` (`id`, `name`, `keyPrefix`, scopes and caps, `expiresAt`, `createdAt`,
     `revokedAt`; **never** `keyHash`) and the paused state.
   - `referrerRequests`: `referralRequests` where `referrerId = userId`, metadata only (`id`,
     `status`, `companyDomain`, `targetRoleUrl`, `createdAt`, `updatedAt`) with no seeker
     `personalPitch`/`referrerMessage`, plus the person's own `referralTransitionEvents` actions
     (`referralRequestId`, `action`, `resultingStatus`, `createdAt`).
   - `passkeys`: `deviceName`, `transports`, `createdAt`, `lastUsedAt` for the person's openIds
     (never the credential id/public key/counter).
2. Every other person-owned table gets a section or is named as a deliberate omission in this
   packet and the code comment: another person's private text, live tokens/credentials/single-use
   codes, and ephemeral security rows (OTP codes, rate limits, session revocations). A token value
   from `referralShareCards` / `referrerFastTrackLinks` / `personalReferralInvites` /
   `requestShareLinks` is not exported; their state and timestamps are.

   **Implemented sections beyond the step 1 list** (state/timestamps only, never the token/hash):
   `shareCards`, `fastTrackLinks`, `personalInvites`, `requestShareLinks`, `wallLink`,
   `verifiedHistoryLinks`, `referralProofLinks`, `driveCoHosts`, `openReferralInterests`,
   `referrerSearchInterests`, `preAcceptQuestions`, `landedJourney`, `userFollows`, `exportRequests`,
   `employmentHistory`, `moderationAppeals`, `subscriptionCancellationFeedback`, `seekerLevels`,
   `trustScoreSnapshots`, `agentDrafts`, `agentEvents`, `assistantConnections`, `developerApps`,
   `askInviteLinks`, `referralReviewDeliveries`, `referrerReviewEmailLinks`, `companyClaimChallenges`,
   `referralDocumentAccessGrants`, `referralAvailabilitySlots`, `askWorkItems`, `askOrigins`,
   `askCosts`, `personalReferralRewards`, `companyCoverageRewards`, `planCreditGrants`,
   `promoCreditGrants`, `bandedReferralBalances`, `billingInvoices`, `billingCustomers`,
   `companyBonusReports`.

   **Deliberate omissions (named here and in the `server/db.ts` comment):** live credentials and
   single-use secrets (`referrerSlackWebhooks.webhookUrl`, `assistantTokens.tokenHash`, OTP codes and
   rate limits, passkey challenges, session revocations, `oauthAuthCodes`, `referrerStepUps`,
   `referrerContinuityIntents`, `identityLinkAudits`, feedback screenshot bytes/keys, card grant
   token hashes, digest receipts and delivery leases); another person's private text or identifiers
   (`employerTalentIntroRequests`, `employerTalentRefs`, `profileUnlocks`, moderation evidence,
   admin notes, operational activity logs); and internal ops/audit rows. `referralOutcomeReports`
   has no `updatedAt` column on main, so `outcomeReports` exports `createdAt` only. The live QA
   `EXPORT_SECTIONS` also gains the existing `pushDevices` section it had omitted, so its exact ZIP
   member list matches `exportUserData` again.
3. Update `scripts/liveQaPrivacy.mjs` (`EXPORT_SECTIONS`, per-section field allow-lists,
   `exportOwnershipProblems`, `exportCounts`) and `scripts/liveQaPrivacy.test.ts` so the manual
   privacy QA validates the exact new ZIP member list, ownership and no-secret rule; update
   `server/dataExport.test.ts` as needed. Keep `EXPORT_FORMAT = "skipwait.me-personal-data-export-v1"`
   (additive keys only) and the existing 10 MB cap and 7-day blob expiry.
4. Red-first tests:
   - New focused `server/privacyExportCompleteness.test.ts` with a guarded MySQL fixture (or the
     existing repository test seam): fails before the change because the sections are missing;
     then proves every new section returns the signed-in person's own rows, a second seeded
     person's rows never appear in any section, and no secret/token/hash/ciphertext/webhook-URL
     field appears anywhere in the archive.
   - `server/dataExport.test.ts` and `scripts/liveQaPrivacy.test.ts` updated for the archive shape.
   - `pnpm check` and the focused Vitest files pass.

## Acceptance

- A seeker's and a referrer's export ZIP includes their own rows in the sections above, keeps the
  existing sections unchanged, and never contains another person's private data, a live token, a
  webhook URL or a secret/hash field.
- `README.txt` lists every section; the archive stays under the 10 MB cap.
- The privacy Live QA archive validation passes on the new exact file list.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy-policy or legal-text change; the erasure workflow is unchanged.

## Status

- PRIVACY-export-completeness: in progress — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-20 — branch agent/queue/privacy-export-completeness
