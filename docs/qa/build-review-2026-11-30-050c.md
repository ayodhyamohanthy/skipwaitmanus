# Build workflow review — November 30, 2026 (050c)

Session `Codex GPT-6 · 050c` executed `instructions.md` on main `50fcab51941ff34ab5060b37677e86e313e4007e`. The official claim returned **CEO REVIEW (D-085)**: no implementation work was eligible for this session. Its board retains the claim-cost builder, bug-routing source/ruling holders, Group schema builder and dependency/owner holds. No source claim, task takeover or owner decision is created by this review.

## Preflight and prior outcome

Read `instructions.md`, `AGENTS.md`, `COLLABORATION.md`, the brief, PRD, build continuity, build plan §§3–6, bug-free gate, architecture/delegation, current assignments, decisions through D-420, and the prior main-ledger review and [fa61 outcome](build-review-2026-11-30-fa61.md). The original shared clone refused on another live picker process and its index lock; both were left intact. An independent full-history clone used the normal origin/claim protocol. The actual detached checkout matched current main; the unused local main ref was five commits behind and was not an authority source.

PR #1773 already restored claim-cost acceptance to a fresh carrier; PR #1775 already corrected the PRD's obsolete supply launch gate. Neither change was repeated. D-419 parks private administrator acceptance; D-420 assigns employer navigation parity to its existing retirement. No newer numbered main decision was found. The bounded [decision review](../plans/DECISION-REVIEW.md) continues the accepted D-135 cursor.

## Executed verification

| Check on the main SHA above | Observed result |
| --- | --- |
| Official picker claim | CEO REVIEW; unique session `Codex GPT-6 · 050c`; no source task claimed |
| Assignment/register validation | 490 rows; newest D-420; zero validation errors |
| `pnpm check` | Exit 0 |
| `LANG=en_US.UTF-8 pnpm vitest run scripts/nextTaskClaimCost.test.ts scripts/nextTaskCleanupCost.test.ts scripts/nextTaskSingleFlight.test.ts scripts/nextTaskClaimTask.test.ts scripts/nextTaskNetworkRetry.test.ts` | 5 files, 67 tests passed; exit 0 |
| Design-token audit | 489 files; no legacy/off-brand client hexes; exit 0 |
| Migration lint and deploy-trigger check | Both exit 0; filters cover every build input |
| `pnpm build` | Vite, prerender, server bundle and postbuild passed; exit 0 |
| Build readback | `dist/index.js` 2,302,820 bytes; `dist/public/index.html` 27,960 bytes; referenced local script asset exists |
| `node scripts/scorecard.mjs` | Exit 0; bounded sample below |

Build warnings concern unset public local build variables, mixed JSON import attributes, dependency annotations and large chunks. This unconfigured local build is not a deployment. No full local suite or authenticated production account was exercised.

Main [CI 46430175820](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46430175820) passed. Latest [signed-in Live QA 46426355325](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46426355325) passed; that run was read as a prior result, not rerun or recertified here. Canonical read-only checks returned API 200/ready on `c43d5669516bdbaba744c93c7fd62994f30ba0a3` and web 200 on `1fb3140649954633c3b0e93610c735e4615ffb2f`. The client/shared/functions/Pages-build-input diff from that web SHA to this main was empty. Path-filtered deployment explains distinct SHAs; no skew incident is inferred.

## Reproduced public defects

Clean signed-out Playwright contexts visited `/jobs` and `/referrer` at 1280×800, 390×664 and 320×664. Captures below contain only public content and no entered identity or private account data. Each page waited for its real heading; the referrer capture explicitly dismissed the work-email dialog. No code, email, sign-in or payment was submitted.

| Existing issue and owning component | Reproduction | Public captures |
| --- | --- | --- |
| [#1730](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1730), `client/src/pages/goal/discovery/DiscoveryFrame.tsx` | At 320px, document width 386px and Sign in right edge 386.28px; the control lies beyond the viewport. Widths 390/1280 are controls. | [320](captures/build-review-2026-11-30-050c/jobs-320.png), [390](captures/build-review-2026-11-30-050c/jobs-390.png), [1280](captures/build-review-2026-11-30-050c/jobs-1280.png) |
| [#1756](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1756), `client/src/pages/goal/referrer/GoalReferrer.tsx` (`GoalOverview`) | At 320px, document width 342px; Preview incoming referral requests right edge 324.70px. Widths 390/1280 are controls. | [320](captures/build-review-2026-11-30-050c/referrer-320.png), [390](captures/build-review-2026-11-30-050c/referrer-390.png), [1280](captures/build-review-2026-11-30-050c/referrer-1280.png) |

For [#1759](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1759), a real read-only engineer search returned 20 jobs, six with `locations: ["N/A"]`. Running the current `parseGreenhouseLocation` generator independently returned:

```json
{"raw":"N/A","locations":["N/A"],"workMode":"onsite"}
{"raw":"NA","locations":["NA"],"workMode":"onsite"}
{"raw":"TBD","locations":["TBD"],"workMode":"onsite"}
{"raw":"none","locations":["none"],"workMode":"onsite"}
{"raw":"-","locations":[],"workMode":"onsite"}
{"raw":"Bangalore","locations":["Bengaluru"],"workMode":"onsite"}
{"raw":"Remote","locations":["Remote"],"workMode":"remote"}
{"raw":"","locations":[],"workMode":"unknown"}
```

This confirms the provider placeholder enters the normalized catalog at `server/jobSources/greenhouse.ts`, rather than being invented by a client label. Repair belongs at that generator, with legitimate-location/work-mode controls and existing sync/recovery acceptance. No database write or provider sync ran here. UI reproduction of those search results is separate from the public API/generator evidence.

An initial capture attempt used only network-idle and produced blank 320px frames before React finished. Those frames were rejected, overwritten after explicit heading/dialog waits, and are not passing evidence. Skeletons visible in some jobs controls are loading-state captures, not proof of loaded job results.

## Delivery finding and handoff

The scorecard's 100-PR sample covers only five of seven requested days: 91 merges (24 product, 2 tests, 16 scripts, 49 docs), zero unmatched product merges and zero reverts. It read 368 reports: 24 green, 9 red, 31 blocked, 223 review and 81 landed. These are a bounded engineering sample, not business outcomes. Its historical no-independent-pass count is not a D-370 violation. Private funnel, wallet and referrer-supply metrics were unavailable.

Recommendation **9/10**: finish the existing `PICKER-bug-issues` ruling/source integration and route these already-open issues through it. Seekers expect a reachable sign-in control and real location facts; referrers expect the preview action to fit their phone. Concrete current code, API and pixel evidence supports repair. Strongest counterargument: adding a parallel manual dispatch route would duplicate the active holders and weaken issue/release binding. Preserve ownership and post-fix QA before issue closure. No new row or queue reorder is made.

At readback, ruling [#1761](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1761) was OPEN at `a9c7c0b77d2892386bebfe937f3f1c35f5f4bcc4`, `mergeable=false`, `dirty`; Group-provider [#1631](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1631) was also conflicting under its current holder. These are existing integration work, not new owner questions. Unlanded D-418 is not main authority. The active source/ruling holders and all owner/dependency holds remain untouched.

Only this evidence artifact, its six inspected public captures and the required bounded decision-review entry change. Product implementation, bug repair, issue closure, paid operation, authentication changes, provider settings, migrations and new release acceptance are not claimed. Protected PR CI/landing and a subsequent official pick must be read back separately; the public defects remain open until their fixes and matching QA.

Integration readback: main advanced to `92df7834edf6a7f44d83505e374c9ae879b73b13` with D-421. The owner releases pool nudges and the employee request-inbox link through their owning rows, with required CI/live QA/24-hour Sentry preserved; mobile, both-role prompt, coach, Skippy, passkey and other named holds remain. This review changes no release switch and inherits no new source claim. Its original check/test/build evidence is on the base above; the intervening delta is documentation/registry only, so focused integration validation applies.
