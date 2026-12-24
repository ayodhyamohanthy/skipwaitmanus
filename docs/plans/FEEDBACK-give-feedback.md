# Packet FEEDBACK-give-feedback: in-product "Give Feedback" modal and admin inbox (D-472)

> Read `docs/BRIEF.md` and `docs/DECISIONS.md` (D-472) first. This packet registers six file-owned build/release rows for the owner's Dec 5 2026 instruction; registration is not implementation or release acceptance. Each row requires its own picker claim.

## 1. Owner instruction and why

Owner, Dec 5 2026 (with three reference screenshots of the exact flow):
> "keep give feedback as is in our platform too so that users will help us improve the platform. push this to repo for building"

Every seeker, referrer and visitor who hits a rough edge, has an idea, or runs into an auth, billing or referral-flow issue gets a one-click **Give Feedback** dialog right inside SkipWait — from the bottom-left **More** menu on desktop and phone, from the signed-in **Account** menu, and from **Settings → App** — without leaving the page they are on. Submissions land in a private, audited administrator inbox (`/admin/feedback`) so the founder and team can read, triage and ship improvements directly from user voice.

## 2. Exact user experience from the owner's three reference screenshots (kept as-is, adapted only where brand names or platform nouns apply)

### 2.1 Entry points (only when `GIVE_FEEDBACK_ENABLED` is `true`)

1. **Bottom-left rail / phone bottom bar (`GoalMoreMenu.tsx`):** adds a `Give Feedback` item opening the modal in place (without navigating away from the current route, so current-page context is preserved). When `GIVE_FEEDBACK_ENABLED` is `false`, `GoalMoreMenu` renders its existing four links unchanged (`Help & safety`, `Terms`, `Privacy`, `Support`).
2. **Signed-in Account menu (`AccountMenu.tsx`):** adds `Give Feedback` above the separator, opening the same modal.
3. **Settings → App (`client/src/pages/goal/settings/AppSection.tsx`) and `/support`:** a secondary ghost trigger `Give Feedback` opens the same modal (never a second primary black button on a page that already has one, preserving the D-150 single-`GoalNextStep` rule).

### 2.2 Modal layout and fields (`GoalFeedbackModal.tsx`, built on Radix Dialog + goal tokens, never kit/shadcn)

- **Header:** title `Give Feedback` and top-right close button (`×`, `aria-label="Close Give Feedback"`). Closes on `×`, `Escape` or outside click; unsent text stays in component state if reopened on the same mount until submitted or cleared.
- **Feedback Type** (`role="radiogroup"`, `aria-label="Feedback Type"`, default `bug_report`):
  1. `Bug Report` (`bug_report`)
  2. `Feature Request` (`feature_request`)
  3. `Auth and Billing` (`auth_and_billing`)
  4. `Referral & Company Issue` (`referral_or_company_issue` — SkipWait's domain equivalent of the IDE's "Remote Control Issue", covering referral requests, job boards, work-email verification and company pages)
  5. `General Feedback` (`general_feedback`)
- **Dynamic Description guidance, placeholder and conditional second field by type** (matching the three screenshots verbatim):
  - **`Bug Report`:**
    - Helper intro: `Please describe the issue in detail. The more actionable your feedback, the quicker our team can address your request. Some helpful information includes:`
    - Bullets: `Steps to reproduce the issue`, `Expected behavior`, `Actual behavior`, `Any error messages`, `Any relevant information`
    - Description textarea placeholder: `Describe the bug you encountered...` (required, 1–4,000 chars)
    - Second textarea **Steps to Reproduce** (`Steps to Reproduce` label, shown **only** when `Bug Report` is selected): placeholder `Please list the steps to reproduce the issue` (optional, 0–4,000 chars)
  - **`Feature Request`:**
    - Helper intro: `Please describe the feature you'd like to see. The more detailed the requirements, the easier it will be for our team to incorporate your ideas. Some helpful information includes:`
    - Bullets: `What is missing in your workflow`, `What you would like to see to address this gap in your workflow`, `How this feature would help you and other users`
    - Description textarea placeholder: `Describe the feature you would like to see...`
  - **`Auth and Billing`:**
    - Helper intro: `Please describe the sign-in, work-email verification, plan, or payment issue. Never include passwords, one-time codes, or full card numbers. Helpful details include:`
    - Bullets: `Which email domain or sign-in method you used`, `What happened vs. what you expected`, `Any payment or request reference (for example Ref- or receipt id)`
    - Description textarea placeholder: `Describe the sign-in or billing issue...`
  - **`Referral & Company Issue`:**
    - Helper intro: `Please describe the company, job listing, or referral flow issue so we can fix it:`
    - Bullets: `Company name or job link`, `What happened on the page`, `What you expected to see`
    - Description textarea placeholder: `Describe the referral or company issue...`
  - **`General Feedback`:**
    - Helper intro: `For any feedback that does not fit into the above categories.` (no bullet list, matching screenshot 3)
    - Description textarea placeholder: `Enter your feedback here...`
- **Attach a screenshot (optional):**
  - Paperclip button `Attach a screenshot (optional)` (`accept="image/png,image/jpeg,image/webp"`, single image, max `5 MB`).
  - Shows selected filename, byte size and a `Remove` control before submit. Validated on both client and server (magic-byte check for PNG/JPEG/WebP, max 5,242,880 bytes; stored in private R2 under `feedback-screenshots/<yyyy-mm>/<uuid>.<ext>`, never public, never inline base64 in MySQL). If private object storage is unconfigured (`503`), submitting **without** a screenshot still succeeds and submitting **with** a screenshot returns a plain message asking to remove the screenshot or try again later.
- **Two checkboxes above Submit** (matching screenshots 2 & 3, adapted to SkipWait's privacy rules):
  1. `Attach SkipWait page diagnostics` (checked by default): attaches **scrubbed** client diagnostics only — current pathname (query values and tokens stripped; dynamic tokens in `/email-review/:linkToken`, `/fast/:linkCode`, `/share-card/:token`, `/reset-password` redacted to `/:redacted`), viewport width × height, online/offline state, release SHA if present on `window`/`meta`, and up to 5 recent scrubbed client error codes/names (no request bodies, cookies, headers, emails, resumes or storage values). Unchecking sends `diagnostics: null`.
  2. **Identity checkbox:**
     - When signed in with a known primary email: `Send feedback as <user email>` (checked by default). When checked, the server records the caller's `userId`, `canonicalPersonId` and verified account email so the team can follow up; when **unchecked**, the submission is stored with `userId = null`, `canonicalPersonId = null` and `contactEmail = null` (genuinely anonymous in the feedback row, even though the caller is signed in).
     - When signed out: checkbox `Include my email so SkipWait can reply` (unchecked by default); when checked, reveals a single optional email input (`you@example.com`, validated). Signed-out callers can never spoof a verified account badge; unverified typed emails are labelled `(unverified visitor email)` in admin.
- **Submit & Legal Help footer:**
  - Primary commit button `Submit` (disabled while description is blank, while offline with plain offline reason, or while submitting `Submitting…`).
  - On `201`: shows confirmation inside the modal (`Thanks — your feedback is recorded` with reference `FB-<id>`, plus a `Done` button). On network uncertainty (rejected fetch), follows the `GoalReport` honest rule: says confirmation could not be verified rather than claiming it was lost or filed.
  - Footer line below Submit (matching screenshots 2 & 3): `Visit Support & Legal Help to ask for content changes for legal reasons.` where `Support & Legal Help` links to `/support`.

## 3. Architecture, privacy and security rules (decided under D-472)

1. **Feature switch:** `GIVE_FEEDBACK_ENABLED = true` in `shared/feedback.ts` since `FEEDBACK-release` (2026-12-16); `false` is the rollback. While `false`, `POST /api/feedback`, `POST /api/feedback/screenshot`, `GET /api/admin/feedback`, `GET /api/admin/feedback/:id/screenshot` and `POST /api/admin/feedback/:id/status` answer `404` before any storage or auth side effect, and no trigger renders in `GoalMoreMenu`, `AccountMenu` or `Settings`.
2. **No new vendor, SDK or paid service (D-031, D-204):** uses existing MySQL/Drizzle, Cloudflare R2's existing AWS SDK and Express/Worker routes. New screenshots use the feedback-only multipart settlement contract in §7; the generic document `storagePut` and its callers remain unchanged.
3. **Abuse & payload bounds:**
   - Same-origin JSON POST check; bounded per-IP rate limit (10 submissions / hour / IP in memory, bounded map, IP never stored in MySQL) plus per-account cap (20 submissions / 24 h when `sendAsUser` is true).
   - Strict Zod schemas (`shared/feedback.ts`) rejecting unknown keys, HTML/script injection in strings (stored as plain text, rendered via React text nodes only), oversized diagnostics (`<= 2 KB` serialized) and invalid MIME/magic bytes on screenshots.
4. **Privacy & erasure (`PRIVACY-erasure-workflow` compatibility, D-436):**
    - D-472 requires account erasure to **delete owned `userFeedback` rows and their R2 screenshot objects**, through `removeProfileData` + `listStoredObjects`; retaining a redacted row is not an alternative. Submitting feedback has separate per-submission identity and diagnostics choices; legal text remains unchanged by this contract slice.
5. **Existing `/report` (`safetyReports`) stays separate and untouched:** `/report` is for confidential member-to-member safety/misconduct moderation with `Also block this person` and `I feel unsafe`. `Give Feedback` is product feedback (`bug_report`, `feature_request`, `auth_and_billing`, `referral_or_company_issue`, `general_feedback`) and never modifies `safetyReports`, wallet, credits or referral state.

## 4. Additive database foundation (`FEEDBACK-migration`, contract/metadata only)

`drizzle/deploy/0140_user_feedback.sql` adds three initially empty tables. At the historical preflight, main `1de16ae7e` ended at `0138_reasons_coach_budget.sql` and open PR #2241 reserved `0139`; 0140's subsequent production receipt is below. All three tables are InnoDB / utf8mb4. Deploy SQL sets the table default to `utf8mb4_unicode_ci`; Drizzle-created tables may inherit any utf8mb4 default, including MySQL 8's `utf8mb4_0900_ai_ci`. Every string column explicitly declares its contract collation: human text and typed enums use `utf8mb4_unicode_ci`; opaque keys, UUIDs and 64-character lowercase hex digests use ASCII / `ascii_bin`. Validation requires those exact column collations. All dates use `DATETIME(3)`; the API supplies UTC application-clock values for decisions and expiry.

- Table `userFeedback` (InnoDB, utf8mb4):
  - `id` `INT AUTO_INCREMENT PRIMARY KEY`
  - `publicRef` `VARCHAR(24) NOT NULL` (`UNIQUE`, `FB-<positive decimal>`)
  - `clientRequestId` `CHAR(36) NOT NULL` (globally `UNIQUE`, normalized lowercase UUID)
  - `actorDigest`, `payloadHash` `CHAR(64) NOT NULL` (immutable actor nonce / canonical initial body binding; §6.1)
  - `feedbackType` `ENUM('bug_report','feature_request','auth_and_billing','referral_or_company_issue','general_feedback') NOT NULL`
  - `description` `TEXT NOT NULL`
  - `stepsToReproduce` `TEXT NULL`
  - `userId` `INT NULL` (`FOREIGN KEY REFERENCES users(id) ON DELETE SET NULL`, indexed)
  - `canonicalPersonId` `INT NULL` (indexed)
  - `contactEmail` `VARCHAR(320) NULL`
  - `contactEmailVerified` `BOOLEAN NOT NULL DEFAULT FALSE`
  - `screenshotKey` `VARCHAR(512) NULL`
  - `screenshotMime` `VARCHAR(64) NULL`
  - `screenshotBytes` `INT NULL`
  - `diagnosticsJson` `JSON NULL`, typed as shared `FeedbackDiagnostics`; object-only and at most 2,048 bytes of MySQL's UTF-8 JSON rendering. Strict schema/scrubbing and the pre-redaction wire bound remain API requirements.
  - `status` `ENUM('new','triaged','planned','resolved','archived') NOT NULL DEFAULT 'new'`
  - `adminNote` `VARCHAR(1000) NULL`
  - `reviewedByUserId` `INT NULL`
  - `reviewedAt` `DATETIME(3) NULL`
  - `createdAt` `DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)`
  - `updatedAt` `DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)`
  - Indexes on `(userId, createdAt)`, `(canonicalPersonId, createdAt)`, `(status, createdAt)` and `(feedbackType, createdAt)`.
  - Checks enforce UUID/reference/digest syntax, 1–4,000-character description, Bug Report-only nonempty steps (at most 4,000), coherent nullable screenshot metadata and 1–5,242,880 bytes, allowed MIME, boolean verification/contact consistency and ordered dates. Notes are at most 1,000 Unicode characters. Consent/session identity, HTML/control refusal and exact diagnostics shape remain API validation; MySQL forbids CHECKs on the `ON DELETE SET NULL` FK column.
- Table `feedbackScreenshotUploads`:
  - `uploadId` `CHAR(36) PRIMARY KEY`; `clientRequestId` `CHAR(36) NOT NULL` + `actorDigest` `CHAR(64) NOT NULL` bind the upload to one submitting request/actor. `(clientRequestId, actorDigest)` is indexed; multiple staged images may exist, but each opaque upload UUID can be consumed once.
  - Nullable `userId`, `canonicalPersonId` are consent-only cleanup ownership, with separate `(owner, state)` indexes. No account FK/cascade removes this recovery record; opted-out submissions leave both null.
  - Unique non-null `intendedKey` and unique nullable `actualKey`, each `VARCHAR(512)`: register `feedback-screenshots/<yyyy-mm>/<uploadId>.<png|jpg|webp>` before external work. The committed actual key has `_8hex` before the extension; checks bind it to that exact intended basename and MIME. §7's separate operation receipt fixes that key before initiation. Never accept a client key.
  - Checked `mimeType VARCHAR(64) NOT NULL`, `byteSize INT NOT NULL` (PNG/JPEG/WebP, 1–5,242,880); `state ENUM('pending','stored','consumed','delete_pending','deleted') NOT NULL DEFAULT 'pending'`.
  - Nullable indexed `consumedFeedbackId` references `userFeedback(id) ON DELETE SET NULL`; separate `consumedAt` survives target deletion. Nullable `storedAt`, `deletePendingAt`, `deletedAt`, non-null `expiresAt`, and defaulted `createdAt`/`updatedAt` (same defaults as feedback). `(state, expiresAt)` supports bounded recovery. State/metadata/date CHECKs preserve coherent pending, stored, consumed and deletion states without using the SET NULL column.
- Table `feedbackStatusWrites`:
  - `clientRequestId CHAR(36) PRIMARY KEY`, `actorDigest CHAR(64) NOT NULL`, `payloadHash CHAR(64) NOT NULL`; durable global admin-write retry uniqueness, independently of submission retry keys.
  - `feedbackId INT NOT NULL` references `userFeedback(id) ON DELETE CASCADE`; `(feedbackId, reviewedAt)` index.
  - Immutable committed result: full feedback `status` enum, nullable `adminNote VARCHAR(1000)`, positive `reviewedByUserId INT NOT NULL`, `reviewedAt DATETIME(3) NOT NULL`. Reviewer is server-owned, with no FK that could rewrite the receipt. Target erasure deletes these private notes/receipts too.

### Migration preflight and 10/10 foundation receipt (2026-12-07)

Historical migration preflight: main `1de16ae7e`; read `BRIEF`, `PRD`, `AGENTS`, `DECISIONS` through D-478, `BUILD_CONTINUITY`, `COLLABORATION`, `BUGFREE_GATE`, this packet, shared feedback contracts, R2 writer and comparable schema/reconcile tests. Contracts PR #2157 merged as `8c9fed539`; no prior feedback migration implementation existed. Then-draft PR #2272 carried this continuation from `472e92bcc`. D-473–478 introduced no conflicting storage decision. Growth loop L6: preserve trusted feedback so a rough edge can become a repair.

10/10 foundation: seekers, referrers and visitors can report in their language, choose identity and diagnostics independently, retry on slow/offline/uncertain connections without duplicate feedback, and have owned rows/screenshots erased without losing a cleanup obligation. Autonomy (Ryan & Deci 2000, `docs/PSYCHOLOGY.md`) supplies the trust basis. This slice adds only SQL/model contracts and metadata validation; screen-reader/keyboard, phone/desktop, empty/error/offline UI and real R2/account-erasure journeys still require the API/UI/release proofs. No activation or user-facing promise changes.

`server/schemaReconcile.ts` imports the three model definitions solely to derive `FEEDBACK_SCHEMA`; its feedback reads address **only `information_schema`**. No feedback row store, mounted route, screenshot read/write or flag change is added. When the switch is false and all three tables are absent, boot skips only this group; any present table requires all three exact column/index/FK definitions and the complete enforced CHECK set, including each `CHECK_CLAUSE` compared through the bounded AST grammar in `server/feedbackSchemaCheckExpression.ts`. The grammar preserves operator precedence, meaningful grouping and quoted literal case; it admits only the needed deterministic functions, simple CASE and utf8mb4 CHAR cast, and refuses unsupported syntax. Lowercase MySQL table identifiers are accepted. Other required groups retain their existing behavior; runtime never applies DDL.

Drizzle's pinned lowercase enum serializer assumes its type ends at `)`, so these explicit custom enum types use uppercase `ENUM` to preserve the entire declaration and its collation. The tests execute the real, unmodified export statements and verify all values, collations and defaults against MySQL. The screenshot-key CHECK explicitly uses ASCII pattern/CASE literals in both sources so creation paths do not introduce implicit `CONVERT` nodes. The parser accepts MySQL's `LENGTH`/`OCTET_LENGTH` and `CHARSET`/`CHARACTER SET` aliases; arbitrary conversions remain refused.

Import/read audit: `rg -n --glob '!*.test.ts' --glob '!*.test.tsx' '\b(userFeedback|feedbackScreenshotUploads|feedbackStatusWrites)\b' server client shared src functions` found only the import and metadata array in `server/schemaReconcile.ts`. Its five feedback queries select `information_schema` metadata; actual-MySQL tests assert that read boundary. This is evidence of no row consumer in this slice, not a migration-order waiver.

The existing `deploy-api` path applies pending migrations from exact green main before rollout; there is no branch-stage production apply. Bundling DDL, Drizzle definitions and SELECT-only metadata matches this row's contract without introducing a schema-dependent row consumer. Production 0140 application is now verified separately from the local checks: [PR #2272](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2272) merged as `171c98e557f80bac10d7763ac4891db255e25211` at `2026-12-07T00:58:30Z`; [Deploy API 47725923914, migration job 146327809470](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47725923914/job/146327809470) logged `apply 0140_user_feedback.sql` and migration gate `1 applied` at `01:10:07Z`. Its [runtime job 146328152243](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47725923914/job/146328152243) logged `RUNTIME CONVERGED`, release `171c98e5`, state `ready`, `direct_origin` closed at `01:19:25Z`. On current main `636ccfc982`, [Deploy API 47817508306, migration job 146627389761](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47817508306/job/146627389761) confirmed `skip 0140` (already applied), gate `0`, at `2026-12-07T12:19:35Z`. These receipts satisfy only the migration prerequisite; FEEDBACK-api integration and composed/live acceptance remain UNVERIFIED.

## 5. File-owned queue rows (Base, D-472)

1. **`FEEDBACK-contracts` (Tier 1, `todo`, dependsOn: `[]`)**
   - **Owns:** `shared/feedback.ts`, `shared/feedback.test.ts`, `docs/plans/FEEDBACK-give-feedback.md`, `docs/plans/assignments.json`
   - **Delivers:** `GIVE_FEEDBACK_ENABLED = false`, the five feedback types and their exact UI copy/placeholders/bullets, strict Zod schemas for submission, scrubbed diagnostics (including URL path token redaction helper `scrubFeedbackPath`), screenshot metadata + magic-byte validator signature, admin list/filter/status schemas, and red-first unit tests.
2. **`FEEDBACK-migration` (Tier 1, `todo`, dependsOn: `["FEEDBACK-contracts"]`)**
    - **Owns:** `drizzle/deploy/0140_user_feedback.sql`, `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/feedbackMigration.test.ts`, `server/feedbackMigration.mysql.test.ts`, `server/feedbackSchemaCheckExpression.ts`, `server/feedbackSchemaCheckExpression.test.ts`, `docs/plans/FEEDBACK-give-feedback.md`, `docs/plans/assignments.json`
    - **Delivers:** additive `userFeedback`, `feedbackScreenshotUploads` and `feedbackStatusWrites` DDL/model contracts, SELECT-only optional-group reconcile parity, apply-twice and `drizzle-kit` serializability proof; no data-row consumer or API behavior.
   - **New output prerequisite:** `FEEDBACK-upload-settlement-migration` (Tier 1, `todo`, dependsOn: `FEEDBACK-migration`) supplies §7's separate operation table, models and SELECT-only metadata checks. Owns `drizzle/deploy/*_feedback_upload_settlement.sql`, `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/feedbackUploadSettlementSchema.test.ts`, `server/feedbackUploadSettlementSchema.mysql.test.ts`, `server/drizzleSchemaSerializable.test.ts`, this packet and `assignments.json`. Allocate the next free SQL number when claimed; no 0140 rewrite, backfill, row consumer or activation. Actual MySQL/production migration proof precedes consumers.
3. **`FEEDBACK-api` (Tier 1, `todo`, dependsOn: `FEEDBACK-contracts`, `FEEDBACK-migration`, `FEEDBACK-upload-settlement-migration`, `FEEDBACK-ui`)**
   - **Owns:** existing store/route/entry/erasure paths in the registry, plus `server/storageCloudflare.ts`, `server/storageCloudflare.test.ts`, `server/feedbackScreenshots.ts`, `server/feedbackScreenshots.test.ts`, `server/feedbackScreenshotStore.ts`, `server/feedbackScreenshotStore.test.ts`, `shared/feedback.ts`, `shared/feedback.test.ts`, `client/src/components/goal/GoalFeedbackModal.tsx` and `client/src/components/goal/goalFeedbackModal.test.tsx`. Preserve the prior carrier's nonce/store checkpoints and any other session's untracked route test. The modal cutover is bounded to the acknowledged session, bound upload metadata and unchanged-payload retries; its merged layout/entry points stay intact.   - **Delivers:** `POST /api/feedback` (respecting `GIVE_FEEDBACK_ENABLED`, `sendAsUser` opt-out anonymity, signed-out unverified email vs signed-in verified email, rate limits), private screenshot upload (`POST /api/feedback/screenshot` or multipart/binary upload with PNG/JPEG/WebP magic-byte verification and 5 MB cap into private R2), admin endpoints (`GET /api/admin/feedback`, `GET /api/admin/feedback/:id/screenshot` returning short-lived signed URL, `POST /api/admin/feedback/:id/status` with `private, no-store` and `admin.feedback_*` operational audit events), and account-erasure cleanup of owned feedback rows + R2 screenshot keys.
4. **`FEEDBACK-ui` (Tier 2, `todo`, dependsOn: `["FEEDBACK-contracts"]`)**
   - **Owns:** `client/src/components/goal/GoalFeedbackModal.tsx`, `client/src/components/goal/goalFeedbackModal.test.tsx`, `client/src/components/goal/GoalMoreMenu.tsx`, `client/src/components/goal/goalMoreMenu.test.tsx`, `client/src/components/AccountMenu.tsx`, `client/src/pages/goal/settings/AppSection.tsx`, `docs/plans/FEEDBACK-give-feedback.md`, `docs/plans/assignments.json`
   - **Delivers:** the `GoalFeedbackModal` matching all three owner screenshots (5 radio types, dynamic helper bullets & placeholders, `Steps to Reproduce` on `Bug Report`, optional screenshot picker with size/type check and remove, `Attach SkipWait page diagnostics` and `Send feedback as <email>` checkboxes, `Submit`, `Support & Legal Help` link, offline/error/uncertain/submitted states), wired into `GoalMoreMenu` (desktop bottom-left rail + phone bottom bar), `AccountMenu` and `Settings → App` strictly behind `GIVE_FEEDBACK_ENABLED`.
5. **`FEEDBACK-admin-ui` (Tier 2, `todo`, dependsOn: `["FEEDBACK-api"]`)**
   - **Owns:** `client/src/pages/goal/admin/GoalAdminFeedback.tsx`, `client/src/pages/goal/admin/adminFeedback.goal.test.tsx`, `client/src/pages/goal/admin/AdminGoalFrame.tsx`, `client/src/App.tsx`, `client/src/lib/goalSurfaces.ts`, `docs/plans/GOAL_UI_COVERAGE.md`, `scripts/goalUiCoverage.test.ts`, `docs/plans/FEEDBACK-give-feedback.md`, `docs/plans/assignments.json`
   - **Delivers:** `/admin/feedback` goal page under `admin-ops` / `admin` surface with type and status filter chips (`All`, `Bug Report`, `Feature Request`, `Auth and Billing`, `Referral & Company`, `General`), detail pane showing description, steps to reproduce, scrubbed diagnostics, contact badge, signed screenshot viewer, and status + admin note update; adds `Feedback` door in `AdminGoalFrame` and route entry in `GOAL_UI_COVERAGE.md`.
6. **`FEEDBACK-release` (Tier 1, `todo`, dependsOn: `["FEEDBACK-api", "FEEDBACK-ui", "FEEDBACK-admin-ui"]`)**
   - **Owns:** `shared/feedback.ts`, `shared/feedback.test.ts`, `design/goal-ui/captures/feedback/**`, `docs/plans/FEEDBACK-give-feedback.md`, `docs/plans/assignments.json`
   - **Delivers:** end-to-end local/sandbox proof (submit Bug Report with Steps to Reproduce + screenshot, Feature Request, General Feedback, signed-in with email unchecked proving anonymous row, admin triage view), captures at 1280, 390 and 320 for all three screenshot states (`Bug Report`, `Feature Request`, `General Feedback`) plus `/admin/feedback`, flips `GIVE_FEEDBACK_ENABLED = true`, verifies live deployment and 24 h Sentry watch. Rollback: `GIVE_FEEDBACK_ENABLED = false`.

## 6. Shared wire contracts and downstream handoff

`shared/feedback.ts` exports `GIVE_FEEDBACK_ENABLED = true` (on since `FEEDBACK-release`; `false` is the rollback), `FEEDBACK_TYPES`, `FEEDBACK_TYPE_COPY`, `feedbackTypeSchema`, `feedbackStatusSchema` and inferred types. The copy preserves all five labels, helpers, bullet lists and placeholders in §2.2; only Bug Report has `stepsPlaceholder`.

- `feedbackSubmissionSchema`: required UUID `clientRequestId`, `feedbackType`, trimmed `description` (1–4,000 Unicode code points), required boolean `sendAsUser`, required nullable `diagnostics`; optional `stepsToReproduce` (0–4,000, nonempty only for Bug Report), nullable visitor `contactEmail` (validated, at most 320 characters) and nullable UUID `screenshotUploadId`. Every object rejects unknown keys. HTML tag syntax and controls are refused while ordinary comparisons and multilingual plain text are accepted; consumers still render text without HTML interpretation.
- Identity is never supplied as account IDs or a verification flag. `sendAsUser: true` forbids a typed email; `FEEDBACK-api` derives identity and verified contact from the authenticated session. A signed-in caller opting out must persist **null `userId`, null `canonicalPersonId`, null `contactEmail` and false `contactEmailVerified`**, regardless of session identity; the API must refuse a typed visitor email in that signed-in case. Only signed-out callers may supply the optional, explicitly unverified visitor email. Admin `contact` is a strict tagged union: `anonymous`, `verified_account` + email, or `unverified_visitor` + email.
- `feedbackDiagnosticsSchema`: strict `pathname`, `viewport: { width, height }` (integers 0–32,768, including hidden viewports), boolean `online`, nullable 7–40 hex `releaseSha` and at most five closed native error names. Admission is limited to 2,048 UTF-8 JSON bytes **before** path redaction; cookies, headers, IP, emails, user agents, storage, bodies and arbitrary error strings have no fields. `scrubFeedbackPath(path: string): string` emits only known static paths or route templates: dynamic IDs/handles/tokens, including thread, conversation, company, admin and request-share routes, are redacted; reset-password suffixes collapse to one placeholder. Queries/fragments are dropped; unknown paths, encoded/double-encoded paths, external/protocol-relative URLs, controls, backslashes and traversal fail closed to `/:redacted`. Scrubbing is idempotent; diagnostics opt-out is `null`.
- `feedbackScreenshotMetadataSchema`: only `mimeType` (PNG/JPEG/WebP) and integer `byteSize` (1–5,242,880). `validateFeedbackScreenshot(bytes: Uint8Array, mimeType: string): FeedbackScreenshotValidation` returns `{ ok: true, metadata }` or `{ ok: false, reason }`, with closed `mime_mismatch | invalid_magic | too_large | empty` reasons; `feedbackScreenshotValidationSchema` validates this strict result. Full PNG signature, JPEG prefix and WebP RIFF length/supported first-chunk signature are checked. This is **signature validation, not full image decoding or sanitization**. Filenames stay local to the picker; no filename, key, URL or base64 is accepted in metadata or submissions.
- `FEEDBACK-api` must require **private R2**, never Forge/DB fallback, and mint an opaque upload UUID bound to the submitting actor/session and request. §7 fixes its `_8hex` key and durably admits its multipart operation before image bytes; resolve the UUID server-side, once, against checked bytes, metadata and terminal provider evidence. No client key is trusted. Screenshot unavailability still permits an explicitly screenshot-free submission (§2.2), never a narrowed text-only feature.
- `feedbackSubmissionResultSchema` admits only `{ ok: true, publicRef: "FB-<positive decimal reference>" }` (at most 24 characters). An uncertain network result cannot imply success or failure: retry the unchanged payload with the **same** `clientRequestId`. The migration's durable unique keys and binding/result columns support §6.1; UUID validation alone supplies no durable idempotency, and runtime replay/conflict handling remains FEEDBACK-api work.
- `feedbackAdminListQuerySchema`: limit defaults to 50 (1–100), optional positive 32-bit integer cursor, enum status/type filters; canonical decimal query strings are parsed, arbitrary sort/SQL bags refused. `feedbackAdminItemSchema` includes the public reference, plain text, tagged contact, nullable scrubbed diagnostics/screenshot metadata, status, nullable note (1,000 code points maximum), nullable review time and exact serialized UTC timestamps. No storage key, signed URL or account IDs are projected. `feedbackAdminListResultSchema` is `{ items, nextCursor }`, at most 100 unique descending IDs; a non-null cursor is the last returned ID. `feedbackAdminStatusSchema` requires UUID `clientRequestId` and status, with an optional nullable note; reviewer identity is server-owned. Authorization, no-store headers, audits and replay-safe writes remain API work.

### 6.1 Storage handoff to FEEDBACK-api (contracts, not implemented transactions)

1. Normalize UUIDs to lowercase. Bind every request to a server-authorized random request/session nonce digest (`actorDigest`), including signed-out and signed-in opted-out callers. Anonymous actor digests must not derive from account/person IDs, email or IP; no raw nonce, session secret or IP belongs in these tables. Canonicalize the initial validated wire body in stable field order and hash it into immutable `payloadHash`, including the identity/diagnostics choices and opaque upload UUID. Normalize absent nullable values consistently. Never derive replay equality from mutable triage fields or today's account email.
2. `userFeedback.clientRequestId` is globally unique. Within one transaction, authorize any existing row's actor binding **before** disclosing its reference; unchanged canonical payload returns the same stored `publicRef`, different actor/body refuses a conflict without revealing another caller's result. Serialize concurrent creates through the unique key, then re-read and compare on a duplicate; never overwrite original body, digests or reference. Authentication, per-account caps, origin/rate checks and typed boundary validation remain necessary.
3. Validate screenshot bytes/MIME and register the pending upload and §7 operation receipt before external work. Persist the chosen key before initiation, R2 ID before any part and the checked part ETag before completion. All data-bearing retries use the same durable operation. Unknown completion/abort results remain unsettled; no new Put/operation, timeout or absent object substitutes for terminal proof. Receipt ownership follows explicit consent, not session presence, and reconciles in the final submission transaction; opted-out feedback and upload ownership remain null.
4. Lock a stored, unexpired upload for the same request/actor; require `consumedAt IS NULL`, checked metadata and the actual key. Commit feedback creation and the upload's `consumedFeedbackId`, immutable `consumedAt` and `consumed` state together. A matching feedback retry reads its existing result, not a second upload consumption. A null `consumedFeedbackId` after erasure **never** reopens an upload; lifecycle transitions cannot clear a recorded consumption marker.
5. Account erasure enumerates owned feedback **and upload/operation receipts** across consented user/canonical-person ownership. Serialize cancellation against admission, durably mark deletion obligations, settle every admitted provider operation under §7, then enumerate/delete/confirm the complete registered basename before `deleted`. Delete owned feedback and cascading status receipts; retain recovery receipts and consumption proof until their obligations resolve. No absent FK, timeout, grace window, negative object read or attempted delete establishes settlement. Unknown legacy Put receipts remain unconfirmed, never reclassified as the new protocol.
6. Admin status updates lock/authorize the target, bind `(clientRequestId, actorDigest, payloadHash)` to target/status/note, and atomically save both triage and the **immutable committed result** in `feedbackStatusWrites`. Exact old retries return their own stored status/note/reviewer/time even after newer triage. Changed actor/target/body refuses a conflict; a last-key-only column on feedback is insufficient. Never upsert over a historical result. Erasing feedback removes its result receipts.

Strict diagnostics parsing/scrubbing applies on both admission and read. The database's object/byte CHECK is an additional guard, not a privacy validator. Shared code-point bounds and utf8mb4 storage preserve multilingual text; plain-text rendering and all empty/error/offline/uncertain UX remain downstream work. All current switches stay unchanged.

### Local validation evidence (2026-12-05)

- Red-first: `pnpm vitest run shared/feedback.test.ts --maxWorkers=1` exited **1** before `shared/feedback.ts` existed: **1 failed suite, 0 collected tests**, `Cannot find module './feedback'`.
- Green: `pnpm vitest run shared/feedback.test.ts shared/telemetryScrub.test.ts --maxWorkers=1` passed **2 files, 88 tests**, exit **0**. `git diff --check` passed, exit **0**. Red/green logs are retained outside tracked files in the worktree Git directory; this slice changed no dependency or link.
- Typecheck: the existing CI command (`.github/workflows/ci.yml` §Typecheck), `NODE_OPTIONS=--max-old-space-size=6144 pnpm check`, passed with no diagnostics, exit **0**. The ASCII regexes use compiler-compatible flags; the focused suite was rerun after that correction. Implementation/test files are **208/235 lines**; a direct whitespace check also passed for all three owned files, including the untracked additions. Typecheck output is retained beside the red/green logs.

### Migration local validation evidence (2026-12-07)

- Red-first: the initial migration suite exited **1** with **11 failed tests** before SQL/models/validation existed. The separate review regression run, `E2E_DATABASE_URL=<local-test-url> LANG=en_US.UTF-8 pnpm vitest run server/feedbackMigration.test.ts server/feedbackMigration.mysql.test.ts server/feedbackSchemaCheckExpression.test.ts --maxWorkers=1`, exited **1** with **3 failed / 13 passed tests and 1 failed suite** before its fixes: canonical Drizzle creation failed seven table/enum checks on `utf8mb4_0900_ai_ci`; the unchanged-name `feedback_text_ck CHECK(TRUE)` was incorrectly accepted; enums lacked explicit collations; the new parser was absent. Both red logs are retained.
- Final focused command: `LANG=en_US.UTF-8 pnpm vitest run server/feedbackMigration.test.ts server/feedbackMigration.mysql.test.ts server/feedbackSchemaCheckExpression.test.ts server/schemaReconcile.test.ts server/schemaDeployGuard.test.ts server/drizzleSchemaSerializable.test.ts server/groupPlanSchema.test.ts shared/feedback.test.ts --maxWorkers=1` passed **7 files / 191 tests**, with **1 file / 10 database tests skipped** without a database URL, exit **0**. This includes 35 bounded-parser cases and unchanged Group grammar/integration checks.
- Real MySQL **8.0.46**, task-owned loopback port `43386`: `E2E_DATABASE_URL=<local-test-url> LANG=en_US.UTF-8 pnpm vitest run server/feedbackMigration.test.ts server/feedbackMigration.mysql.test.ts --maxWorkers=1` passed **2 files / 21 tests**, exit **0**, including all **10 database tests**. Both fresh databases use bare `CREATE DATABASE` and prove inherited `utf8mb4_0900_ai_ci`. One path executes actual unmodified `drizzle-kit export` CREATE/index/FK statements; the other executes 0140 directly. Both validate exact metadata before and after two SQL replays around a retained 4,000-code-point row; preserve nullable consent fields; enforce reference/retry/digest/text/JSON/screenshot bounds; race two connections; retain old triage results; and retain consumed upload ownership/deletion receipts after account and feedback removal. Each path drops/recreates the same named CHECK with `TRUE` and a looser 5,000-character bound, proves validation refuses it, restores the contract and proves health again.
- `pnpm exec drizzle-kit export --dialect mysql --schema drizzle/schema.ts` exited **0**, emitted all three tables, four explicitly collated enums and their CHECK/default definitions in a **152,263-byte** export with no errors. `bash scripts/lint-deploy-migrations.sh`, `git diff --check` and direct whitespace checks on all new files passed, exit **0**. Source audit still finds no feedback row consumer outside tests.
- Final `NODE_OPTIONS=--max-old-space-size=6144 pnpm check` passed with no diagnostics, exit **0**, after the completed review fixes and database tests. New SQL / unit / MySQL / parser / parser-test files are **117 / 182 / 134 / 110 / 36 lines**. Task-local MySQL PID `14757` on port `43386` shut down cleanly; scratch schemas and both metadata probes were removed. Logs/export remain outside tracked files under the task's temporary parent directory with prefix `feedback-migration-b4c3-`.
- Unit CI has no MySQL URL, so the ten database tests are explicitly skipped there; existing generic e2e preparation separately applies migrations twice and compares schema drift. No full suite/build, production migration, R2 deletion or composed release acceptance is claimed by this bounded worker step.

## 7. Provider-operation settlement prerequisite (December 9, 2026)

This technical amendment replaces D-480 (2)(a)'s 60-second settlement inference,
not D-472's screenshot/erasure requirements. Official unblock `GPT-6.1 Sol · 5764`
preserves `a7826106e`, nonce checkpoint `c97198d36`, store checkpoint `c9cb412e0`
and probe `78f5c42af`; no API source is copied onto the architect carrier.
The four prior probe passes characterize the missing guarantee, not a repaired
upload or live Cloudflare observation. Migration and runtime proof stay separate.

**Continuation read receipt (2026-12-11, GPT-6.1 Sol · 0d57):** takeover
`ee0e3d3d28`, current main `25aa3cf3d7`; read current `AGENTS.md`,
`COLLABORATION.md`, `docs/BRIEF.md`, `docs/PRD.md`, this §7/status and the
D-472/D-480 contract plus latest D-510–D-513 rulings. No scope conflict:
§7 supersedes only D-480's time/negative-object inference. Prior #2272 merged
as `171c98e557` (required CI [47725223548](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47725223548) green);
0140 stays immutable and its source import metadata-only. Inherited `fdaddceac`
reserved 0152; implementation checkpoint `82ec6529f5` supplies the SQL/model/tests.
Current main integrates without conflicts in this local two-parent merge,
preserving the prior DECISION-REVIEW contribution and unrelated main changes.

The nine-column §7.2 contract is unchanged. Owned implementation targets remain
`drizzle/deploy/0152_feedback_upload_settlement.sql`, `drizzle/schema.ts`,
`server/schemaReconcile.ts`, `server/feedbackUploadSettlementSchema.test.ts`,
`server/feedbackUploadSettlementSchema.mysql.test.ts` and
`server/drizzleSchemaSerializable.test.ts`. This continuation manually updates
only this receipt/status and the migration reservation in `docs/KIT_V4_BUILD_PLAN.md`;
`docs/plans/assignments.json` awaits final evidence. The merged focused command,
`LANG=en_US.UTF-8 pnpm vitest run server/feedbackUploadSettlementSchema.test.ts server/drizzleSchemaSerializable.test.ts server/feedbackSchemaCheckExpression.test.ts server/schemaReconcile.test.ts --maxWorkers=1`,
exited 1: **3 files passed / 1 failed; 170 tests passed / 1 failed** (49.77 s).
The failure at `server/feedbackUploadSettlementSchema.test.ts:204` is its isolated
reconcile fixture lacking main's newly mandatory session-revocation metadata;
reuse `server/testFixtures/sessionRevocationMetadata.ts` in a separate repair.
Actual Drizzle export passed; actual MySQL apply/replay/export, required CI and
production apply/checksum/schema remain unverified. Normal unit CI has no
`E2E_DATABASE_URL`, and e2e currently runs prepare + Playwright without this
MySQL Vitest suite; explicit CI wiring remains a separate scoped follow-up.
No consumer, provider policy or switch is changed.

### Local settlement migration proof (2026-12-13)

Takeover `4472054e3` continues `82ec6529f` on main `54c765051` under the December 9 amendment to D-480. The isolated reconciliation test failed at line 204 because its database fixture omitted the required session metadata. It now supplies the existing `healthySessionRevocationRows` fixture and still checks the real readiness verdict with feedback off and on.

`LANG=en_US.UTF-8 pnpm vitest run server/feedbackUploadSettlementSchema.test.ts server/feedbackUploadSettlementSchema.mysql.test.ts --maxWorkers=1 --testTimeout=60000` with `E2E_DATABASE_URL` pointing at a disposable loopback MySQL 8.0.43 server passed **28/28** (12 unit and 16 database tests). The first Drizzle export timed out under load. The sequential rerun used the same export deadline. Both fresh deploy SQL and actual Drizzle export preserved older uploads and terminal receipts through two migration replays. The checks rejected invalid admission and terminal combinations, altered collations, foreign keys, weakened constraints and incomplete installation. Both scratch databases were removed.

The SHA-256 of `0152_feedback_upload_settlement.sql` is `3960172de003d0dd230d9b910be9923065a779c985a41b4f1112947753d70873`. Before any consumer lands, verify the guarded production apply, matching checksum and schema. On rollback keep the additive table and receipts, with feedback disabled. Provider recovery and erasure remain `FEEDBACK-api` work.

### 7.1 Provider contract and protocol

Primary sources checked 2026-12-09: [R2 consistency](https://developers.cloudflare.com/r2/reference/consistency/#negative-reads-and-in-flight-writes),
[conditional operations and ambiguous completion](https://developers.cloudflare.com/r2/api/s3/conditional-operations/#reconcile-an-ambiguous-completion),
[S3 compatibility](https://developers.cloudflare.com/r2/api/s3/api/) and
[upload guidance](https://developers.cloudflare.com/r2/objects/upload-objects/).
An object 404 does not cancel an accepted Put. Conditional Put alone also fails
once deletion makes the key absent. A multipart ID completes only once; after
`404 NoSuchUpload` for that ID, no pending completion for it can commit. Successful
completion atomically retires its ID. These documented semantics support building,
not a live-provider pass or permission to spend on one.

1. Use one final multipart part per validated 1–5,242,880-byte image. No new SDK,
   public bucket, presigned browser write or generic document-writer change.
   Bound calls/SDK attempts; client aborts limit work, never prove settlement.
2. Lock actor/consented owner and pending receipt together with erasure admission.
   Fix the `_8hex` key and immutable payload hash before CreateMultipartUpload;
   metadata `write-id` is the opaque upload UUID, never an account/email.
   Initiation sends no image bytes. Persist its checked provider ID with a current
   pending/active-owner CAS **before** UploadPart is permitted. A late/duplicate
   initializer losing that CAS sends no part, aborts its empty operation when
   known and is reclaimable by bounded exact-key recovery. A crash before durable
   ID admission cannot strand image bytes. Never admit data after cancellation,
   including on a stale process's late response.
3. After admission there is one durable provider ID per screenshot. Part retries
   use that ID, part number and original bytes/hash. Persist its checked ETag
   before CompleteMultipartUpload, with `If-None-Match: *` on completion itself.
   Reconcile ambiguous completion against that ID and original part list, never
   a new upload; write metadata, not ETag alone, identifies the committed upload.
4. Completion success is terminal for that ID. On uncertainty/cancellation use
   same-ID completion/abort and ListParts until a definitive terminal result;
   `404 NoSuchUpload` is terminal, an object 404 is not. A 409, timeout, lost ACK,
   unknown response or unavailable provider keeps recovery open. Generic Abort
   ACK alone is insufficient. Bound each recovery run and resume later, never
   an unbounded synchronous loop or a new data-bearing operation.
5. Erasure marks cancellation under the same locks before provider cleanup. No
   later transaction admits an ID, part, completion or `stored` transition.
   Settle every admitted ID; then paginate the registered basename, delete all
   committed objects and confirm absence via private S3. Cover completion winning
   before abort and delete ACK loss. Persist terminal/cleanup progress before
   removing owned feedback rows; retain consumption/deletion recovery receipts.
   No screenshot placeholder, 60-second timer or expired lease replaces proof.
6. If cancellation wins with no admitted provider ID, record `never_admitted`
   under that lock: no data-bearing request was allowed. This is admission proof,
   not a claim that an unknown empty initiation vanished from R2. Late empty
   initializations cannot upload parts; reclaim them when identified. Historic
   Put receipts without this invariant cannot take this path and stay unconfirmed
   until independently resolved.

### 7.2 Additive operation-receipt contract and migration owner

`FEEDBACK-upload-settlement-migration` adds initially empty InnoDB table
`feedbackScreenshotOperations`; applied 0140 and existing rows stay unchanged:

| Column | Contract |
| --- | --- |
| `uploadId` | `CHAR(36)` ASCII/ascii_bin primary key, normalized UUID; FK to `feedbackScreenshotUploads.uploadId`, RESTRICT deletion. One protocol-v1 operation per upload; no account/contact field. |
| `objectKey` | `VARCHAR(512)` ASCII/ascii_bin, NOT NULL/UNIQUE; registered feedback UUID basename with `_8hex` before the checked extension, fixed before initiation. |
| `payloadHash` | `CHAR(64)` ASCII/ascii_bin, NOT NULL; immutable lowercase SHA-256 of checked image bytes. |
| `providerUploadId` | Nullable `VARCHAR(2048)` ASCII/ascii_bin; exact nonempty printable provider value. Reject unsupported length/characters before part admission; never truncate or log. |
| `partETag` | Nullable `VARCHAR(256)` ASCII/ascii_bin; exact checked single-part ETag, quotes preserved. No image bytes or part list in MySQL. |
| `terminalEvidence` | Nullable `ENUM('completed','no_such_upload','never_admitted')`, utf8mb4_unicode_ci; provider completion, terminal NoSuchUpload, or lock-proven absence of data admission respectively. |
| `terminalAt` | Nullable `DATETIME(3)`; recorded only with terminal evidence, never a lease or timeout. |
| `createdAt`, `updatedAt` | NOT NULL `DATETIME(3)`, repository defaults; application-clock decisions and ordered dates. |

CHECKs enforce UUID/hash/key syntax, explicit collations, bounded nonempty opaque
values, ETag requiring an admitted ID, terminal timestamp/evidence parity,
`completed` requiring ID+ETag, `no_such_upload` requiring ID, and `never_admitted`
requiring null ID+ETag. Code enforces parent-key equality and immutable admission/
terminal transitions under parent/owner locks; SQL cannot check another row.
Terminal records and consumption/deletion progress survive reruns and rollback.
An absent operation row on a historic Put receipt is not no-admission proof.

The child owns its next-free `*_feedback_upload_settlement.sql`, matching Drizzle
model, separate optional SELECT-only metadata, schema/MySQL tests and actual
Drizzle serializability. While feedback is off, absence of this new table cannot
break the already-installed original group; a present table must match its full
contract, and activation requires both groups. No backfill, row consumer or SQL
number is supplied by registration. Verify fresh SQL/actual Drizzle export,
replay/data preservation, FK/CHECK/collation drift and partial installation on
MySQL, then guarded production apply/checksum/schema before consumers land.
No raw production DDL or migration waiver.

### 7.3 API, client and acceptance ownership

The existing `FEEDBACK-api` row builds the screenshot store/provider protocol,
routes, erasure integration and bounded recovery after the migration's output.
Keep `agent/queue/feedback-api` and prior source/claim history. It may build ahead
default-off; registration/ruling does not complete implementation. The API owner
also corrects PR #2230's merged modal consumer, without reopening its design:
acknowledge GET `/api/feedback/session` before mutations, bind upload metadata to
the exact `clientRequestId`/`sendAsUser`, use shared strict response validators and
retain the exact initial serialized submission/upload UUID across uncertainty
retries. Recomputed diagnostics or re-uploading must not change a reused request's
payload. An explicit edit starts a new request, not a conflicting replay.

Required deterministic consumer-visible cases: lost initiation ACK before a part;
crash after ID persistence and before/after a part; lost part/completion ACK;
completion-before-abort and abort-before-completion; delayed completion after
terminal NoSuchUpload/deletion; stale initializer/part sender after cancellation;
restart/concurrent recovery; delete ACK loss, paginated cleanup and provider
409/timeout; legacy unknown Put denial; identity opt-out/consent changes and
account erasure; unchanged JSON/UUID retry and changed-payload conflict. Assert
no premature `deleted`/erasure completion and no later readable image, not helper
wiring. Extend the preserved late-write probe against the actual new adapter/
store/erasure composition; a model is not separately authorized provider proof.

10/10 remains every audience, keyboard/screen-reader and supported language,
desktop/phone and slow/offline/empty/error entry/recovery: honest submission,
independent consent, no duplicates and no image resurrection after erasure.
Existing admin-UI/release owns 1280/390/320 captures, canonical exact-release and
24-hour watch. Feedback/erasure switches remain unchanged. No legal, money,
login, setting, paid I/O, secret or dependency change is authorized. Rated 9/10:
extra multipart calls/recovery are a real cost; production success is unverified.

## 8. FEEDBACK-api foundation receipt (branch, 2026-12-07)

Official takeover `GPT-6.1 Sol · e063` at [`6067a0af8`](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/6067a0af8), branch [`agent/queue/feedback-api`](https://github.com/ayodhyamohanthy/skipwaitmanus/tree/agent/queue/feedback-api), integrated main `636ccfc982` as `4aea88672`. D-472–D-478 and December 7 dated rulings were checked; no feedback scope conflict. The prior carrier contained claims/main merges only, with no runtime API or PR at takeover.

The validated step is limited to `server/feedbackSession.ts`, its test and `shared/feedback.ts`/test. `ensureFeedbackSession(req, res, options)` issues a cryptorandom signed `skipwait_feedback_session` cookie: HttpOnly, SameSite=Lax, Secure on secure requests or production, Path `/api`, fixed seven-day expiry without extension. Existing `JWT_SECRET` supplies domain-separated HMACs. `feedbackActorDigest(req, requestUUID, options)` derives a different digest per normalized UUID without account, email or IP input. Closed errors are `feedback_session_required` (428), `feedback_session_unavailable` (503) and `invalid_feedback_request_id` (400). The planned `GET /api/feedback/session` bootstrap must acknowledge the cookie before the first mutation; writers require it. **No route is mounted by this step.** Lost/expired cookies or secret rotation cannot prove the old actor; integration must return a precondition/conflict while the global request UUID prevents another report, never promise old-result recovery.

Shared additions are strict `feedbackSessionResultSchema` (`ok`), `feedbackScreenshotUploadRequestSchema` (normalized UUID/`sendAsUser`), `feedbackScreenshotUploadResultSchema` (`uploadId`), `feedbackAdminStatusResultSchema` (ok/status/note/review time) and `feedbackAdminScreenshotResultSchema` (signed HTTPS URL without credentials, fragment or controls). Existing copy/export contracts and `GIVE_FEEDBACK_ENABLED=false` remain unchanged.

Red-first: one missing-helper suite and five missing-schema failures; all 78 original tests passed unchanged. `LANG=en_US.UTF-8 pnpm vitest run server/feedbackSession.test.ts shared/feedback.test.ts --maxWorkers=1` then passed **2 files / 130 tests (47 session + 83 shared)**, exit **0**; `git diff --check` passed. Production 0140 proof is separately recorded in §4. Routes, nonce/replay composition, private R2/binary upload, consent, audited admin and real erasure integration, all-device/entry-path accessibility/error/offline journeys and live acceptance remain **UNVERIFIED**; no real R2 or production mutation was performed by this step. The registry's planned helper/integration paths may not yet exist and do not establish completion, including the separately planned single-attempt `storagePutOnce` path in `server/storageCloudflare.ts`/test (generic `storagePut` behavior retained). The 10/10 user moment remains honest multilingual feedback, independent identity/diagnostics choices, unchanged-body retry without duplicates and text submission during optional-image outages. Human: autonomy (Ryan & Deci 2000, `docs/PSYCHOLOGY.md`); loop L6 repairs trust, with no claimed uplift.

### Submission and triage persistence checkpoint

`server/feedbackStore.ts` and its schema-derived types provide `createFeedbackStore(database).submit(input, actor, now)` and `.list(query)`. The route supplies verified identity and the nonce digest; the initial normalized body hash excludes mutable account email and triage. Global request uniqueness, canonical-person locking and current reads protect duplicate recovery and the rolling 20-submission cap. Submission and one-use screenshot consumption commit together. An already owned upload cannot move to another person or lose cleanup ownership after logout; the original person can change the identity checkbox. Anonymous rows and reconciled upload ownership stay null.

`server/feedbackStatusStore.ts` provides `createFeedbackStatusStore(database).write(feedbackId, input, actor, now)`. Its immutable receipt binds actor, target, status and normalized note, retaining the original result after later triage. User → canonical person → target → receipt locks serialize writes and erasure. Neither helper mounts routes or activates feedback.

Red-first submission tests recorded 30 failures / 1 pass / 3 database skips; the receipt-owner regression then reproduced 4 failures, including real MySQL. Final `E2E_DATABASE_URL=<task-owned-loopback-url> LANG=en_US.UTF-8 pnpm vitest run server/feedbackStore.test.ts --maxWorkers=1` passed **45/45**, including **7 real-MySQL cases**, with no skips. Status tests began at 34 failures / 1 pass / 7 database skips; the equivalent focused command for `server/feedbackStatusStore.test.ts` passed **42/42**, including **7 real-MySQL cases**, with no skips. MySQL 8.0.46 used separate random scratch schemas, each removed afterward. These runs cover duplicate/cap concurrency, one-use consumption, rollback, strict private projections, historical triage, UUID conflicts, cascading receipts and access suspension. Integrated typecheck/build, HTTP authorization/auditing, real R2 and composed/live acceptance remain unverified.

### Private screenshot settlement blocker (bounded probe, 2026-12-07)

The continuation preserves nonce checkpoint `c97198d36` and submission/status checkpoint `c9cb412e0`. `server/feedbackScreenshots.test.ts` executes the actual `storageCloudflare.storagePut` and pinned AWS SDK retry middleware against an injected in-memory HTTP transport. No network, real R2 or database write is made. The four passing characterization tests prove that the current adapter contract admits these schedules; they are **blocker reproductions, not successful screenshot or erasure acceptance**:

- An R2 commit followed by lost acknowledgments makes the SDK attempt the same Put three times, then reject without returning the actual `_8hex` key. The intended UUID basename is still needed to find the object.
- Even with `maxAttempts: 1`, the transport can fail before the accepted write commits. A strongly consistent prefix list/delete/relist observes no object; the accepted write subsequently creates it. An empty scan, client abort, timeout, expired database lease or one SDK attempt therefore supplies no provider write fence.
- A visible object's deletion can likewise precede another outstanding accepted attempt that recreates it. Repeating scans may remove a later object but cannot prove the last empty scan was terminal.

Source inspection found no operation-settlement/fencing or multipart recovery primitive in `server/storageCloudflare.ts`; its actual key is returned only after `send(PutObjectCommand)` resolves. `server/privacyErasureSteps.ts` currently deletes and confirms exact known keys and does not enumerate feedback uploads. Migration 0140 preserves a pending intended basename but no durable provider operation ID, attempt generation or proof that an absent-key write cannot still complete. Holding a SQL lock through Put, setting a single SDK attempt or retaining `delete_pending` indefinitely does not close the crash boundary. The probe models admissible provider timing; it makes no claim that this timing was observed against live Cloudflare.

**Required prerequisite:** define and verify a provider-side write fence/terminal settlement operation (or an equivalent proven design) addressable after process loss, persist its operation identity and state before data can be written, and serialize new upload attempts/consent ownership with erasure. A durable multipart operation is one candidate to investigate, not a claim that client-side abort is sufficient. Any added receipt fields/state require their own reviewed additive migration; that is outside the present API-owned schema. Recovery must settle every possible write, enumerate the full registered basename, delete and confirm every object, then record `deleted`. Missing/uncertain provider evidence must leave erasure incomplete with durable obligations, never turn `delete_pending` into completion.

No screenshot route, text-only substitute, R2 adapter change or erasure integration is added by this blocked continuation. `GIVE_FEEDBACK_ENABLED=false` and the unmounted foundations remain intact. Client integration must still use the preserved acknowledged `GET /api/feedback/session` cookie contract, bind upload metadata to `clientRequestId`/`sendAsUser`, and retain the exact initial JSON payload plus upload UUID for retries. The merged client's current file-only upload and rebuilt retry payload need a separately coordinated correction before composed acceptance.

Validation in the assigned `feedback-api-e063` worktree: `LANG=en_US.UTF-8 pnpm vitest run server/feedbackScreenshots.test.ts --maxWorkers=1` passed **1 file / 4 tests**, exit **0**. The preserved nonce/shared suite independently passed **2 files / 130 tests**, exit **0**. The combined command `LANG=en_US.UTF-8 pnpm vitest run server/feedbackSession.test.ts server/feedbackStore.test.ts server/feedbackStatusStore.test.ts server/feedbackScreenshots.test.ts server/storageCloudflare.test.ts server/privacyErasureSteps.test.ts shared/feedback.test.ts --maxWorkers=1` passed **7 files / 232 tests**, with **14 MySQL cases skipped** without a database URL, exit **0** (129.68 s); prior checkpoint MySQL receipts are preserved, not claimed as rerun here. `NODE_OPTIONS=--max-old-space-size=6144 pnpm check` exited **0**, with no diagnostics. `pnpm build` exited **0**, completing Vite (4,071 modules, 3m 42s), public prerender and the 2.7 MB server bundle; warnings concerned unset local public-build placeholders, mixed existing JSON import attributes, dependency annotations and chunk size. Exact-worktree token audit (**523 files / 233 approved tokens**), migration lint, deploy-trigger audit, assignment JSON parsing and `git diff --check` passed. No full repository suite, real R2, composed HTTP/erasure or live acceptance was performed. The full required runtime push gate is therefore **not claimed**; this bounded test/docs checkpoint has no new runtime delta, and feature landing remains blocked.

The coordinator separately verified [Deploy API 47827512833](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47827512833), migration job `146662736480`: at `2026-12-07T13:18:49.9687252Z`, `skip 0140_user_feedback.sql (already applied)`. Canonical `/api/health/ready` returned 200 with commit `8e143c4486e6db9c004854631de3c76289c47234`. This is migration/readiness evidence only; it supplies no screenshot, composed feedback or erasure acceptance.

## Status

- `FEEDBACK-contracts`: done — merged in [PR #2157](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2157) (`shared/feedback.ts`, `GIVE_FEEDBACK_ENABLED = false`).
- `FEEDBACK-migration` merged in [PR #2272](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2272) as `171c98e557`. [Deploy API 47725923914](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47725923914) applied `0140_user_feedback.sql` on 2026-12-07.
- `FEEDBACK-upload-settlement-migration` in progress — GPT-6.3 Astra · 4421 — 2026-12-13 — takeover `4472054e3` continues `82ec6529f` with the shared session fixture. [28 focused tests passed](#local-settlement-migration-proof-2026-12-13). Required CI and production apply, checksum and schema verification remain open.
- `FEEDBACK-api`: provider contract ruled — GPT-6.1 Sol · 5764 — 2026-12-09 — architect claim `2fe9bce07`, main `224127112`; preserves runtime carrier `a7826106e` and probe `78f5c42af`. §7 replaces time-only settlement with multipart identity/terminal proof and a migration prerequisite; API/erasure/client implementation, required CI and live acceptance remain unverified. Switch stays false.
- `FEEDBACK-api`: done — ec7e9ea4f — DeepSeek V4.1 Flash · bfc6 — 2026-12-16 — branch `agent/queue/feedback-api`, PR #2643: session-derived identity (`feedbackIdentity.ts`), bounded hash-key per-IP limiter (`feedbackRateLimit.ts`), 404-first switch gate plus `GET /api/feedback/session`, `POST /api/feedback`, raw screenshot upload with magic-byte validation, and admin list/status/screenshot routes (`feedbackRoutes.ts`, explicit route rate-limit middleware), §7.1 private R2 multipart provider (`feedbackScreenshotR2.ts`), durable settlement state machine over `feedbackScreenshotUploads` + `feedbackScreenshotOperations` (`feedbackScreenshotStore.ts`), erasure cleanup in `privacyErasureSteps.ts`, entry mounting in `server/_core/index.ts`, and §7.3 modal session-ack/upload-binding/retry-freeze corrections in `GoalFeedbackModal.tsx`. 282 focused tests pass (14 MySQL-only skipped), `pnpm check` clean, required CI green on the exact head. `GIVE_FEEDBACK_ENABLED=false`; live R2/provider, MySQL-backed route proof and activation remain unverified.
- `FEEDBACK-ui`: done — c00d89f2d — verified 2026-12-24 (D-986 verification re-sync) — [PR #2230](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2230) (head `efeebece6`) merged as `c00d89f2d`, an ancestor of origin/main `8e39f0867` and live web/API `7eeaee6a9`. Live verified: the `/explore` desktop rail More menu and the 390 phone bottom bar More menu open Give Feedback; the modal shows title "Give Feedback", close label "Close Give Feedback", the five radio types (Bug Report, Feature Request, Auth and Billing, Referral & Company Issue, General Feedback), the Bug Report helper/bullets, Steps to Reproduce only on Bug Report, the Feature Request helper/placeholder with no Steps field, Attach a screenshot (optional), Attach SkipWait page diagnostics, Include my email so SkipWait can reply, Submit and the Support & Legal Help link, with no horizontal overflow at 390; the live AccountMenu chunk carries Give Feedback and the live GoalFeedbackModal chunk is served; `AccountMenu.tsx` and `AppSection.tsx` triggers are on main behind `GIVE_FEEDBACK_ENABLED = true`. Focused `goalFeedbackModal`/`goalMoreMenu` suites 14/14 pass. Signed-in Settings → App live entry point not separately opened (code read only). No runtime change.
- `FEEDBACK-admin-ui`: done — deepseek-v4.1-flash · a8df — 2026-12-16 — branch `agent/queue/feedback-admin-ui`; `GoalAdminFeedback` `/admin/feedback` goal page (type/status filter chips, detail pane with steps, scrubbed diagnostics, contact badge, signed screenshot viewer, status/note triage with frozen retry key), `AdminGoalFrame` Feedback door, `App.tsx` route, `goalSurfaces.ts` `admin-ops` route and `GOAL_UI_COVERAGE.md` row. 14 focused tests pass, `pnpm check` clean; `GIVE_FEEDBACK_ENABLED = false`, captures and live acceptance owed by `FEEDBACK-release`. Takeover `new-provider-9/deepseek-v4.1-flash-1214-free · faa4` (PR #2691): `/admin/feedback` added to `KNOWN_ROUTE_PATTERNS` in `functions/_middleware.ts` beside `/admin/skippie` so the router and Pages route tables agree; `scripts/seoRouteCoverage.test.ts` + `server/cspReport.test.ts` + the 14 feedback tests = 80/80 pass locally, `scope-check` inside owns. Exact-head CI and landing pending.
- `FEEDBACK-release`: in progress — DeepSeek V4.1 Flash · a92d — 2026-12-16 — branch `agent/queue/feedback-release`; `GIVE_FEEDBACK_ENABLED = true` (`false` is the rollback). Five schema-readiness fixtures isolate non-feedback schema contracts from the shipped switch and `feedbackMigration.test.ts` passes the switch explicitly on its switch-off case. `e2e/feedback-release.e2e.ts` on the real server and MySQL submits Bug Report with Steps to Reproduce and a screenshot upload receipt, Feature Request, and General Feedback with `Send feedback as <email>` unticked (null contact/user/canonical person); the seeded administrator triages the Bug Report as Triaged with a note. Captures of the three modal states and `/admin/feedback` at 1280/390/320 plus `receipt.json` and `PROOF.md` are in `design/goal-ui/captures/feedback/`. The 320 captures caught two overflows, fixed in `GoalFeedbackModal.tsx` (signed-in email checkbox label wraps) and `AdminGoalFrame.tsx` (header nav wraps at narrow widths). Local proof: schema 340 tests, feedback 167 passed (7 DB-only skipped), `prepare` clean, e2e 1 passed. R2 upload was represented by the stored upload receipt (no R2 credentials in CI); the provider/settlement path stays with `feedbackScreenshotR2.test.ts`, `feedbackScreenshotStore.test.ts` and `feedbackRoutes.test.ts`. Required CI, merge and post-deploy live verification remain unverified.
