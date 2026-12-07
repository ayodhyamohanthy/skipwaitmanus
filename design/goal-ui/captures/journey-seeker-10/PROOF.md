# Seeker journey proof (JOURNEY-seeker-10, D-462)

**Verdict: NOT 10/10.** Inspected production evidence proves useful individual paths, not the complete seeker journey. Wide seeker outreach remains gated; no product fix or release is claimed.

## User moment and acceptance precheck

Human: a seeker arrives from a shared link or search, wants a suitable role and a trusted employee, fears wasting money or exposing their search, and expects to know the cost and next step. This check applies uncertainty reduction and lower effort, following the cited principles in `docs/PSYCHOLOGY.md`. A person should be able to inspect this evidence and understand what actually worked.

The 10/10 bar is the same on the first visit and a return visit:

- At 320, 390 and 1280 pixels, reach search from landing or a company/job link, search a company and a title with a city, and open companies with and without verified employees. Show honest empty, loading and source-error states, with no invented jobs or availability.
- Sign in as the demo seeker, preserve the selected role/company, review the real quote before sending, send once, and see a truthful sent state and the same request in My Requests. Never imply that an employee's acceptance or a referral is bought.
- Keep the seeker's identity and files hidden before the employee's acceptance. Repeated or uncertain requests must not produce a second request or charge. Withdraw only run-owned requests, verify the applicable ledger and leave no run-owned open requests.
- Prove the received referral outcome and the seeker's next action. An API transition or a screenshot of an empty account does not prove the complete UI journey.
- Make every action reachable with the keyboard, visible focus and accessible names. Check the actual supported language and screen-reader structure; automation alone does not establish a manual screen-reader pass or an unshipped language.
- On a slow phone connection, show useful content and usable actions within the existing budgets. Offline, preserve the note, explain the problem, offer recovery and create only one request after retry. Verify the service-worker cold start.
- Preserve honest next steps and consent across countries, time zones and entry paths. Identify untested locations/devices rather than extrapolating a single browser run to every person.

Gauge target: intent 2 · win 2 · trust 2 · return 2 = 8/8. This is a target, not a measured product score. Agent target: read 2 · act 2 = 4/4 through existing public facts and authorized request actions; no extra permission is granted by this proof.

## Read receipt and scope

On 2026-12-04, Cline GPT-6 · 6f94 fetched main `7ea5c5b8970a332b330e68f4995585611924d62d`, read `instructions.md`, BRIEF/PRD/AGENTS, BUILD_CONTINUITY, COLLABORATION, DELEGATION, BUGFREE_GATE, roadmap/queue, the GROWTH playbook and decisions through D-468. The official claim is `7123e099a03d2d9c5cfc740a4e3242e1159df44d`, branch `agent/queue/journey-seeker-10`. The lock cleared on the fourth 25-second retry; the fifth claim attempt succeeded. The old cline8 request-title edits were preserved in their existing worktree; PR #1984 already merged their task's current implementation. No previous seeker-journey proof was present in this packet.

This task owns `docs/plans/GROWTH-playbook.md` and this capture directory. It changes no product code, payment, identity, legal text, schema, configuration, dependency or feature switch. Repository-secret credentials stay inside the existing Live QA workflow. Only the workflow's guarded demo mutations are authorized; public local probes remain read-only.

## Evidence

### Inspected production runs

Downloaded the actual artifacts on December 4, 2026; inspected their summaries
and the linked screenshots below. These were existing runs, not executions by
this takeover. Known failures were not rerun to confirm them or obtain green.

| Run | Exact release | What the artifact proves | What it does not prove |
|---|---|---|---|
| [Navigation 47348582770](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47348582770) | API `d1e10ff9bd564a367fb4e0eea6f37fafa4816ca4`, web `b8d22adba71ab2c6e52a83128259b28c18094524` | Demo seeker signed in, 16 routes at 1280/390 document 200; no page errors. | `/inbox` has a console error and `403 GET /api/referrer/home-bundle` at both widths (#2089). The job is green because these are findings, not failing criteria. No send or 320px journey. |
| [Journeys 47330552045](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47330552045) | API `ba3aff30186e16994bd3e6f1eb64b998a5b35edf`, same web | 45 steps pass: demo-only creates 57/58/59, privacy before acceptance, accepted document access, cross-role denials, step-back, withdrawal/decline and keyed ledger. Cleanup: zero known leftovers and zero uncertain creates. | Source `runJourneys` creates and transitions through APIs. Its 1280/390 accepted-conversation captures are real, but no UI send, quote-before-send comparison, 320px pass or received referral is exercised. `/landed` says “No hires to thank yet.” |
| [Accessibility 47330076062](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47330076062) | API `ba3aff30186e16994bd3e6f1eb64b998a5b35edf`, same web | No reported violations on the public and seeker 1280/390 scans. Keyboard reaches company search, chooses Wipro, opens the composer and reaches Send without sending. Demo request 56 is withdrawn; keys `56#1` and `56#refund#1`. | No submitted seeker journey, 320px scan, complete keyboard send/recovery or actual screen-reader announcement pass. |
| [Network 47329308441](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47329308441) | API `ba3aff30186e16994bd3e6f1eb64b998a5b35edf`, same web | Six measured 390px screens meet the existing budgets; service-worker offline reload passes. The actual composer keeps its note offline; online retry/replay is request 55, cleaned up with keyed-ledger proof. | This is one 390px network journey, not all entry paths, supported countries, screen readers or signed-in 320px. It does not exercise a failed quote's recovery. |

Network measurements, LCP / usable commit in ms: `/` 1664/2840;
`/explore` 3656/3650; `/explore/wipro` 3988/3981; `/jobs` 3140/3137;
`/sign-in` 3148/3741; signed-in `/requests` 3148/4043. Wipro's LCP has
only 12 ms of headroom in this run; a passing sample is not a guarantee.

Keyed journey ledger: 57 has `57#1` and `57#refund#1`; 58 has `58#1`
and `58#refund#1`; declined 59 has `59#1` only. These are sandbox IDs,
not real-user records. No payment, purchased allowance or real employee was used.

### Takeover's direct canonical checks

GPT-6.1 Sol · 0c45, official takeover `afc606fa2`, preserved predecessor
`184d4650b` and its separate dirty worktree, and merged main
`284246b6043c89f57b98d7f0b4e6f4bec1e6993e` in an isolated worktree.
Read the current instructions listed above, GROWTH packet, existing QA sources,
D-462–D-468 in full, D-200/D-202/D-225/D-235/D-347/D-348/D-370/D-373,
payment safety and the psychology/design contracts. No fresh authentication
secret was requested or exported. Coordination was [posted on #811](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/811#issuecomment-7414998667).

Canonical readiness readback is `ready` on API
`d1e10ff9bd564a367fb4e0eea6f37fafa4816ca4`; the web meta is
`b8d22adba71ab2c6e52a83128259b28c18094524`. The older API identities in
the three manual runs above are preserved, not relabelled as current-release proof.

Direct browser checks were signed out and read-only: the 390px mobile landing's
visible Search control reached `/explore?q=Stripe`; Chromium displayed its real
company/jobs results. Direct `/explore/stripe` entry at 390 and 320 retained
the request action with no horizontal overflow at 320. A title-plus-city search
(`software engineer bengaluru`) at 320 exposed real Apply links below the fold.
Direct `/explore/skipwait` showed “Verified referrers have joined” and an honest
unavailable-jobs explanation; the public company API reports `referrerPresence:
present`. Its desktop capture is 1280px with no horizontal overflow. No request
was sent to either real company. These independent public checks are not a
signed-in end-to-end pass.

The first WebKit SPA captures disagreed with the populated DOM (stale/blank
pixels); this tool defect was reported and those images are not evidence.
The retained public images use Chromium. A selector mismatch after switching
from desktop to the mobile landing, and the exact case of `skipwait.me` in a
heading, were automation errors, not product defects.

Sentry read-only 24-hour aggregate queries returned zero errors for the web
`/explore*`, `/ask*`, `/requests*`, `/conversation/*` URL filter and five events
for the selected referral API transactions. All five group under
[SKIPWAIT-BACKEND-2C](https://skipwait.sentry.io/issues/165662595/), titled
“Optional referral title unavailable”, on `POST /api/company-referrals`.
This is not proof of five failed requests or a clean platform-wide watch;
no event payload, identity or raw request was inspected or published.
Zero scoped web events does not dismiss the navigation runner's known 403.

### Retained screenshots

Widths below name CSS viewports. The two direct Chromium 390px captures use
device scale 1.25 (488×1055 PNGs); 320/1280 use scale 1. Actions phone captures
are full-page where noted by their taller image, not a claim of one-screen fit.

| Capture | Actual state |
|---|---|
| [Accepted, 1280](audit-20261204/accepted-1280.png) · [390](audit-20261204/accepted-390.png) | Run 47330552045's demo request 57, status Accepted, honest next step and unpressed “I got the referral email”. Not Referred. |
| [Empty outcome, 390](audit-20261204/landed-empty-390.png) | Same run's `/landed`, explicitly no hires to thank. |
| [Keyboard composer, 390](audit-20261204/composer-keyboard-390.png) | Run 47330076062, visible cost and focused Send; unsubmitted. |
| [Stripe results, 390](audit-20261204/search-stripe-390.png) | Takeover's signed-out Chromium search, real jobs and the current company-only search wording. |
| [Stripe company, 390](audit-20261204/company-stripe-390.png) · [320](audit-20261204/company-stripe-320.png) | Direct public company entry with Request action; no send. |
| [Title/city search, 320](audit-20261204/search-title-city-320.png) | Typed query and Find a job control; Apply links are below the captured fold. |
| [Covered company, 1280](audit-20261204/company-covered-1280.png) | Public skipwait.me company, referrer presence and honest unavailable-jobs state. |

## Findings and unfinished acceptance

| ID | Evidence and impact | Existing owner / required closure |
|---|---|---|
| F1 | [#2030](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2030): a failed quote becomes successful null data, leaving Send disabled; a catalog-picked role has no editable link to recover. Existing report is the reproduction. | Existing bug picker row; require hook/composer recovery and a matching post-fix real UI pass. No duplicate defect or rerun to confirm it. |
| F2 | [#2089](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2089): latest navigation artifact still has seeker Inbox 403 at 1280/390. | Existing bug owner; preserve the work-email gate and require its matching post-fix navigation result. |
| F3 | Search still labels its input/next step as company-only despite accepting job titles and links; directly visible at 390. | Existing `SEARCH-universal` under D-463. Do not register another copy task. |
| G1 | No existing runner proves the same seeker's UI quote → Send → sent → My Requests → withdrawal at 320/390/1280. API-driven transitions and a keyboard walk ending before Send cannot establish it. | `QA-seeker-journey-live` registered in the existing GROWTH packet, before retained acceptance. |
| G2 | Actual screen-reader announcements, complete keyboard send/recovery, and the full slow/offline journey matrix are not proven by the inspected snapshots/scans. | Same runner expands reachable evidence; an automated accessibility tree is labelled semantics only, never a manual screen-reader pass. |
| G3 | No received referral or hired outcome was produced. The real accepted screen and empty `/landed` cannot stand in for it. | Preserve the canonical irreversible-outcome safety boundary. Label local MySQL terminal-state proof separately; a truthful authorized live outcome remains required for final certification. |

Recommendation 9/10: build the missing QA path and retain acceptance instead
of declaring API-green to mean user-green. Strongest counterargument: another
runner adds maintenance and cannot manufacture a real referral. Reuse the
existing workflow/helpers, preserve the real-outcome gap, and measure only
actual steps. No new feature, policy, source fix, activation or user-outcome
claim is made here. Remaining acceptance uses
`agent/queue/journey-seeker-10-acceptance` so merging this evidence does not
silently complete the row (D-373 (6)).

## December 7, 2026 acceptance continuation

[Retained acceptance checkpoint, GPT-6.1 Sol · 7f47](acceptance-2026-12-07-7f47/PROOF.md)
preserves this historical audit and the actual red-run summary, records merged
runner repair #2312 and the bounded next step. This is not a 10/10 verdict;
full UI, cleanup, quote recovery and truthful live-outcome proof remain unverified.
