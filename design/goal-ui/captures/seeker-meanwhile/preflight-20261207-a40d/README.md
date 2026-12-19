# Meanwhile release preflight — December 7, 2026, a40d

Task `SEEKER-meanwhile-release`; official session `GPT-6.1 Sol · a40d`;
[existing draft PR #2295](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2295).
Predecessor QA work and evidence are retained. This receipt records actual public
reads and visitor baseline captures; release acceptance remains incomplete.
`MEANWHILE_ENABLED=false`.

## Observed public reads

[public-readback.json](public-readback.json) records the request paths, selected
public fields, HTTP/cache headers and per-request UTC times. The observed window
is **2026-12-07 10:14:47.463–10:15:04.483 UTC**.

- Canonical API readiness returned HTTP 200, `ready`, at
  `7ed5ab278aaa5091d61a06a718c05245f3609d4f` before and after these reads.
- The directory metadata had 16 companies with at least one different company
  sharing the exact normalized industry and a function. Every corresponding
  company-detail read returned HTTP 200 with a presence verdict.
- Only `skipwait` and `tcs` among those possible alternatives returned
  `referrerPresence: "present"`. This is presence, not current free capacity.
- `/api/jobs/results?q=skipwait.me&offset=0` and
  `/api/jobs/results?q=TCS&offset=0` both returned HTTP 200, `total: 0`,
  `jobs: []` and `nextOffset: null`. These are the observed eligible search
  snapshots, not a statement about all stored jobs or real-world vacancies.
- `/api/companies/wipro/similar?q=engineer&loc=India` returned HTTP 404 with
  `Cache-Control: no-store`, matching the off state. It is not an empty enabled
  response.

No eligible live target/candidate/job pair was proven. Public presence includes
paused or full employees; the public result contract supplies no per-source
fetch time. Current capacity and the one-hour source-freshness requirement remain
unverified. No source refresh, company/job/employee creation, industry change or
business write was used to manufacture evidence.

[identity-after.json](identity-after.json) separately records a canonical homepage
read at **10:19:46.366–10:19:48.693 UTC**, HTTP 200, with frontend identity
`e03c21628b828605ff3f708091f2fdfd148ff330`. This later identity read does not
establish a stable frontend/API browser journey or pin every screenshot to it.

## Inspected visitor baseline captures

Canonical page: <https://skipwait.me/explore/wipro>. These are actual signed-out
browser pixels, without a fixture response or a true-switch preview transform.
Relevant existing render entries are `client/src/pages/ExploreCompany.tsx` and
`client/src/pages/explore/CompanyJobs.tsx`; the optional feature component is
`client/src/pages/explore/MeanwhileCompanies.tsx`.

| Capture | Viewport | Observed result |
|---|---|---|
| [wipro-1280.png](wipro-1280.png) | 1280 × 720 | The original **Ask for a referral** action is visible; the waiting explanation and unavailable careers-list message are visible. |
| [wipro-390.png](wipro-390.png) | 390 × 844 | The original action remains visible, with wrapping text and the mobile navigation. |
| [wipro-320.png](wipro-320.png) | 320 × 640 | The original action remains visible. A horizontal scroll indicator is visible; no zero-overflow pass is claimed. |

Accessibility-tree inspection timed out on both the normal and recovery paths.
Keyboard/screen-reader operation and DOM overflow measurements therefore remain
unverified. The visible scroll indicator is retained for investigation, without
claiming its underlying cause. No signed-in, enabled-state, alternative-company,
filter-success, error/offline or language/Unicode acceptance is claimed by these
baseline images. They do not replace the packet's complete journey matrix.

## Release outcome and remaining proof

The real-data preflight has not passed. Keep the carrier draft and release row
`todo`; this evidence does not authorize activation or certify a finished release.
The remaining gates are a real eligible pair with capacity and fresh-source
proof; complete visitor/seeker and accessible 320/390/1280 preflight; protected
verification deployment on green required CI; actual enabled canonical journeys;
and a full 24-hour production Sentry interval scoped to the separately expected
frontend/API releases, with UTC start/end, results and rollback decision.

No enabled deployment or Sentry watch was started here. This short public-read
window is not a clean production day. Missing acceptance alone is not a
founder-account dependency. Local integration checks and the new PR-head CI result
are recorded separately in the packet and PR.
