# Referrer journey acceptance checkpoint — December 7, 2026

**In progress; production acceptance unverified. No 10/10 certification. Warm referrer outreach remains gated.**

## Read receipt

- Task: `JOURNEY-referrer-10`; official session `GPT-6.1 Sol · 9197`; branch `agent/queue/journey-referrer-10-acceptance`.
- Preflight main: `1de16ae7ea0a13b4161af8f8ec745b6ba21df70d`, confirmed against local `origin/main`; official picker claim/HEAD: `291bafafd386b87b48c41e735539c01389489b6f`. No previous task is attributed to this session before the picker assignment.
- Sources read: `docs/BRIEF.md`, `docs/PRD.md`, `AGENTS.md`, `docs/DECISIONS.md` through D-478, `docs/BUILD_CONTINUITY.md`, `COLLABORATION.md`, `docs/KIT_V4_BUILD_PLAN.md` §§3–6, `docs/BUGFREE_GATE.md`, the current `docs/plans/GROWTH-playbook.md` Status and assigned row in `docs/plans/assignments.json`, and both prior proof documents linked below. D-430/D-437/D-438/D-462/D-467 govern acceptance; D-475's fresh carrier is preparation, not certification.
- Goal: prove a busy employee can decide privately with little effort before warm outreach (loop L4). This checkpoint updates only `docs/plans/GROWTH-playbook.md` and this new proof; no runtime, test, contract, migration or deployment change.

## Prior results retained

The [December 4 proof](../PROOF.md) is historical. The [December 6 re-run proof](../rerun-2026-12-06/PROOF.md) records the following results on web `042d9c1d808664a12dbbc80fee2544895e63baaa` and API `ede804342b3d00e76031d0f8791f902431087080`:

| Check | Recorded result |
| --- | --- |
| UI journey, run `47603184132` | **43/44**; Inbox usable at 5,305 ms exceeds the existing 5,000 ms slow-4G limit. Inbox LCP 3,332 ms meets the separate 4,000 ms limit. |
| Navigation, run `47603205898` | **14/14** at 1280/390. |
| Referrer accessibility, run `47603570634` | **10/10** at 1280/390; axe and keyboard checks, not a complete screen-reader journey. |
| API privacy/ledger journey, run `47603877252` | **45/45**; API-driven transitions, not a substitute for UI interactions. |

Those runs recorded cleanup with no remaining known run-owned requests or uncertain creates. No new live check or workflow dispatch has occurred in this checkpoint. [#2178](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2178) must be fixed through its existing bug owner, with the fix-containing canonical release verified before a matching re-run. Repair/release status has not been established here.

Remaining evidence stays open: fresh 320 px signed-out/slow entry; complete screen-reader traversal; independently unexercised supported-language, error and offline cases; and the distinction between three-width captures and independent interaction runs. Real work-inbox delivery/code consumption and a genuine employer referral outcome remain founder-only proof, never fabricated from a demo or confirmation screen.

## D-437 10/10 precheck — acceptance targets

- Truthful work-email-only referrer entry at **320/390/1280**, for new and returning users through every supported direct/shared entry path and language, from any country; intent and the destination survive sign-in without a dead end or sideways scroll.
- Keyboard and screen-reader users can identify controls, follow meaningful names/statuses, reach and dismiss confirmations, and recover focus throughout signed-in home, a delivered request, Accept, private Pass with a reason, both pause/resume controls and copying/opening the own link.
- Names and résumés stay locked before the referrer's own acceptance; authorized access opens only after acceptance and closes on Step back. Passing, pausing and returning remain voluntary, with no pressure, payout or charge to the referrer.
- Slow 4G retains **LCP ≤ 4 s and usable commit ≤ 5 s**; offline interruptions preserve recoverable drafts without sending, and an explicit safe retry creates once. Loading, empty, error and unavailable states say what happened and offer an honest next step.
- Trust and word of mouth come from a real useful decision and clear control over the next step. Mark as referred stops at confirmation in production QA; a genuine employer outcome and received work-inbox code need the founder's own evidence before certification.

Human: an employee opening a referral link wants to decide privately with little effort, fears spam, charges and irreversible mistakes, and expects control. Uncertainty reduction (Hirsh, Mar & Peterson 2012) and reduced effort (Fogg Behavior Model), cited in [docs/PSYCHOLOGY.md](../../../../../docs/PSYCHOLOGY.md), support naming failures and recovery plainly; the employee should thank us for that transparency.

Gauge target: intent 2 · win 2 · trust 2 · return 2 = **8/8**. Agent target: read 2 · act 2 = **4/4**, preserving the person's work-email authority and privacy. These are targets only; neither score is achieved or certified by this checkpoint.

## Bounded continuation plan

1. Inspect #2178's existing owner, repair, protected CI and exact canonical API/web release identities/readiness. Keep the failure and its original budget; create no duplicate fix or rerun of the unchanged failing case merely for green.
2. Complete permitted missing entry checks at 320/390/1280, including keyboard and slow entry, stopping before any code email. Only after the relevant fix-containing release is proven, perform a justified exact-release journey re-run and retain actual results, captures and every failure. Complete missing screen-reader, language, empty/error and offline proof without state injection or pretending a scan proves them.
3. Use only the established demo identities and sandbox guards for authorized QA. Reconcile uncertain responses before any retry; clean up each known owned fixture with identity/run-bound request and keyed-ledger proof, leaving other fixtures alone. No irreversible live Referred outcome, real payment, code email or fake state. Founder-only work-inbox and genuine-outcome evidence stays outstanding until actually supplied.

This documentation checkpoint receives only `git diff --check` and scoped content/status validation. It claims no new runtime test, production repair, release verification or completed acceptance.
