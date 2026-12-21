# Seeker journey reverify (QA-seeker-journey-reverify, D-409, D-860)

Manual `Live QA (signed in)` `seeker-journey` run on main, dispatched to verify the merged smooth-scroll fix (PR #3851, `4350cb797`) and the BUG-3868 fix (PR #3873, `ceb3262f3`, `f4fef3e6f`).

## Run

| Field | Value |
| --- | --- |
| Run | [50603670608](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50603670608) (`workflow_dispatch`, `mode=seeker-journey`, `--ref main`) |
| Head SHA | `4492060e3` |
| Job | `seeker-journey` — completed success (started 08:48:03Z, completed 08:53:04Z) |
| Release at run time | API `22e0c47bdd6a802c80bfc0f57117bd8ff30dca5d`, web `22e0c47bdd6a802c80bfc0f57117bd8ff30dca5d` (`stableRelease: true` in the run's `summary.json`) |
| Artifact | `live-qa-seeker-journey-22e0c47bdd6a802c80bfc0f57117bd8ff30dca5d` (id 17356704100): `summary.json`, `quote-320/390/1280`, `sent-320/390/1280` and their YAML snapshots |
| Sign-in | `ok: true` (HTTP 200, seeker identity verified) |

## Summary results

The run's `summary.json` records **38 routes, 0 failures**, `failures: []`, across 320, 390 and 1280.

- **`/ask#quote` — "The visible one-referral price matches the free-only allocation"**: status 200 at 320, 390 and 1280, no fails (`quote-320.png`, `quote-390.png`, `quote-1280.png` and their YAML snapshots). The quote snapshot shows the free-only state ("3 referrals left. Open plan details").
- **`/ask#sent` — "One UI request, one quoted debit, and its actual sent state"**: status 200 at 320, 390 and 1280, no fails (`sent-320.png`, `sent-390.png`, `sent-1280.png` and their YAML snapshots). The sent snapshot shows "Referral request sent to Wipro.", "Waiting" and "Open referral requests 0 of 3".
- Offline draft (`offline-draft-320/390/1280`) also passes 200.
- Cleanup removed the run's own demo requests (ids 201, 200, 199), `cleanup.ok: true`.

## Issues

- **#3868** ("Live QA: seeker-journey /ask#sent — Could not prove: One UI request, one quoted debit, and its actual sent state") was closed by this run's "File seeker journey bugs" step at 08:52:51Z (`✓ Closed issue …#3868` in job `156144065926`). The same step also closed older passing seeker-journey issues #2908, #2888, #2671 and #2184.
- **#3844** ("Live QA: seeker-journey /ask#quote — Could not prove: The visible one-referral price matches the free-only allocation") is closed (closed at 08:28:30Z, referenced by commit `5862a0241`, PR #3942, before this manual run started at 08:48:03Z). This run's `quote` step also passes at all three widths.

Both tracked issues are closed, and no failing step was recorded, so no fix row is registered.

## Notes

- No product, copy, price, money, login, identity, privacy, legal, schema, migration, switch, environment key, dependency, ranking-order or QA-script change was made in this row.
- The live API and web advanced after this run (`5535f48ba` and `d4bc0a852` when read at 08:56Z); the SHAs and summary above are what the run itself recorded.
