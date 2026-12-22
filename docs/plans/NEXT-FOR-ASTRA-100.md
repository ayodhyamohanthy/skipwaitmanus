# Build queue: 100 verified build rows

Ten groups of ten. Every row is a slice of an outcome the owner already owns, produces working code
on its own, names the files that must exist, and carries a one-line check. Every identifier below was
searched on main `037648f4f` with `git grep -li` and returned nothing.

Every row names the outcome a person would notice, in the row itself. A row that cannot name one is
not in this file.

Take the highest row that is free. P0 first, then P1, then P2. Inside a tier the row that unblocks
the most others comes first. Run the row's check before you write: `MISSING` means it is still free.

Rules: work on the row's own branch, keep the row's required checks, run the row's own tests before
pushing, report the branch head. Nothing to main while the push freeze stands. Do not change a price,
a band or a threshold; take the value from existing config or stop and ask.

---

## Group 1 — Employer portal (login and urgent job posting)

### 1.1 `EMPLOYER-posting-draft` — P0, lane `employer-posting-draft`

Outcome: an employer fills in a job posting and is told what is wrong before it is saved, instead of
being refused after they publish.

A draft posting is validated before it can be saved: title length, location required, salary range
with minimum not above maximum, currency taken from the price-book selector rather than typed.
Files: `shared/postingDraft.ts`, `shared/postingDraft.test.ts`.

    [ -e shared/postingDraft.ts ] || echo MISSING

### 1.2 `EMPLOYER-posting-expiry` — P0, lane `employer-posting-expiry`

Outcome: a posting closes on its own date, and the employer and the seeker both see when that is.

Default 30 days, a past date refused, a window over 90 days refused, `isOpenAt(posting, now)` pure so
the list, the page and the sitemap agree.
Files: `shared/postingExpiry.ts`, `shared/postingExpiry.test.ts`.

    [ -e shared/postingExpiry.ts ] || echo MISSING

### 1.3 `EMPLOYER-urgent-posting` — P0, lane `employer-urgent-posting`

Outcome: an employer marks a role urgent and it is treated as urgent everywhere for a set window.

Default 72 hours, a past deadline or a window over 30 days refused, `isUrgentAt(posting, now)` pure.
Boundary: this contract only; another lane builds the posting path itself.
Files: `shared/urgentPosting.ts`, `shared/urgentPosting.test.ts`.

    [ -e shared/urgentPosting.ts ] || echo MISSING

### 1.4 `EMPLOYER-publish-gate` — P0, lane `employer-publish-gate`

Outcome: an employer taps Publish and either the role goes live, or they are told the one thing
missing (a draft error, an unverified company, no seat left).

The gate composes the three refusals in one place with a single plain reason for each.
Files: `shared/postingPublishGate.ts`, `shared/postingPublishGate.test.ts`.

    [ -e shared/postingPublishGate.ts ] || echo MISSING

### 1.5 `EMPLOYER-applicant-stage` — P1, lane `employer-applicant-stage`

Outcome: an employer moves an applicant from reviewing to interviewed to offered, and cannot make a
move the product does not allow.

Files: `shared/applicantStage.ts`, `shared/applicantStage.test.ts`.

    [ -e shared/applicantStage.ts ] || echo MISSING

### 1.6 `EMPLOYER-proration` — P1, lane `employer-proration`

Outcome: an employer upgrading mid-month sees the exact amount they will be charged before paying.

Proration in minor units against the existing banded catalog; a mid-cycle downgrade and a
post-renewal proration are refused.
Files: `shared/employerProration.ts`, `shared/employerProration.test.ts`.

    [ -e shared/employerProration.ts ] || echo MISSING

### 1.7 `EMPLOYER-seats` — P1, lane `employer-seats`

Outcome: an employer adds a teammate and is told, in plain words, when the plan has no seat left.

Active seats plus pending invites count against the allowance; removing a member frees a seat at once.
Files: `shared/employerSeats.ts`, `shared/employerSeats.test.ts`.

    [ -e shared/employerSeats.ts ] || echo MISSING

### 1.8 `EMPLOYER-company-check` — P1, lane `employer-company-check`

Outcome: a company that has not been verified cannot post an urgent role, and the employer sees why.

Verification states (unverified, pending, verified, refused) and what a poster may do in each.
Files: `shared/employerCompanyCheck.ts`, `shared/employerCompanyCheck.test.ts`.

    [ -e shared/employerCompanyCheck.ts ] || echo MISSING

### 1.9 `EMPLOYER-urgent-badge` — P1, lane `employer-urgent-badge`

Outcome: the employer sees how long their urgency lasts, and when it has run out.

Remaining window in plain words, an expired state, an accessible name that does not rely on colour.
Files: `client/src/components/employer/UrgentPostingBadge.tsx`, `client/src/components/employer/urgentPostingBadge.test.tsx`.

    [ -e client/src/components/employer/UrgentPostingBadge.tsx ] || echo MISSING

### 1.10 `EMPLOYER-posting-preview` — P1, lane `employer-posting-preview`

Outcome: the employer sees their posting the way a seeker will see it before it goes live.

Title, company, urgency and expiry, with honest empty states for a draft with no company or no salary.
Files: `client/src/components/employer/PostingPreviewCard.tsx`, `client/src/components/employer/postingPreviewCard.test.tsx`.

    [ -e client/src/components/employer/PostingPreviewCard.tsx ] || echo MISSING

---

## Group 2 — SkipWait admin console

### 2.1 `ADMIN-action-log` — P0, lane `admin-action-log`

Outcome: the admin activity page shows who did what, and no row in it can leak a token, an email body
or a hosted session id.

Actor, action, target kind and id, timestamp, reason code, plus the redaction rule.
Files: `shared/adminActionLog.ts`, `shared/adminActionLog.test.ts`.

    [ -e shared/adminActionLog.ts ] || echo MISSING

### 2.2 `ADMIN-decision-reasons` — P0, lane `admin-decision-reasons`

Outcome: an admin cannot refuse or approve a request without saying why, and the applicant reads that
reason in plain words.

The enumerated reasons, each with its copy key and the wording a person sees.
Files: `shared/adminDecisionReasons.ts`, `shared/adminDecisionReasons.test.ts`.

    [ -e shared/adminDecisionReasons.ts ] || echo MISSING

### 2.3 `ADMIN-queue-sort` — P0, lane `admin-queue-sort`

Outcome: two admins opening the queue see the same order, with urgent requests first.

Urgent before normal, oldest first inside a band, stable tie-break on id.
Files: `shared/adminQueueSort.ts`, `shared/adminQueueSort.test.ts`.

    [ -e shared/adminQueueSort.ts ] || echo MISSING

### 2.4 `ADMIN-queue-counts` — P1, lane `admin-queue-counts`

Outcome: the top of the console says how much is waiting, how much of it is urgent, and how old the
oldest item is.

Files: `shared/adminQueueCounts.ts`, `shared/adminQueueCounts.test.ts`.

    [ -e shared/adminQueueCounts.ts ] || echo MISSING

### 2.5 `ADMIN-queue-filters` — P1, lane `admin-queue-filters`

Outcome: an admin narrows the queue by kind, urgency and age instead of scrolling it.

Files: `client/src/components/admin/AdminQueueFilters.tsx`, `client/src/components/admin/adminQueueFilters.test.tsx`.

    [ -e client/src/components/admin/AdminQueueFilters.tsx ] || echo MISSING

### 2.6 `ADMIN-decision-dialog` — P1, lane `admin-decision-dialog`

Outcome: an admin confirming a decision sees what it does, must pick a reason, and the button names
the action rather than saying OK.

Files: `client/src/components/admin/AdminDecisionDialog.tsx`, `client/src/components/admin/adminDecisionDialog.test.tsx`.

    [ -e client/src/components/admin/AdminDecisionDialog.tsx ] || echo MISSING

### 2.7 `ADMIN-decision-receipt` — P1, lane `admin-decision-receipt`

Outcome: the applicant sees a receipt of the decision with its reason, and never an unconfirmed one.

Files: `client/src/components/admin/DecisionReceipt.tsx`, `client/src/components/admin/decisionReceipt.test.tsx`.

    [ -e client/src/components/admin/DecisionReceipt.tsx ] || echo MISSING

### 2.8 `ADMIN-audit-diff` — P1, lane `admin-audit-diff`

Outcome: the activity page shows what changed in a decision, without printing a secret value.

Before/after field diff with secret-bearing keys dropped by name.
Files: `shared/adminAuditDiff.ts`, `shared/adminAuditDiff.test.ts`.

    [ -e shared/adminAuditDiff.ts ] || echo MISSING

### 2.9 `ADMIN-csv-export` — P1, lane `admin-csv-export`

Outcome: an admin downloads the queue to review offline, and a cell that starts with `=` cannot run in
a spreadsheet.

Files: `shared/adminCsvExport.ts`, `shared/adminCsvExport.test.ts`.

    [ -e shared/adminCsvExport.ts ] || echo MISSING

### 2.10 `ADMIN-applicant-notice` — P1, lane `admin-applicant-notice`

Outcome: the person waiting on a decision is told the outcome and the reason, in the same words the
admin picked, with no internal note in it.

Files: `shared/adminDecisionNotice.ts`, `shared/adminDecisionNotice.test.ts`.

    [ -e shared/adminDecisionNotice.ts ] || echo MISSING

---

## Cut in the second pass, with the reason

- `ADMIN-money-format` — a formatter with no feature behind it. Money on the admin screens can format
  with what already exists; nothing a person notices is waiting on this file.
- `ADMIN-search-parse` — a query grammar for a search box that is not the first thing the console
  needs. It can come back when a named feature is the admin search.
- `ADMIN-empty-state` — a helper that only matters once the console has real traffic; the queue counts
  row covers what the top of the screen must say.
- `ADMIN-bulk-limits` — bulk decisions are not a feature anyone has asked to use yet, and a limit file
  with no bulk action is scaffolding.
- `EMPLOYER-login-audit` — the employer activity surface already exists (`client/src/components/employer/employerData.ts`
  carries employer activity), so this would be a second shape for something already shown.
