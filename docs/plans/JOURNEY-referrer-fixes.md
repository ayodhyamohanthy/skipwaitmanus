# Referrer journey fixes before warm outreach (JOURNEY-referrer-10, D-462)

> Read `docs/BRIEF.md` first. Evidence: `design/goal-ui/captures/journey-referrer-10/PROOF.md` (Dec 4 2026, API `8be76b71f`, web `0d8b6e085`).

**Why these rows exist.** D-462 says no warm referrer outreach until an agent completes the referrer journey live on 320, 390 and 1280, with keyboard, screen reader and slow network, and with no dead end, no confusing screen and no untrue sentence. The first proof run passed every step that live QA can drive. It also found three screens that confuse or mislabel, and five steps that nothing exercises yet. Each row below is small, owns its own files, and lands on green required CI (D-370). `JOURNEY-referrer-10` depends on all four and re-runs when they land.

**Named moment.** An employee opens the link the founder sent, verifies a work email, and wants to see quickly whether anyone at their company needs them. They fear being asked for money, being spammed and doing something irreversible by accident. They expect to decide privately, refer through their employer's own process, and stop whenever they like.

## JOURNEY-ref-signin-footer (Tier 2)

**What a referrer sees today.** On desktop, `/sign-in?intent=referrer` preselects "Give a referral", but the footer still carries the seeker money line: "3 free referrals every month; extra referral requests use your balance."

**Change.** In `GoalSignInPage.tsx`, when the referrer intent is selected, the footer states the referrer money rule, `REFERRING_FREE_LINE` from `shared/moneyCopy.ts` ("Referring is always free. Referrers are never paid ..."). The seeker intent keeps today's sentence. The Terms and Privacy links and their wording stay exactly as they are (owner-reserved legal text). No sign-in method, step or route changes, so the D-030 and D-406 login-rule pins stay green unchanged.

**Proof.**
- A component test for each intent, which fails before the fix.
- Captures at 1280 and 390 for both intents.

## JOURNEY-ref-allowance-pill (Tier 2)

**What a referrer sees today.** The shell header shows the seeker allowance pill ("3 referrals left") on referrer pages, beside "Monthly capacity remaining 3/3", so it reads as referrer capacity.

**Change.** In `GoalShell.tsx`, the allowance pill is not shown on referrer surfaces: referrer home, queue, impact and the referrer side of a conversation. It stays unchanged on seeker surfaces. A person who is both seeker and referrer still sees it wherever they act as a seeker. The money and credit logic is untouched; this is display only.

Decision by a Claude Code session under D-434/D-447, rated 8/10. Hiding the pill beats relabelling it, because the referrer page has no action that spends it. Why not 10: a two-role person loses a glance at their allowance while on referrer pages, though one tap to "My referrals" restores it.

**Proof.**
- A shell test with referrer and seeker surface fixtures, which fails before the fix.
- Captures of referrer home and `/requests` at 1280 and 390.

**10/10 precheck (D-437, Cline GPT-6 · 5f84).** A referrer reviewing on any entry path must never confuse their seeker allowance with referral capacity, including while data loads, fails or the device is offline. Both desktop and phone headers keep their normal height and reachable account, alerts and navigation controls. Keyboard and screen-reader users encounter no hidden allowance or retry control. A person with both roles sees the same truthful count, loading and retry states on seeker pages, including their own conversations. No translated text, money, access, notification, schema, dependency or release switch changes. Human: an employee ready to help wants control and fears unexpected charges; uncertainty reduction (Hirsh, Mar & Peterson 2012, `docs/PSYCHOLOGY.md`) removes an irrelevant allowance without inventing capacity or urgency. They can inspect their allowance from My referrals.

**Implementation scope, inspected before edits.** `client/src/components/goal/GoalShell.tsx` hides both pill variants and their error-height track from referrer surfaces, preserving `referralCountLinked` callers. `client/src/components/goal/GoalAppShell.tsx` accepts an optional `referrerSurface` presentation prop and reads the unchanged seeker balance hook on seeker surfaces even for verified referrers. `client/src/pages/conversation/ReferrerConversation.tsx` explicitly marks both referrer render branches, since a shared conversation URL cannot identify its audience. Existing composite, AppShell, harness, and `client/src/components/goal/goalAppShell.stepUp.test.tsx` tests cover those boundaries; `client/src/pages/conversation/ReferrerConversation.allowance.test.tsx` pins the real loaded/loading conversation entry from both inbox and queue. Captures and executable browser proof live only in `design/goal-ui/captures/journey-ref-allowance-pill/`. These two extra source targets are necessary to preserve the packet's two-role contract; D-370 permits the extension. The separate label-spacing row owns different lines in the conversation file and must retain them at integration.

**Read receipt.** Main `0e093b7e1`, instructions/BRIEF/PRD/AGENTS, continuity/collaboration/delegation, build-plan §§3–6, DESIGN, psychology/gauges and decisions through D-468 read. Official takeover `718a6f7ec` followed one 25-second live-lock retry. Previous carrier held claim markers only; #2071 sign-in-footer work is preserved by merge `3d5ddfa79`. This row implements D-467; no policy change or finished live journey is claimed.

**Additional test targets after full-suite evidence:** `client/src/pages/explore.test.tsx` and `client/src/pages/myRequests.goal.test.tsx` still assert the retired account-wide balance hide. Update only those expectations to require the unchanged live count on seeker surfaces for verified referrers. PR #2074 CI and the resumed local My referrals run reproduce the latter failure (18 passed, 1 failed); preserve Queue navigation, assert both responsive allowance links and the explicit job-seeker balance read. Resume main `a8f2f2a77` includes the label-spacing and Step back fixes; retain their source and status evidence when merging. The picker resumed `Cline GPT-6 · 5f84` on the third 25-second lock retry.

**Bounded decision review.** D-467: 8/10, removes observed allowance/capacity confusion; a two-role person still needs a separate trip to My referrals while referring. D-437: 10/10 as a requirement; tests and real pixels establish this narrow display contract but cannot prove the entire live journey. D-222's former plain count on referring surfaces is superseded here by D-467, while seeker balances keep their authoritative read and full error recovery. D-370: 9/10, exact required CI and protected merge remain mandatory. No new policy, money, login, legal or reserved owner decision.

## JOURNEY-ref-label-spacing (Tier 2)

**What anyone sees today.** The section labels "Referral request" and "Conversation" in `ReferrerConversation.tsx` (and "Conversation" in `SeekerConversation.tsx`) use `g-num`, the numeral style with `word-spacing: -0.2em`, so they render as "REFERRALREQUEST" at 390.

**Change.** Word labels use the existing mono kicker style without negative word spacing. `g-num` stays on numerals. Do not edit `g-num` itself: numerals elsewhere rely on it.

**Proof.**
- A test asserting the labels do not carry `g-num`.
- Captures at 390 and 1280 of both sides of a conversation.

## QA-referrer-journey-live (Tier 2)

**Change.** Add a `referrer-journey` mode to `live-qa.yml`, implemented as `scripts/live-qa-referrer-journey.mjs`. It signs in as the demo referrer through the existing QA path; no password ever enters a session (OPS-live-qa-runner). It then drives the UI, not the API, for a request that the run itself creates and cleans up:
- open it from the inbox;
- press Accept and connect;
- for a second run-owned request, choose Pass privately with a reason;
- pause referral requests and resume them;
- pause the own link and turn it back on;
- copy the own link and open it signed out, checking that the request page names the referrer by screen name only.

Each step is captured at 320, 390 and 1280, with an ARIA snapshot of each decision screen. The mode also measures `/referrer-home` and `/inbox` as the referrer on the network mode's slow-4G profile, against `NETWORK_BUDGET`. Failures file bugs through `scripts/qa-file-bugs.mjs`.

**Mark referred.** The mode proves Mark as referred up to its confirmation step without confirming, as a11y does for Accept; the transition itself stays proved by the existing CI tests. Built Dec 4: the demo seeker's allowance cannot be starved (sandbox requests top the free allowance up at creation, `server/db.ts`, D-393), so the allowance is not the reason. The reason is that a referred request cannot be withdrawn or stepped back: every run would leave one more permanent referred request in the demo seeker's list and the demo referrer's private record. The page guard therefore refuses `/progress`, and a referred run request fails the run. A fully confirmed live Referred is the founder's first real outreach outcome.

**Proof.**
- Unit tests for the new step helpers.
- The workflow contract test (`scripts/liveQaWorkflows.test.ts`).
- One green dispatched run on the current release.

## Out of scope

- Real work-inbox code verification (G7). It needs the founder's own work inbox and stays listed as unverified in the proof.
- The stricter 2.5 s page budget belongs to `GROWTH-perf-budget`.

## Status

- JOURNEY-ref-signin-footer: done — PR #2071 (Claude Code · db76, 2026-12-04). Desktop footer with Give a referral selected now reads the referrer rule (`REFERRING_FREE_LINE`); the seeker side and the Terms/Privacy wording are unchanged. Phones never carried the money line (their referrer step already says "Always free. Referrers are never paid."). [Captures](../../design/goal-ui/captures/journey-ref-signin-footer/) at 1280 and 390, both sides.
- JOURNEY-ref-allowance-pill: in progress — Cline GPT-6 · 5f84, 2026-12-04 — PR #2074 failure reproduced and corrected; 165 focused tests, typecheck/build and token/migration/trigger guards pass after main `a8f2f2a77` integration; [1280/390/320 proof](../../design/goal-ui/captures/journey-ref-allowance-pill/); full suite, required CI and canonical signed-in acceptance pending.
- JOURNEY-ref-label-spacing: done — Claude Code · db76, 2026-12-04, branch agent/queue/journey-ref-label-spacing. "Referral request" and "Conversation" (both sides) use the mono kicker (`font-g-mono text-[11px] uppercase tracking-[0.14em]`), computed word spacing 0; `g-num` untouched. [Captures](../../design/goal-ui/captures/journey-ref-label-spacing/) at 1280 and 390, referrer pending and accepted, seeker accepted, plus the Conversation label in view at 390.
- QA-referrer-journey-live: done — Claude Code · db76, 2026-12-04. The `referrer-journey` mode drives every step above through the UI. The first live run [47284719130](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47284719130) (web `3de088f7`, API `33c96375`) passed 40 of 44 checks and filed two real product bugs:
  - [#2078](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2078): after Step back, the page showed a refusal over the stale Accepted controls. Fixed by PR #2080.
  - [#2077](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2077): `/inbox` on slow 4G took 4,060 ms to LCP and 5,529 ms to a usable main action. Fixed by PR #2082.
  The green run [47294135200](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47294135200) (web `a8f2f2a7`, API `4f0fcf2b`, both fixes live) passed all 44 checks at 320, 390 and 1280. Slow 4G: `/inbox` LCP 3,408 ms, usable at 4,601 ms; `/referrer-home` LCP 3,232 ms. Both requests the run made (one stepped back, one passed) were withdrawn, and the QA bug filer closed #2077 and #2078. Still unverified: a confirmed live Mark as referred (left to the founder's first real outcome, see above) and the real work-inbox code (G7).
