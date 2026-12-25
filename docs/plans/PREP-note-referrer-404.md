# PREP-note-referrer-404

**Status:** todo · **Lane:** prep-note-referrer-404 · **Branch:** agent/queue/prep-note-referrer-404

## Problem

The referrer's accepted conversation page renders `InsiderPrepNoteCard`
(`client/src/pages/conversation/ReferrerConversation.tsx:390`), which reads
`GET /api/company-referrals/:requestId/prep-note`
(`client/src/components/referrer/InsiderPrepNoteCard.tsx:31`). On the signed-in live-qa journey
(run 51593005683, 24 Dec 2026, main `c4f5ce2bc`), the demo referrer's accepted conversation capture
`accepted-1280` failed with `404 GET /api/company-referrals/269/prep-note` and a console error,
stopping the journey before it reached `/landed`.

The route (`server/insiderPrepNote.ts`) answers 404 `not_available` when `authorizedContext` refuses:
the caller is not the request's referrer, the status is not a referrer document-access status, the
profile is not a verified employee of the job's company domain, the latest `approved` transition's
actor is not the caller, or a blocked counterpart exists. The exact failing check is not yet
diagnosed.

## Acceptance

- The demo referrer's accepted conversation page loads the prep-note card without a 404 console
  error: the route answers 200 with `{ note: null }` or the stored note for the demo referrer.
- A red-first test pins the failing condition and the fix; no copy, route, price, money or sign-in
  behaviour changes.
- The signed-in live-qa journey (`live-qa.yml` mode `journeys`) reaches and captures `/landed` at
  1280 and 390.

## Diagnosis (25 Dec 2026)

The failing check was the employee check in `authorizedContext`:

- The route required `isVerifiedEmployeeOfCompany(profile, jobs.company)`, which compares one exact domain.
- The demo referrer's work email is on `reviewer.skipwait.me`. A sandbox request names any company (D-393 (a)), so the check could never pass for the demo referrer.
- Accepting the request (`oneClickReviewReferralRequest`) and opening its conversation (`getClaimedCompanyReferralDetail`) both apply the D-393 sandbox rule and the company's listed domain family. The prep note, shown on that same accepted page, did not.

Fix (`server/insiderPrepNote.ts`): the route now asks the same question.

- `sandboxAllowsReferrerAction` applies: only the demo referrer acts on a sandbox request, and never on a real one.
- A sandbox request needs no employment check.
- A real request needs a verified employee of the company's listed domain family.
- The assigned-referrer, access-status, own-latest-acceptance and block checks are unchanged.

Red-first tests in `server/insiderPrepNote.test.ts`:

- the demo referrer reads and sends on a sandbox request;
- a real referrer is refused on a sandbox request, and the demo referrer on a real one;
- a referrer verified at a sibling listed domain is accepted, while an unlisted company or another domain is refused.

## Status

- PREP-note-referrer-404: in progress — Claude Code · db76 — 2026-12-25 — branch agent/queue/prep-note-referrer-404
