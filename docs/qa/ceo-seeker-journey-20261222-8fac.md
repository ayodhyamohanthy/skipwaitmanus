# Seeker journey: read-only CEO audit, 22 Dec 2026

**Session:** GPT-6.1 Sol · 8fac. **Assignment:** authenticated `NEXT: CEO REVIEW`
standby; no runtime row claimed. Evidence preservation only, not a repair or release.
Preflight base `e623838a925bb008fe1173822d1ba49917d0348a`; audit/docs base
`f53d49d7f25eaacab943184c7c2ef8a6328b167b` on
`docs/ceo-seeker-journey-20261222-8fac`.

Read: [D-437/D-442/D-443/D-454/D-528](../DECISIONS.md),
[D-1111](../decisions/D-1111.md), [D-1112](../decisions/D-1112.md),
[D-1113](../decisions/D-1113.md), [D-1114](../decisions/D-1114.md),
[D-1117](../decisions/D-1117.md), [D-1118](../decisions/D-1118.md).
These observations do not reclassify or complete their work.

**Human:** A seeker closing a referral drawer wants to continue comparing jobs, fears
losing their place and expects to return to the same job. Reducing repeated navigation
uses Fogg's effort/ability principle and preserves genuine endowed progress (Nunes &
Drèze 2006), both cited in [PSYCHOLOGY](../PSYCHOLOGY.md). They would thank us for
preserving their place, not for manufacturing progress. Relevant growth loop: L6.

**10/10 target, not a pass:** keyboard opening and every dismissal return to the
connected opener (or a sensible fallback), retaining search/location and position;
visible focus, understandable screen-reader state, no trap, and usable pointer/touch
controls. Signed-in desktop/phone, supported languages, narrow/tablet/platform variants,
slow/offline, empty and error paths still need their own evidence.
Locked UI sources are [DESIGN](../../DESIGN.md) and
[DEVICE_PRINCIPLES](../design/DEVICE_PRINCIPLES.md). Bundled Refero Design
`references/craft-details.md` §1 supplies focus-visible/never-remove-focus-without-a-
replacement guidance only; no redesign, generated imagery or live Refero research is claimed.

## What was actually read

Clean, signed-out Chromium contexts used **1280×900** and **390×844** (phone touch/mobile
emulation, not a real-device check), locale `en-US`, with `window.__swQaTraffic = true`.
Browser requests other than GET/HEAD/OPTIONS were aborted. Recorded blocked attempts
include telemetry, One Tap ceremony and `/api/job-link/preview`.

| Run start (UTC, 2026-12-22) | Observed web `git-commit` | Observed API readiness commit |
| --- | --- | --- |
| Reconnaissance 13:49:17.697 | `b61c9ccf5884b69d7313ef57d89aa61f9bb2677d` | `a1ab409da1b5fe414d93af1faff41345e8451735` (200, ready) |
| Journey 13:56:53.516 | `b61c9ccf5884b69d7313ef57d89aa61f9bb2677d` | Not sampled by this script; do not infer from reconnaissance |
| Focus 14:04:54.637 | `a1ab409da1b5fe414d93af1faff41345e8451735` | `e623838a925bb008fe1173822d1ba49917d0348a` (200, ready) |

Each row covers both viewports. These independent readbacks are not exact-head CI,
deployment convergence or fixed-release proof.

- **77 recorded browser API responses, all 200:** 16 reconnaissance + 45 journey +
  16 focus; direct health reads are additional, not counted in 77.
- **Zero recorded uncaught page errors** in the instrumented reconnaissance/journey
  runs. The focus script did not collect page errors: no broader zero-error claim.
- **Zero horizontal overflow in 22 measured reconnaissance/journey snapshots**
  (4 + 18; scroll width equalled viewport width). Focus captures have no overflow
  measurement; no all-device, clipped-text or accessibility-conformance pass is implied.
- Actual path: landing → `product designer` search → Sarvam AI result's referral
  drawer → Escape → real catalog job detail (`AI Phone - Product Designer`, Act,
  job 506328) → `/ask` with that posting's link → plans explanation expanded.
  Desktop used **See all jobs**; phone navigated the existing `/jobs` route with the
  same query when that link was absent. This is not one uninterrupted phone CTA path.
- `Sign in and send` and `Claim Mid to Senior` were inspected/focused, **not activated**.
  Provider-preview-dependent company/job resolution was **not tested** because its POST
  was blocked. No sign-in, email, signup, send, messaging, checkout or payment occurred.
- Automatic currency is intentional, not a toggle gap: the newer 19 Dec owner direction
  is reflected in [source change `c58a40cf3`](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/c58a40cf3564fe8e04202c8ed41a85843c34dca1)
  and [PlansV2](../../client/src/pages/PlansV2.tsx). No currency, price or money-rule change is proposed.

[Sanitized journey/recon summary](ceo-seeker-journey-20261222-8fac/journey-summary.json)
preserves the counts and measurements, not raw page text or wholesale logs. Original
journey/recon screenshots and scripts remain local audit material; only the six focus
PNGs below are included here.

## Finding: Escape loses the search-result opener

At `/explore?q=product+designer&location=India`, focus the **Ask for a referral**
BUTTON in **Sarvam AI · Bengaluru**, press Enter, wait for **Request a referral**,
then Escape and the close animation. In both viewports:

`BUTTON “Ask for a referral” → dialog INPUT → Escape → BODY → Tab → A “Skip to main content”`.

`triggerFocused` is false after closing. Search/location remain in the URL, but the next
Tab restarts at the skip link rather than continuing from that result.
[Focus JSON](ceo-seeker-journey-20261222-8fac/focus-results.json) records active elements,
coordinates, HTTP results and release identities; screenshots alone cannot prove DOM focus.
The existing [GoalDrawer/GoalSheet contract §4.10](../plans/D-048-phase-2-spec.md#410-goaldrawer--goalsheet--source-find-a-referralcss42-105127-141-referral-queuecss201-227-page-findmjs48-95-briefmd275-280725751)
explicitly requires “Esc closes; focus returns to the trigger.” This is an observed
contract gap, not a new interaction policy or a proven root-cause diagnosis.

| Viewport | Opener | After Escape | Next Tab |
| --- | --- | --- | --- |
| 1280×900 | [PNG](ceo-seeker-journey-20261222-8fac/1280-focus-opener.png) | [PNG](ceo-seeker-journey-20261222-8fac/1280-focus-after-escape.png) | [PNG](ceo-seeker-journey-20261222-8fac/1280-focus-next-tab.png) |
| 390×844 | [PNG](ceo-seeker-journey-20261222-8fac/390-focus-opener.png) | [PNG](ceo-seeker-journey-20261222-8fac/390-focus-after-escape.png) | [PNG](ceo-seeker-journey-20261222-8fac/390-focus-next-tab.png) |

Precise source boundary at the docs base: [SearchJobList.tsx](../../client/src/pages/explore/SearchJobList.tsx):31
opens through [Explore.tsx](../../client/src/pages/Explore.tsx):207–237,282–285 →
[ExploreAskDrawer.tsx](../../client/src/pages/explore/ExploreAskDrawer.tsx):42 →
[AskDrawer.tsx](../../client/src/pages/explore/AskDrawer.tsx):222 →
[GoalDrawer.tsx](../../client/src/components/goal/GoalDrawer.tsx):43–67. The shared
drawer renders controlled Radix content without a `Dialog.Trigger` or explicit opener
restoration handler. This identifies the investigation boundary, not a proven root-cause
repair; **no source fix is claimed**.

**Recommendation: investigate a bounded focus-return repair, ~7/10**, because the reset
is repeatable at both widths and adds avoidable keyboard effort. **Counterargument:**
the reset does not itself prevent pointer/touch continuation, and keyboard users can
recover via the skip link; this is limited continuity loss, not demonstrated P0 breakage.
Pointer/touch-specific dismissal was not independently proven here. No conversion impact
has been measured. Suggested repair metric: exact-opener restoration and forward Tab
continuity after each close path, without search, scroll or modal regressions.

## Ownership, reproduction and remaining acceptance

Exclude existing overlap: [#4683 SEARCH-universal-acceptance](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4683),
[#4713 accessible ask names](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4713),
`ASK-usable-while-signin`, `P1-ask-link-reachability-line` and company touch-target work.
The saved 14:06 UTC PR-title/queue filters were narrow discovery. Primary's later Git-only
duplicate search found no focus-return registration across the queue, decisions or remote
registration commits. **Unreadable PR metadata remains uncertainty**, so this is not a
complete duplicate or file-ownership clearance. This branch registers the unbuilt
[`EXPLORE-drawer-focus-return`](../plans/EXPLORE-drawer-focus-return.md) row under
[D-1122](../decisions/D-1122.md); the registration is not landed, and no runtime row is claimed.

Primary's coordination handoff records publication blocked at **13:52 UTC** by shared
GraphQL **and** REST quotas. **Coordination was not delivered.** The later read-only
duplicate snapshot is not evidence that publishing succeeded; no retry/poll is claimed.

[focus-check.md](ceo-seeker-journey-20261222-8fac/focus-check.md) documents the original
capture procedure in one JavaScript fence, adapting only Playwright resolution from this
repository (or an optional existing checkout), a required new output directory and relative
capture filenames. **No executable script is committed.**
Prerequisites: repo Node version, existing `playwright` dependency and its already-installed
Chromium; **no install**. When choosing an authorized live read-only rerun, first copy the
document's fenced JavaScript verbatim to a local, untracked `focus-check.mjs` in the same
evidence directory; do not commit that extracted executable. Then, from the repository root:

```sh
node docs/qa/ceo-seeker-journey-20261222-8fac/focus-check.mjs /path/to/new-output-directory
# If this worktree has no dependencies, use an already-installed checkout as argument 2:
node docs/qa/ceo-seeker-journey-20261222-8fac/focus-check.mjs /path/to/new-output-directory /path/to/existing-checkout
```

The output directory must not exist. **The fenced JavaScript was syntax-checked after
extraction to an approved temporary file; static evidence checks passed; no live rerun
occurred.** Actual dependency resolution fails with `MODULE_NOT_FOUND` in this fresh docs
worktree. A separate `createRequire(path.join(checkout, 'package.json')).resolve('playwright')`
check succeeds against the existing root checkout, without importing Playwright, launching
a browser or making network requests. This proves dependency resolution only, not Chromium
availability or successful execution. The documented adapter records observations, not a
passing focus assertion; the live Sarvam row must still uniquely match or the run cannot complete.

Remaining: publish the coordination/evidence and registration through the protected docs path
with required CI; recheck duplicates/ownership before runtime assignment; reproduce
red then test every close path and sensible fallback; prove exact-release desktop/phone
focus continuity, screen-reader/keyboard behavior and authorized signed-in journeys.
Preview resolution, sign-in/return preservation, sends and test-mode payment acceptance
remain separate. No required-CI pass, live fix, signed-in/money completion, full-surface
10/10, Gauge 8/8 or Agent 4/4 is claimed.

## Publication handoff (not release)

- Git push output confirmed evidence checkpoint `3666be626` and registration `e3d4a3fc6`
  pushed to `docs/ceo-seeker-journey-20261222-8fac`. The audit/registration delta changes
  no runtime code; incoming main changes are not this audit's implementation.
- At **2026-12-22T14:44:39Z**, REST `POST /repos/ayodhyamohanthy/skipwaitmanus/pulls`
  returned **403, API rate limit exceeded**. **No PR was created**; auto-merge is
  unavailable and required CI for this docs branch is **unverified / not run**.
  The earlier 13:52 UTC coordination-comment attempt also returned 403 and was not delivered.
- D-1122 was unique at the last full fetched-ref scan, not guaranteed unique afterward.
  The focus-return row remains `todo` on this branch only, not merged into main or
  claimable yet. Registration and merge checks prove no runtime repair or release.
- Resume as **`GPT-6.1 Sol · 8fac`**, on the same docs branch. When GitHub quota permits,
  refresh `origin/main`, decision-ID uniqueness and overlap/ownership; create the protected
  docs PR and enable auto-merge subject to green required CI. Do not mark runtime work
  done. Then rerun the current-instruction preflight and claim using that exact identity.
  No repeated API reads or polling are authorized by this handoff.
