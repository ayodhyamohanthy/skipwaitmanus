# Referrer journey acceptance evidence — December 7, 2026

**RED: a stable-release journey remains unproven. Acceptance stays `todo`; no 10/10 certification. Warm referrer outreach remains gated.**

## Read receipt and scope

- Task `JOURNEY-referrer-10`, official session `GPT-6.1 Sol · 173e`, branch `agent/queue/journey-referrer-10-acceptance`; official takeover `ddfe88d08`.
- Main-session preflight started at `629912af9`, refreshed to `52ee89910`; integration `673f1fb98e957a53ffd16305c0897554d882779c` preserves the published predecessor `698f77e4c`. This worker inspected that integrated baseline; the main session independently confirmed it pushed and clean.
- Instructions checked in this continuation: `AGENTS.md`, `COLLABORATION.md`, `docs/BRIEF.md`, `docs/PRD.md`, `docs/BUILD_CONTINUITY.md`, `docs/KIT_V4_BUILD_PLAN.md` process/status/migration/owner sections, `docs/BUGFREE_GATE.md`, `docs/DECISIONS.md` through D-478, the task packet/status and assigned registry row. D-478 does not change this acceptance scope.
- The [9197 checkpoint](../acceptance-2026-12-07-9197/PROOF.md) retains the binding D-437 10/10 precheck, Human rationale and Gauge/Agent targets. Those are acceptance targets, not achieved scores. Historical proofs remain unchanged.
- This evidence update serves loop L4: an employee should be able to decide privately with little effort, without a misleading claim that the journey passed. Scope is this directory and the task's own packet status line; no runtime, test, registry, migration or release change.

## Preserved closure-run artifact

Source: [Actions run 47677619539](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47677619539), [artifact 15999192300](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47677619539/artifacts/15999192300), named `live-qa-referrer-journey-3293d1b08b81a699dff878cad7cc7b9a62b20bcf`. The main session downloaded and inspected its `summary.json`. The [retained summary](closure-run-47677619539.summary.json) is a verbatim 17,266-byte copy; [SHA-256 checksum](closure-run-47677619539.summary.json.sha256):

`0c4f506e8fc055272cd6362081dfe34f152928c4842035295e7630d8a9fb44be`

The source was parsed as data, never executed. Referenced screenshot/snapshot filenames in the summary remain references to that historical artifact; this directory preserves only the summary and checksum, not those image or snapshot files.

| Recorded fact | Exact evidence and limit |
| --- | --- |
| Initial API release | `92e826703b1f41ed4e3897c7279f8567dfbe52f0` |
| Initial web release | `3293d1b08b81a699dff878cad7cc7b9a62b20bcf` |
| Referrer sign-in | `ok: true`, HTTP `200` |
| Inbox, 390 px Slow 4G | LCP **3380 ms**, primary action usable **4958 ms**; within the unchanged **4000/5000 ms** budgets in this recorded run |
| Overall failure | `/release#release`: **“exact web/API releases were not ready and unchanged throughout the run”**; the summary's sole recorded failure |
| Run-owned requests | `made: [91, 92]`, `steppedBack: [91]`, `passed: [92]`, `withdrawn: [92, 91]`, `remaining: []`, `referred: []` |

The recorded cleanup leaves no remaining run-owned request, and no request was marked Referred. The passing Inbox timing does not turn this release-identity-failed run into a stable-release journey pass or a confirmed employer outcome.

## Existing issue and later release readbacks

The main session reopened existing [#2178 and posted this scoped evidence comment](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2178#issuecomment-7468260240), then verified the issue was **OPEN**. The latest repair-author handoff reports **no runtime fix and no fix PR**. This is preserved historical evidence, not a new failure or fix claim about the current release.

Later canonical point-in-time readbacks supplied by the main session were:

- `/api/health/ready`: ready JSON with `commitSha: 00c8584a8c8d9cb2d3d2b6684090a07fd0387d56`.
- Homepage `git-commit`: `ddfef095be78ed33c4e7bcef3c4e689e10964836`.

These are separate from the artifact's initial API/web pair. They do not establish unchanged, ready release identities throughout a signed-in journey. This evidence worker made no new live request or workflow dispatch.

## Main-session browser observations and missing proof

At desktop **1280 px**, the main session inspected the referrer-intent sign-in snapshot with **Give a referral** selected: a **Company email** textbox, disabled **Send sign-in code**, no social/personal sign-in methods, privacy copy saying the name and résumé stay hidden until acceptance, and the correct referring-is-free footer. This is an entry snapshot observation, not proof of sign-in completion or document-access enforcement.

At **320 × 568**, the viewport change applied, but the screenshot and then a fresh snapshot each timed out after **32,000 ms**. There is no new 320 px capture, layout, keyboard or Slow-4G entry proof from those attempts. No browser code email was sent, and no new workflow was dispatched in this continuation.

Remaining acceptance is explicit:

- A complete journey on proven stable, ready canonical API/web releases, with justified follow-up through #2178 and the existing repair owner; no unchanged failing run repeated merely for green.
- Fresh required 320/390/1280 entry and independent interaction proof, direct/shared paths, keyboard and slow-entry recovery. Historical three-width captures do not prove independent interaction runs at all widths.
- Actual screen-reader traversal, supported-language coverage, and independently unexercised error/offline states. Screen-reader proof is not inherently founder-only and remains unverified.
- Founder work-inbox **G7** delivery/code consumption and a genuine confirmed employer referral. Neither is supplied by demo sign-in, a confirmation screen or `referred: []`.

Validation for this docs-only update covers JSON sign-in/failure/budget/cleanup facts, byte-for-byte source equality and SHA-256, local evidence links, unchanged historical proofs/registry, the single owned status row, and `git diff --check`. It claims no new product test, stable-release acceptance or completed journey.
