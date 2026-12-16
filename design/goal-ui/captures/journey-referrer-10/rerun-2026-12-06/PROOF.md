# Referrer journey re-run — December 6, 2026

**Verdict: not 10/10. Warm referrer outreach remains gated.** The UI-driven journey failed the existing slow-4G Inbox budget. A passing navigation scan, API journey or accessibility scan does not override that failure or prove a real referral outcome.

## Scope and release identity

- Task: `JOURNEY-referrer-10`; official takeover `f508c028442bfc460c6d6cab3b316b0d11ca72d2`, session `GPT-6.1 Sol · 0b50`.
- Current-main read/integration: `ede804342b3d00e76031d0f8791f902431087080` / `e9986adc981ef00724c5f012b1b80e4c576643ee`. The predecessor carrier held claims only, not a prior implementation or PR. Existing run-1 evidence and the merged fix outcomes were inspected before dispatch.
- Canonical API: `ede804342b3d00e76031d0f8791f902431087080`, health and readiness HTTP 200, ready.
- Canonical web: `042d9c1d808664a12dbbc80fee2544895e63baaa` from its `git-commit` meta.
- Every completed run below recorded this same web/API pair. The UI and privacy runners also required the pair to remain unchanged during their runs. Different web/API SHAs are stated separately, not presented as one identical commit.
- No product source, flag, dependency, price, legal text, provider setting or real payment changed. Credentials stayed in the existing Actions secret transport. Only the established demo identities and sandbox request path were used for writes.

Human: an employee following a referral link wants a quick private decision, fears charges and irreversible mistakes, and expects to stop or pass without pressure. Uncertainty reduction and reduced effort (`docs/PSYCHOLOGY.md`, D-454) mean exposing this failure rather than calling a green API check a good first experience. Gauge and Agent scores are not claimed as achieved.

## Completed runs

| Mode | Run / workflow source | Actual result |
| --- | --- | --- |
| Referrer UI journey | [47603184132](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47603184132), source `f508c0284` | **43/44 checks passed.** Inbox usable at 5,305 ms on slow 4G exceeds 5,000 ms; LCP 3,332 ms is within the separate 4,000 ms limit. Home LCP 3,252 ms and usable 3,238 ms pass. Both created requests were withdrawn; none remains or was marked referred. |
| Referrer navigation | [47603205898](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47603205898), source `ede804342` | **14/14 routes passed** at 1280 and 390, including account-menu checks. |
| Accessibility | [47603570634](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47603570634), source `f508c0284` | **10/10 referrer routes passed** at 1280/390; 30/30 across all scanned audiences. Work-email selection and keyboard reach to Accept/Pass passed; no reported axe violations. The run-owned request was withdrawn with its keyed debit/refund and no remainder. |
| Privacy and ledger journeys | [47603877252](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47603877252), source `e9986adc9` | **45/45 steps passed.** Document locked before acceptance and after Step back; accepted access works; cross-role/non-owner denials hold. One keyed cycle debit per request, eligible withdrawal refunds only, employee pass keeps its charge. No known request remains; zero uncertain creates. These transitions are API-driven, not substitutes for UI actions. |

The four original summary files are retained byte-for-byte in this directory. `checksums.sha256` identifies them and the seven selected captures. Other screenshots/ARIA snapshots remain in each run's Actions artifact; artifact retention is 14 days, so the selected evidence is preserved here as well.

The initial queued a11y run `47603190737` and journeys run `47603198851` were cancelled before execution when the shared workflow concurrency group replaced pending runs. They are not passing evidence. Their replacements were dispatched sequentially after preceding workflows settled. The failing UI journey was not re-run for green.

## Findings and preserved fixes

### Current failure: Inbox slow-4G commit budget

Automation filed [#2178](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2178) from the failed UI run: `/inbox#slow-4g`, 390 px, HTTP 200, usable at 5,305 ms. This is 305 ms over the existing limit. A single sample does not establish the performance cause. The issue already qualifies for the existing synthetic bug queue; no duplicate issue or static fix row is created here. The fix must retain the budget and obtain matching evidence from a fix-containing release.

### Prior display fixes observed in current captures

- F1: [desktop referrer sign-in](sign-in-referrer-intent-1280.png) states that referring is always free and referrers are never paid; the seeker allowance footer is absent. The accessibility run selected work-email sign-in without sending a code.
- F2: [390 px home](slow-referrer-home-390.png) no longer displays the seeker allowance pill beside referrer capacity. This is an inspected capture, not a claim that every possible balance/error state was manually exercised.
- F3: the request/conversation labels are separated and readable in the inspected [desktop pending screen](open-1280.png) and [320 px accepted screen](accepted-320.png).

Additional inspected states: [private pass reasons at 390](pass-reasons-390.png), [Mark as referred confirmation at 390](mark-referred-confirm-390.png), and [signed-out own-link entry at 320](own-link-signed-out-320.png). The confirmation was opened but **not confirmed**. The shared entry exposes no seeker identity or résumé.

## Journey coverage and remaining gates

| Required part | What this re-run actually proves | Still unverified |
| --- | --- | --- |
| Message/sign-in entry | Canonical referrer-intent screenshots and keyboard work-email selection at 1280/390 | Fresh 320 px signed-out/slow-entry recheck; real work-inbox delivery and code consumption |
| Home and delivered request | Current referrer navigation; run-owned request opened through Inbox; three-width UI captures | Inbox slow-4G usable-time failure above |
| Accept and Pass privately | Existing runner pressed the real UI actions and captured their states at 320/390/1280 | Capturing each state at three widths is not three independent end-to-end interaction runs |
| Pause requests and own link | Runner paused/resumed both and copied/opened the own link; run summary records no failed functional step | Actual assistive-technology traversal is not established by screenshots or ARIA snapshots alone |
| Mark referred | Confirmation screen reached and inspected; no irreversible demo outcome was submitted | A genuinely confirmed referral through the employer's process, left to the founder's first real outcome |
| Accessibility | Axe, accessible controls, keyboard entry and decision reach, plus runner ARIA snapshots | A complete human screen-reader journey and any independently unexercised supported-language/error/offline cases |

The supplementary local signed-out entry check could not complete: the browser helper timed out after 30 seconds and listed no open tab; the fallback headless script timed out after 120 seconds without producing a result. This is a session verification limitation, not a filed product defect or a passing 320 px check. December 4 entry captures remain historical evidence only.

## Cleanup and continuation

- UI run: its two created requests were withdrawn after acceptance/Step back and private pass; no remaining or referred run-owned request.
- Accessibility run: its one request was withdrawn, with one keyed debit and its refund; no remaining request.
- Privacy run: its three requests reached the expected withdrawal/decline outcomes; no remaining request and no uncertain create. The employee pass has a debit and no refund, as required by D-147.
- No real work inbox, real employer submission or payment was used. No demo success is presented as founder evidence.
- The audit carrier is not the completion of `JOURNEY-referrer-10`. The registry retains `todo` acceptance on `agent/queue/journey-referrer-10-acceptance` (D-373 (6)), with the same four dependencies and owned scope. First fix #2178 through the existing bug queue, then verify its exact canonical release and close the remaining evidence gaps. Do not rerun the unchanged failing case merely to obtain green, weaken a budget, or start outreach from this audit.
