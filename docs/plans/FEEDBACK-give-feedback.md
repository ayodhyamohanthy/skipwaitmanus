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

1. **Feature switch:** `GIVE_FEEDBACK_ENABLED = false` in `shared/feedback.ts` until `FEEDBACK-release` flips it after composed proof and captures at 1280, 390 and 320. While `false`, `POST /api/feedback`, `POST /api/feedback/screenshot`, `GET /api/admin/feedback`, `GET /api/admin/feedback/:id/screenshot` and `POST /api/admin/feedback/:id/status` answer `404` before any storage or auth side effect, and no trigger renders in `GoalMoreMenu`, `AccountMenu` or `Settings`.
2. **No new vendor, SDK or paid service (D-031, D-204):** uses existing MySQL/Drizzle, existing Cloudflare R2 private object storage (`storagePut` / `storageGetSignedUrl`) and existing Express/Worker routes.
3. **Abuse & payload bounds:**
   - Same-origin JSON POST check; bounded per-IP rate limit (10 submissions / hour / IP in memory, bounded map, IP never stored in MySQL) plus per-account cap (20 submissions / 24 h when `sendAsUser` is true).
   - Strict Zod schemas (`shared/feedback.ts`) rejecting unknown keys, HTML/script injection in strings (stored as plain text, rendered via React text nodes only), oversized diagnostics (`<= 2 KB` serialized) and invalid MIME/magic bytes on screenshots.
4. **Privacy & erasure (`PRIVACY-erasure-workflow` compatibility, D-436):**
    - D-472 requires account erasure to **delete owned `userFeedback` rows and their R2 screenshot objects**, through `removeProfileData` + `listStoredObjects`; retaining a redacted row is not an alternative. Submitting feedback has separate per-submission identity and diagnostics choices; legal text remains unchanged by this contract slice.
5. **Existing `/report` (`safetyReports`) stays separate and untouched:** `/report` is for confidential member-to-member safety/misconduct moderation with `Also block this person` and `I feel unsafe`. `Give Feedback` is product feedback (`bug_report`, `feature_request`, `auth_and_billing`, `referral_or_company_issue`, `general_feedback`) and never modifies `safetyReports`, wallet, credits or referral state.

## 4. Additive database blueprint (prospective for `FEEDBACK-migration`)

Next available deploy migration number at build time (currently `0138_user_feedback.sql` after `0137_board_discovery.sql`; builder checks `drizzle/deploy/` on latest `main` before numbering):

- Table `userFeedback` (InnoDB, utf8mb4):
  - `id` `INT AUTO_INCREMENT PRIMARY KEY`
  - `publicRef` `VARCHAR(24) NOT NULL` (`UNIQUE`, e.g. `FB-1001` or generated unique ref)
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
  - `diagnosticsJson` `JSON NULL` (or bounded `TEXT NULL` validated by Zod on read/write)
  - `status` `ENUM('new','triaged','planned','resolved','archived') NOT NULL DEFAULT 'new'`
  - `adminNote` `VARCHAR(1000) NULL`
  - `reviewedByUserId` `INT NULL`
  - `reviewedAt` `DATETIME(3) NULL`
  - `createdAt` `DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)`
  - `updatedAt` `DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)`
  - Indexes on `(status, createdAt)` and `(feedbackType, createdAt)`.

## 5. Six file-owned queue rows (Base, D-472)

1. **`FEEDBACK-contracts` (Tier 1, `todo`, dependsOn: `[]`)**
   - **Owns:** `shared/feedback.ts`, `shared/feedback.test.ts`, `docs/plans/FEEDBACK-give-feedback.md`, `docs/plans/assignments.json`
   - **Delivers:** `GIVE_FEEDBACK_ENABLED = false`, the five feedback types and their exact UI copy/placeholders/bullets, strict Zod schemas for submission, scrubbed diagnostics (including URL path token redaction helper `scrubFeedbackPath`), screenshot metadata + magic-byte validator signature, admin list/filter/status schemas, and red-first unit tests.
2. **`FEEDBACK-migration` (Tier 1, `todo`, dependsOn: `["FEEDBACK-contracts"]`)**
   - **Owns:** `drizzle/deploy/0138_user_feedback.sql` (or next free number on `main`), `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/feedbackMigration.test.ts`, `docs/plans/FEEDBACK-give-feedback.md`, `docs/plans/assignments.json`
   - **Delivers:** additive `userFeedback` DDL, Drizzle table definition, schemaReconcile parity, apply-twice and `drizzle-kit` serializability proof.
3. **`FEEDBACK-api` (Tier 1, `todo`, dependsOn: `["FEEDBACK-contracts", "FEEDBACK-migration"]`)**
   - **Owns:** `server/feedbackStore.ts`, `server/feedbackStore.test.ts`, `server/feedbackRoutes.ts`, `server/feedbackRoutes.test.ts`, `server/_core/index.ts`, `server/privacyErasureSteps.ts`, `server/privacyErasureSteps.test.ts`, `docs/plans/FEEDBACK-give-feedback.md`, `docs/plans/assignments.json`
   - **Delivers:** `POST /api/feedback` (respecting `GIVE_FEEDBACK_ENABLED`, `sendAsUser` opt-out anonymity, signed-out unverified email vs signed-in verified email, rate limits), private screenshot upload (`POST /api/feedback/screenshot` or multipart/binary upload with PNG/JPEG/WebP magic-byte verification and 5 MB cap into private R2), admin endpoints (`GET /api/admin/feedback`, `GET /api/admin/feedback/:id/screenshot` returning short-lived signed URL, `POST /api/admin/feedback/:id/status` with `private, no-store` and `admin.feedback_*` operational audit events), and account-erasure cleanup of owned feedback rows + R2 screenshot keys.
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

`shared/feedback.ts` exports `GIVE_FEEDBACK_ENABLED = false`, `FEEDBACK_TYPES`, `FEEDBACK_TYPE_COPY`, `feedbackTypeSchema`, `feedbackStatusSchema` and inferred types. The copy preserves all five labels, helpers, bullet lists and placeholders in §2.2; only Bug Report has `stepsPlaceholder`.

- `feedbackSubmissionSchema`: required UUID `clientRequestId`, `feedbackType`, trimmed `description` (1–4,000 Unicode code points), required boolean `sendAsUser`, required nullable `diagnostics`; optional `stepsToReproduce` (0–4,000, nonempty only for Bug Report), nullable visitor `contactEmail` (validated, at most 320 characters) and nullable UUID `screenshotUploadId`. Every object rejects unknown keys. HTML tag syntax and controls are refused while ordinary comparisons and multilingual plain text are accepted; consumers still render text without HTML interpretation.
- Identity is never supplied as account IDs or a verification flag. `sendAsUser: true` forbids a typed email; `FEEDBACK-api` derives identity and verified contact from the authenticated session. A signed-in caller opting out must persist **null `userId`, null `canonicalPersonId`, null `contactEmail` and false `contactEmailVerified`**, regardless of session identity; the API must refuse a typed visitor email in that signed-in case. Only signed-out callers may supply the optional, explicitly unverified visitor email. Admin `contact` is a strict tagged union: `anonymous`, `verified_account` + email, or `unverified_visitor` + email.
- `feedbackDiagnosticsSchema`: strict `pathname`, `viewport: { width, height }` (integers 0–32,768, including hidden viewports), boolean `online`, nullable 7–40 hex `releaseSha` and at most five closed native error names. Admission is limited to 2,048 UTF-8 JSON bytes **before** path redaction; cookies, headers, IP, emails, user agents, storage, bodies and arbitrary error strings have no fields. `scrubFeedbackPath(path: string): string` emits only known static paths or route templates: dynamic IDs/handles/tokens, including thread, conversation, company, admin and request-share routes, are redacted; reset-password suffixes collapse to one placeholder. Queries/fragments are dropped; unknown paths, encoded/double-encoded paths, external/protocol-relative URLs, controls, backslashes and traversal fail closed to `/:redacted`. Scrubbing is idempotent; diagnostics opt-out is `null`.
- `feedbackScreenshotMetadataSchema`: only `mimeType` (PNG/JPEG/WebP) and integer `byteSize` (1–5,242,880). `validateFeedbackScreenshot(bytes: Uint8Array, mimeType: string): FeedbackScreenshotValidation` returns `{ ok: true, metadata }` or `{ ok: false, reason }`, with closed `mime_mismatch | invalid_magic | too_large | empty` reasons; `feedbackScreenshotValidationSchema` validates this strict result. Full PNG signature, JPEG prefix and WebP RIFF length/supported first-chunk signature are checked. This is **signature validation, not full image decoding or sanitization**. Filenames stay local to the picker; no filename, key, URL or base64 is accepted in metadata or submissions.
- `FEEDBACK-api` must require **private R2**, not the generic adapter's Forge/DB fallback, and mint an opaque upload UUID bound to the submitting actor/session and request. Resolve and authorize it server-side, once, against checked bytes and the actual R2-returned key (the current writer adds `_8hex` before the extension); never trust a client object key. No upload/storage behavior is implemented here; screenshot unavailability must still permit a screenshot-free submission (§2.2).
- `feedbackSubmissionResultSchema` admits only `{ ok: true, publicRef: "FB-<positive decimal reference>" }` (at most 24 characters). An uncertain network result cannot imply success or failure: retry the unchanged payload with the **same** `clientRequestId`. `FEEDBACK-migration`/`FEEDBACK-api` must design durable request-key uniqueness, payload/actor binding (including anonymous session isolation), replay of the same reference, conflict refusal for changed payloads, concurrent submission handling and upload consumption/erasure recovery. The UUID schema alone supplies **no durable idempotency**; no new table, SQL or runtime behavior is claimed in this slice.
- `feedbackAdminListQuerySchema`: limit defaults to 50 (1–100), optional positive 32-bit integer cursor, enum status/type filters; canonical decimal query strings are parsed, arbitrary sort/SQL bags refused. `feedbackAdminItemSchema` includes the public reference, plain text, tagged contact, nullable scrubbed diagnostics/screenshot metadata, status, nullable note (1,000 code points maximum), nullable review time and exact serialized UTC timestamps. No storage key, signed URL or account IDs are projected. `feedbackAdminListResultSchema` is `{ items, nextCursor }`, at most 100 unique descending IDs; a non-null cursor is the last returned ID. `feedbackAdminStatusSchema` requires UUID `clientRequestId` and status, with an optional nullable note; reviewer identity is server-owned. Authorization, no-store headers, audits and replay-safe writes remain API work.

10/10 precheck for this foundation: a seeker, referrer or visitor can describe a problem in their language, choose identity/diagnostics independently and retry honestly without leaking link secrets. Human basis: autonomy (Ryan & Deci 2000, `docs/PSYCHOLOGY.md`); users would see exactly the private boundaries they chose. Contract-only proof does not establish accessibility, any mounted flow, durable storage, a migration or desktop/phone/live acceptance. Those remain the owning UI/API/release rows; the switch stays false.

### Local validation evidence (2026-12-05)

- Red-first: `pnpm vitest run shared/feedback.test.ts --maxWorkers=1` exited **1** before `shared/feedback.ts` existed: **1 failed suite, 0 collected tests**, `Cannot find module './feedback'`.
- Green: `pnpm vitest run shared/feedback.test.ts shared/telemetryScrub.test.ts --maxWorkers=1` passed **2 files, 88 tests**, exit **0**. `git diff --check` passed, exit **0**. Red/green logs are retained outside tracked files in the worktree Git directory; this slice changed no dependency or link.
- Typecheck: the existing CI command (`.github/workflows/ci.yml` §Typecheck), `NODE_OPTIONS=--max-old-space-size=6144 pnpm check`, passed with no diagnostics, exit **0**. The ASCII regexes use compiler-compatible flags; the focused suite was rerun after that correction. Implementation/test files are **208/235 lines**; a direct whitespace check also passed for all three owned files, including the untracked additions. Typecheck output is retained beside the red/green logs.

## Status

- `FEEDBACK-contracts`: done — merged in [PR #2157](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2157) (`shared/feedback.ts`, `GIVE_FEEDBACK_ENABLED = false`).
- `FEEDBACK-migration`: in progress — GPT-6.1 Sol · b4c3 — 2026-12-07 — branch agent/queue/feedback-migration
- `FEEDBACK-api`: todo — registered by D-472 — Claude Code · bc3f — 2026-12-05.
- `FEEDBACK-ui`: in progress — Gemini · d477 — 2026-12-06 — branch `agent/queue/feedback-ui`; builds Radix/Goal `GoalFeedbackModal` + `GoalMoreMenu`, `AccountMenu`, and `Settings > App` triggers behind `GIVE_FEEDBACK_ENABLED = false`.
- `FEEDBACK-admin-ui`: todo — registered by D-472 — Claude Code · bc3f — 2026-12-05.
- `FEEDBACK-release`: todo — registered by D-472 — Claude Code · bc3f — 2026-12-05.
