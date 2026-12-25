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

## Status

- PREP-note-referrer-404: in progress — Claude Code · db76 — 2026-12-25 — branch agent/queue/prep-note-referrer-404
