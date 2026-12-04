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
- JOURNEY-ref-allowance-pill: todo
- JOURNEY-ref-label-spacing: done — Claude Code · db76, 2026-12-04, branch agent/queue/journey-ref-label-spacing. "Referral request" and "Conversation" (both sides) use the mono kicker (`font-g-mono text-[11px] uppercase tracking-[0.14em]`), computed word spacing 0; `g-num` untouched. [Captures](../../design/goal-ui/captures/journey-ref-label-spacing/) at 1280 and 390, referrer pending and accepted, seeker accepted, plus the Conversation label in view at 390.
- QA-referrer-journey-live: done — Claude Code · db76, 2026-12-04. The `referrer-journey` mode drives every step above through the UI. The first live run [47284719130](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47284719130) (web `3de088f7`, API `33c96375`) passed 40 of 44 checks and filed two real product bugs:
  - [#2078](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2078): after Step back, the page showed a refusal over the stale Accepted controls. Fixed by PR #2080.
  - [#2077](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2077): `/inbox` on slow 4G took 4,060 ms to LCP and 5,529 ms to a usable main action. Fixed by PR #2082.
  The green run [47294135200](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47294135200) (web `a8f2f2a7`, API `4f0fcf2b`, both fixes live) passed all 44 checks at 320, 390 and 1280. Slow 4G: `/inbox` LCP 3,408 ms, usable at 4,601 ms; `/referrer-home` LCP 3,232 ms. Both requests the run made (one stepped back, one passed) were withdrawn, and the QA bug filer closed #2077 and #2078. Still unverified: a confirmed live Mark as referred (left to the founder's first real outcome, see above) and the real work-inbox code (G7).
