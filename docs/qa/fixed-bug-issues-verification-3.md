# Fixed bug issues: live verification 3 (QA-verify-orphaned-fixed-bug-issues, D-831)

Four open `bug` issues (#3576, #3585, #3586, #3587) are fixed in code on `main` and already in the live
canonical release but still open because nobody verified them on live and closed them. Each is checked below
against live skipwait.me and its live API; the shipped fixes are checked by running the exact shipped tests
on a tree whose files are byte-identical to the live release SHAs (`git diff` empty between `6c6d5c739` /
`4834fab27` and this branch for every named file) and through the CI run on the live commits. Every issue is
closed only where the check passes. No issue is closed on code reading alone.

| Field | Value |
|---|---|
| Checked | 2026-12-20, 05:20–05:35 UTC |
| Live API | `4834fab273644d7b5297f2d8d325fe133c912b99` (`GET /api/health`, `schemaReconciled: true`, `schemaReconcileState: "ready"`) |
| Live web | `6c6d5c73966f6d2880d04136a61e23720aeae11c` (`<meta name="git-commit">` on `/`) |
| Method | `curl` for the API and HTML, a Playwright headless Chromium script (copy of `design/goal-ui/captures/perf-jobs-cold/live-readback.mjs`, throttled 150 ms latency / 200000 bytes/s down / 93750 bytes/s up / 4× CPU, cache disabled) at 390×844 and 1280×900, the shipped Vitest tests on the live-release files, the GitHub Actions API and `gh` |
| Release contents | Every fixing commit is an ancestor of both live SHAs (`git merge-base --is-ancestor`): `ab0476d60`, `2fe073f9d`, `2cdd8b182`, `62cb2d068`, `b44544221` |
| CI on live | CI `50563966447` success on live API `4834fab27`; CI `50580177453` success on live web `6c6d5c739` |

## One row per issue

| Issue | Live check | Result | Live release SHA | Date | Fixing PR | Outcome |
|---|---|---|---|---|---|---|
| #3576 | Shipped `server/skippieSeekerDeps.test.ts` (18/18 pass) plus `fetchJobText` on the live-release file reading `https://www.google.com/about/careers/applications/jobs/results/` | 1,438,043-byte page → 36,779 characters of job text (old 512 KB reader returned null); preview default still 512,000 bytes (`fetchPublicJobLink` default returns `bodyLength: 0`) | API `4834fab27` | 2026-12-20 | #3577 `ab0476d60`, #3608 `2fe073f9d` | verified fixed |
| #3587 | Same bounded reader (issue body names branch `skippy-large-job-pages`): `JOB_PAGE_MAX_BYTES = 2_000_000`, `JOB_PAGE_TIMEOUT_MS = 10_000`; shipped test + live-release `fetchJobText` read above | same 1,438,043-byte page → 36,779 characters; 18/18 shipped tests pass | API `4834fab27` | 2026-12-20 | #3608 `2fe073f9d` | verified fixed |
| #3585 | Signed-out Playwright on `https://skipwait.me/explore/stripe` at 390×844 and 1280×900; count `/api/companies/stripe/jobs` requests; `GET https://skipwait.me/api/companies/stripe/jobs?preferLocation=India` | exactly **one** jobs request per width: `/api/companies/stripe/jobs?preferLocation=India` (200) at 5,944 ms (390) and 7,568 ms (1280), after `/api/locations/default` (5,265 / 6,948 ms); no second `?location=` fetch; API answers `preferredLocation: {"place":"Bengaluru, Karnataka, India","others":0}`, 45 jobs | web `6c6d5c739`, API `4834fab27` | 2026-12-20 | #3620 `2cdd8b182`, #3659 `62cb2d068` (D-753), #3668 `b44544221` | verified fixed |
| #3586 | Signed-out Playwright readback at 390×844 and 1280×900 (zero `/api/notifications` requests; bell renders nothing signed out) plus shipped `client/src/components/shellParts.goal.test.tsx` (31/31, including "opens /notifications and loads the count once after first paint, with no polling timer"), `client/src/pages/explore.test.tsx` (65/65) and `client/src/components/accountMenu.test.tsx` (17/17) | 0 notification requests signed out; bell read waits for `useAfterFirstPaint` (idle callback, 1.2 s fallback) and loads the count once, no polling timer; signed-in live browser read not run (no signed-in QA credentials), the shipped live-tree test is the packet's named check | web `6c6d5c739` | 2026-12-20 | #3620 `2cdd8b182` | verified fixed |

## Detail

### #3576 — Skippy cannot read large job pages such as Google Careers

- **Live-release evidence:** `server/skippieSeekerDeps.test.ts` passes 18/18 on the tree identical to the
  live API release `4834fab27` (`git diff 4834fab27 HEAD` empty for `server/skippieSeekerDeps.ts`,
  `server/skippieSeekerDeps.test.ts` and `server/jobLinkPreview.ts`). The live-release `fetchJobText` read
  `https://www.google.com/about/careers/applications/jobs/results/`: the page is **1,438,043 bytes** (above
  the old 512 KB cap and below the 2 MB bound) and `fetchJobText` returned **36,779 characters** starting
  "Search Jobs — Google Careers". `fetchPublicJobLink` with its default options still returned an empty body
  at `PUBLIC_JOB_LINK_MAX_BYTES = 512_000`, so the preview endpoint's limit is unchanged.
- **Fix:** `JOB_PAGE_MAX_BYTES = 2_000_000`, `JOB_PAGE_TIMEOUT_MS = 10_000` in `server/skippieSeekerDeps.ts`;
  PR #3577 (`ab0476d60`) and PR #3608 (`2fe073f9d`, `SKIPPY-large-job-pages`). **Outcome:** verified fixed.

### #3587 — SKIPPY-3576: the job-page reader refused anything over 512 KB

- Same fix and live-release check as #3576; the issue body names branch `skippy-large-job-pages` (PR #3608).
  **Outcome:** verified fixed.

### #3585 — PERF-jobs-cold: the company page fetched its first jobs page twice

- **Live check:** signed out at 390×844 and 1280×900 on `https://skipwait.me/explore/stripe`, the company
  page made **one** `/api/companies/stripe/jobs` request per width:
  `/api/companies/stripe/jobs?preferLocation=India` (HTTP 200) at 5,944 ms (390) / 7,568 ms (1280), after
  `/api/locations/default` settled at 5,265 / 6,948 ms. No second `?location=Bengaluru…` request occurred
  (the readback before the D-753 fix showed two requests, at 7,247 ms and 8,334 ms at 390).
- **API readback:** `GET https://skipwait.me/api/companies/stripe/jobs?preferLocation=India` returns
  `preferredLocation: {"place":"Bengaluru, Karnataka, India","others":0}` with 45 jobs, so the preferred
  place is applied on the first request in the same response.
- **Fix:** PR #3620 (`2cdd8b182`, single fetch after the location default), PR #3659 (`62cb2d068`, D-753
  server-side `preferLocation` + client first request), PR #3668 (`b44544221`). **Outcome:** verified fixed.

### #3586 — PERF-jobs-cold: the notification badge raced the job list on first paint

- **Live check:** signed out at 390×844 and 1280×900 the readback recorded **zero** `/api/notifications`
  requests (the bell renders nothing signed out). On the tree identical to the live web release `6c6d5c739`
  the shipped `client/src/components/shellParts.goal.test.tsx` passes 31/31, including "opens /notifications
  and loads the count once after first paint, with no polling timer"; `client/src/pages/explore.test.tsx`
  (65/65) and `client/src/components/accountMenu.test.tsx` (17/17), updated to wait for the after-first-paint
  load, also pass. The bell read is gated by `useAfterFirstPaint` (`client/src/lib/useAfterFirstPaint.ts`,
  idle callback with a 1,200 ms fallback) in `client/src/components/NotificationBell.tsx`. A signed-in live
  browser read was not run in this session (no signed-in QA credentials); the shipped test on the live-release
  tree is the check the packet names.
- **Fix:** PR #3620 (`2cdd8b182`). **Outcome:** verified fixed.
