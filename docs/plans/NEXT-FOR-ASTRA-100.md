# Build queue: 100 verified build rows

Ten groups of ten. Every row is a slice of an outcome the owner already owns, produces working code
on its own, names the files that must exist, and carries a one-line check. Every identifier below was
searched on main `037648f4f` with `git grep -li` and returned nothing, so the row is unbuilt and not
just unseen.

Take the highest row that is free. P0 first, then P1, then P2. Inside a tier the row that unblocks
the most others comes first. Run the row's check before you write: `MISSING` means it is still free.

Rules: work on the row's own branch, keep the row's required checks, run the row's own tests before
pushing, report the branch head. Nothing to main while the push freeze stands. Do not change a price,
a band or a threshold in these rows; where a value is needed, take it from existing config or stop
and ask.

---

## Group 1 — Employer portal (login and urgent job posting)

Order inside the group: the posting contract first, because every other row in the group renders,
expires or audits a posting.

### 1.1 `EMPLOYER-posting-draft` — P0, lane `employer-posting-draft`, branch `agent/queue/employer-posting-draft`

A draft posting is validated before it can be saved: title length, location required, salary range
with minimum not above maximum, currency taken from the price-book selector rather than typed.
Files: `shared/postingDraft.ts`, `shared/postingDraft.test.ts`.

    [ -e shared/postingDraft.ts ] || echo MISSING

### 1.2 `EMPLOYER-posting-expiry` — P0, lane `employer-posting-expiry`, branch `agent/queue/employer-posting-expiry`

A posting carries an expiry: default 30 days, a past date refused, a window over 90 days refused, and
`isOpenAt(posting, now)` pure so the list, the page and the sitemap agree.
Files: `shared/postingExpiry.ts`, `shared/postingExpiry.test.ts`.

    [ -e shared/postingExpiry.ts ] || echo MISSING

### 1.3 `EMPLOYER-urgent-posting` — P0, lane `employer-urgent-posting`, branch `agent/queue/employer-urgent-posting`

Urgent window on a posting: default 72 hours, a past deadline or a window over 30 days refused,
`isUrgentAt(posting, now)` pure. Boundary: this contract only; another lane builds the posting path.
Files: `shared/urgentPosting.ts`, `shared/urgentPosting.test.ts`.

    [ -e shared/urgentPosting.ts ] || echo MISSING

### 1.4 `EMPLOYER-login-audit` — P1, lane `employer-login-audit`, branch `agent/queue/employer-login-audit`

An employer sign-in event shape: who (user id), when, which method, and a hashed address rather than
a raw one, so the employer's own activity list can be built without storing PII.
Files: `shared/employerLoginAudit.ts`, `shared/employerLoginAudit.test.ts`.

    [ -e shared/employerLoginAudit.ts ] || echo MISSING

### 1.5 `EMPLOYER-applicant-stage` — P1, lane `employer-applicant-stage`, branch `agent/queue/employer-applicant-stage`

Applicant stage transitions: new, reviewing, interviewed, offered, closed, with the allowed moves
declared once and a refusal for any move outside them.
Files: `shared/applicantStage.ts`, `shared/applicantStage.test.ts`.

    [ -e shared/applicantStage.ts ] || echo MISSING

### 1.6 `EMPLOYER-proration` — P1, lane `employer-proration`, branch `agent/queue/employer-proration`

Mid-cycle upgrade proration in minor units against the existing banded catalog, refusing a downgrade
mid-cycle and refusing a proration when the cycle has already renewed.
Files: `shared/employerProration.ts`, `shared/employerProration.test.ts`.

    [ -e shared/employerProration.ts ] || echo MISSING

### 1.7 `EMPLOYER-seats` — P1, lane `employer-seats`, branch `agent/queue/employer-seats`

Seat rules: active seats plus pending invites count against the allowance, an invite over the limit is
refused with a plain reason, and a removed member frees their seat at once.
Files: `shared/employerSeats.ts`, `shared/employerSeats.test.ts`.

    [ -e shared/employerSeats.ts ] || echo MISSING

### 1.8 `EMPLOYER-company-check` — P1, lane `employer-company-check`, branch `agent/queue/employer-company-check`

Company verification states (unverified, pending, verified, refused) and what a poster may do in each,
so an unverified company cannot post an urgent role.
Files: `shared/employerCompanyCheck.ts`, `shared/employerCompanyCheck.test.ts`.

    [ -e shared/employerCompanyCheck.ts ] || echo MISSING

### 1.9 `EMPLOYER-urgent-badge` — P1, lane `employer-urgent-badge`, branch `agent/queue/employer-urgent-badge`

The urgency badge an employer sees on their own posting: the remaining window in plain words, an
expired state, and an accessible name that does not rely on colour.
Files: `client/src/components/employer/UrgentPostingBadge.tsx`, `client/src/components/employer/urgentPostingBadge.test.tsx`.

    [ -e client/src/components/employer/UrgentPostingBadge.tsx ] || echo MISSING

### 1.10 `EMPLOYER-posting-preview` — P1, lane `employer-posting-preview`, branch `agent/queue/employer-posting-preview`

The card that shows the employer how a seeker will see the posting: title, company, urgency and
expiry, with the empty states for a draft that has no company or no salary.
Files: `client/src/components/employer/PostingPreviewCard.tsx`, `client/src/components/employer/postingPreviewCard.test.tsx`.

    [ -e client/src/components/employer/PostingPreviewCard.tsx ] || echo MISSING

---

## Group 2 — SkipWait admin console

Order inside the group: the action log first, because every other row in the group writes to it.

### 2.1 `ADMIN-action-log` — P0, lane `admin-action-log`, branch `agent/queue/admin-action-log`

The admin action event shape: actor, action, target kind and id, timestamp, and a reason code, with a
redaction rule that never carries a token, an email body or a hosted session id.
Files: `shared/adminActionLog.ts`, `shared/adminActionLog.test.ts`.

    [ -e shared/adminActionLog.ts ] || echo MISSING

### 2.2 `ADMIN-decision-reasons` — P0, lane `admin-decision-reasons`, branch `agent/queue/admin-decision-reasons`

The enumerated refusal and approval reasons an admin can pick, each with a copy key and the wording a
person reads, so a decision never lands without a stated reason.
Files: `shared/adminDecisionReasons.ts`, `shared/adminDecisionReasons.test.ts`.

    [ -e shared/adminDecisionReasons.ts ] || echo MISSING

### 2.3 `ADMIN-queue-sort` — P1, lane `admin-queue-sort`, branch `agent/queue/admin-queue-sort`

Deterministic ordering of the approval queue: urgent before normal, oldest first inside a band, and a
stable tie-break on id so two admins see the same order.
Files: `shared/adminQueueSort.ts`, `shared/adminQueueSort.test.ts`.

    [ -e shared/adminQueueSort.ts ] || echo MISSING

### 2.4 `ADMIN-audit-diff` — P1, lane `admin-audit-diff`, branch `agent/queue/admin-audit-diff`

A before/after field diff for a decision, with secret-bearing keys dropped by name, so the activity
page can show what changed without leaking a value.
Files: `shared/adminAuditDiff.ts`, `shared/adminAuditDiff.test.ts`.

    [ -e shared/adminAuditDiff.ts ] || echo MISSING

### 2.5 `ADMIN-bulk-limits` — P1, lane `admin-bulk-limits`, branch `agent/queue/admin-bulk-limits`

Bulk decision limits: the maximum batch size, a refusal when a batch mixes kinds, and a refusal for an
empty batch, so a bulk action cannot half-apply.
Files: `shared/adminBulkLimits.ts`, `shared/adminBulkLimits.test.ts`.

    [ -e shared/adminBulkLimits.ts ] || echo MISSING

### 2.6 `ADMIN-money-format` — P1, lane `admin-money-format`, branch `agent/queue/admin-money-format`

Minor-unit money for the admin screens: format with the right currency symbol and no rounding drift,
refuse a currency it does not know rather than printing a bare number.
Files: `shared/adminMoneyFormat.ts`, `shared/adminMoneyFormat.test.ts`.

    [ -e shared/adminMoneyFormat.ts ] || echo MISSING

### 2.7 `ADMIN-search-parse` — P1, lane `admin-search-parse`, branch `agent/queue/admin-search-parse`

The admin search grammar: `id:`, `email:`, `status:` tokens parsed into a typed filter, with an
unknown token refused in plain words instead of silently ignored.
Files: `shared/adminSearchParse.ts`, `shared/adminSearchParse.test.ts`.

    [ -e shared/adminSearchParse.ts ] || echo MISSING

### 2.8 `ADMIN-csv-export` — P1, lane `admin-csv-export`, branch `agent/queue/admin-csv-export`

Deterministic CSV of queue rows, with cells that begin with `=`, `+`, `-` or `@` quoted so a
spreadsheet cannot execute them.
Files: `shared/adminCsvExport.ts`, `shared/adminCsvExport.test.ts`.

    [ -e shared/adminCsvExport.ts ] || echo MISSING

### 2.9 `ADMIN-empty-state` — P1, lane `admin-empty-state`, branch `agent/queue/admin-empty-state`

The empty and error states for the console: nothing waiting, a failed read with a retry, and never a
zero that could be a failed query.
Files: `client/src/components/admin/AdminEmptyState.tsx`, `client/src/components/admin/adminEmptyState.test.tsx`.

    [ -e client/src/components/admin/AdminEmptyState.tsx ] || echo MISSING

### 2.10 `ADMIN-decision-dialog` — P1, lane `admin-decision-dialog`, branch `agent/queue/admin-decision-dialog`

The confirm dialog for a decision: the reason is required, the effect is stated in plain words, and
the confirm button names the action rather than saying OK.
Files: `client/src/components/admin/AdminDecisionDialog.tsx`, `client/src/components/admin/adminDecisionDialog.test.tsx`.

    [ -e client/src/components/admin/AdminDecisionDialog.tsx ] || echo MISSING
