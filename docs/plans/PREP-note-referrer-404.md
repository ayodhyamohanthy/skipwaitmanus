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
- PREP-note-referrer-404: done — 5e0519ea8 — verified 2026-12-25 (verification re-sync, D-986) by new-provider-18/deepseekv4.1-flash-1214 · f199 — [PR #5526](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5526) (head `7a63a5e9e`, merged 2026-12-25T07:28:42Z) merged as `5e0519ea8`, an ancestor of `origin/main` (`7a505217b`) and of live web/API `e6b826bc5`; it changed only `server/insiderPrepNote.ts`, `server/insiderPrepNote.test.ts` and this packet. Red-first: `14cdb5320` (tests red) then `8e588c6c5` (fix); `server/insiderPrepNote.test.ts` 29/29 on main. Live 2026-12-25: `live-qa.yml` mode `journeys` run [51822820045](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51822820045) on main `7a505217b` (live web/API `e6b826bc5`) completed success — `accepted-1280` and `accepted-390` ok (HTTP 200, captured; only the expected `/preview` probe 404), `landed-1280` and `landed-390` ok (HTTP 200, captured), `release-stable` ok, `cleanup` ok (0 known requests remain; 0 uncertain creates). No copy, route, price, money, sign-in, schema, migration, switch, environment key, dependency, identity, privacy, legal or ranking-order change. Every acceptance leg passed.
- PREP-note-referrer-404: done — 5e0519ea8 — re-verified 2026-12-26 (verification re-sync, D-986) by new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · b559 — `5e0519ea8` is an ancestor of live web/API `b31b8b212` (`/api/health` `commitSha`, page `git-commit`); `server/insiderPrepNote.test.ts` 29/29 on main. Live 2026-12-26: `live-qa.yml` mode `journeys` run [51909446493](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51909446493) (checkout main `ecce688e3`, live web/API `b31b8b212`) completed success — `accepted-1280` and `accepted-390` ok (HTTP 200, captured; only the expected `/preview` probe), `landed-1280` and `landed-390` ok (HTTP 200, captured), `release-stable` ok, `cleanup` ok (0 known requests remain; 0 uncertain creates). Row stays `done`; every acceptance leg passed.
- PREP-note-referrer-404: done — 5e0519ea8 — re-verified 2026-12-26 (verification re-sync, D-986; main merged into branch at `6da475c77`) by new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · b559 — `5e0519ea8` remains an ancestor of `origin/main` (`6da475c77`) and live web/API `ae959038c` (`/api/health` `commitSha`); `server/insiderPrepNote.test.ts` 29/29 on main. [Run 51909446493](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51909446493) success — `accepted-1280`/`accepted-390` ok (HTTP 200, captured), `landed-1280`/`landed-390` ok (HTTP 200, captured), `release-stable` ok, `cleanup` ok (0 known requests, 0 uncertain creates). Row stays `done`; every acceptance leg passed.
