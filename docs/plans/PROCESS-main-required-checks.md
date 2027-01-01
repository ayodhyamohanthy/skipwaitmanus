# PROCESS-main-required-checks

## State and scope boundary

Tier 1, lane `process-main-required-checks`, branch `agent/queue/process-main-required-checks`. Documentation plus one GitHub ruleset change: this packet, `docs/decisions/D-1265.md`, the correction to `docs/decisions/D-082.md` and the ruleset itself. No workflow file, no application code, no deploy workflow, no database, no product copy, no test. It changes nothing a person using SkipWait can see.

## The defect

Ruleset `main: green CI only (D-082)` (id **25433342**) was created 2026-10-19 and last updated **2026-12-22T13:50:09-05:00**. Read live on 25 Dec 2026 it carries exactly two rules: `non_fast_forward` and `deletion`. There is no `required_status_checks` rule, and no bypass actors.

D-082 states, verbatim: the ruleset "refuses any push or merge to `main` whose exact commit has not passed `typecheck`, `unit + component + route tests` and `production build`". On 25 Dec 2026 it refuses neither of the last two, because neither is required anywhere.

## What main actually requires (read 25 Dec 2026, 16:58-17:02 IST)

| source | id | rules | required check |
| --- | --- | --- | --- |
| classic branch protection on `main` | - | `required_status_checks`, strict false | `typecheck` |
| ruleset `main-protection` | 25733248 | `deletion`, `non_fast_forward`, `required_status_checks`, `code_scanning` | `Analyze (javascript-typescript)`; CodeQL alerts at `high_or_higher` with `errors` threshold |
| ruleset `main: green CI only (D-082)` | 25433342 | `deletion`, `non_fast_forward` | **none** |

Consequences worth stating, because three lanes have now each rediscovered them separately:

- `unit + component + route tests` and `production build` are enforced nowhere. Of D-082's three checks, two were advisory from 22 Dec 2026 until this row.
- The `queue checks (...)` jobs are not required either. They report; they do not gate.
- 25733248 carries no `update` rule, so merging `main` into a feature branch is not blocked by a ruleset; only a real merge conflict or a stale shared-file copy stops it.

## Evidence that it is not theoretical (25 Dec 2026)

| pull request | check | failed at | merged at | gap |
| --- | --- | --- | --- | --- |
| #5605 | `queue checks (shared files keep main's lines, D-868)` | 11:21:07Z | 11:26:17Z | 5m10s red |
| #5571 | `queue checks (shared files keep main's lines, D-868)` | 11:01:18Z | 11:14:09Z | 12m51s red |
| #5600 | `queue checks (shared files keep main's lines, D-868)` | 11:05:07Z | 11:05:59Z | 52s red |
| #5600 | `queue checks (no two pull requests claim the same decision id)` | 11:07:35Z | 11:05:59Z | failed 1m36s after the merge |
| #5587 | `unit tests (shard 1/3)` | 10:55:31Z | 10:53:41Z | merged while the shard was still running; it then failed |

## The change

Ruleset 25433342 gains a `required_status_checks` rule with `strict_required_status_checks_policy: false` and three contexts, which are the aggregator jobs, not the shards:

- `typecheck`
- `unit + component + route tests`
- `production build`

The aggregators are the only safe names: `unit tests (shard 1/3)` on a pull request is `unit tests (shard 1/1)` on a push to main (`.github/workflows/ci.yml:284`), so a required check on a shard name is missing whenever the shard count changes and the merge waits on a status that will never be reported. `unit + component + route tests` (`:398`, `needs: test-shard`) fails when any shard did not succeed, and reports skipped when the suite did not run on a lightened commit.

`non_fast_forward`, `deletion`, the `refs/heads/main` include and the empty bypass list are preserved byte for byte.

The `queue checks (...)` jobs are **not** in this set. All four carry `if: ${{ github.event_name == 'pull_request' }}`, so they do not run on a merge-queue entry, and a required check that cannot report on a queued entry stalls every merge. That is `PROCESS-merge-group-queue-checks` (D-1266), immediately behind this row.

## The trade, stated plainly

Main took 33 commits in eighteen minutes on 25 Dec 2026 with no effective gate. In the same day it shipped a twenty-minute job-page outage, a false "posting removed" verdict on every Bosch page, and a status enum that answered 500 for three company pages. Real gates make merges slower; that is the trade the owner's standing instruction already asks for ("only when everything is green then only push to main", D-082).

## Acceptance

- A live read of ruleset 25433342 shows `non_fast_forward`, `deletion` and `required_status_checks` with the three contexts, and no bypass.
- A pull request whose `unit + component + route tests` fails cannot merge to main. Proven by reading the ruleset, not by attempting a bad merge.
- The first hour of merge throughput after the change is measured and reported as a number, not an impression.
- D-082's enforcement sentence matches the ruleset it names.

## Status

- PROCESS-main-required-checks: done — 113ac28fc — Kimi k3.1 pro · 4000 — 2026-12-26 — branch agent/architect/process-main-required-checks — verification re-sync (D-986) of PR #5613 (merge 113ac28fc, docs-only: the packet, D-082 correction, D-1265 to D-1267, `PROCESS-merge-group-queue-checks.md`, `PROCESS-assignments-per-row.md`, three task rows and `assignments.json`). Ruleset 25433342 read live (`gh api repos/ayodhyamohanthy/skipwaitmanus/rulesets/25433342`, 26 Dec 2026): enforcement `active`, include `refs/heads/main`, `updated_at` 2026-12-25T17:23:55+05:30 (06:53:55-05:00), rules `non_fast_forward`, `deletion` and `required_status_checks` (`strict_required_status_checks_policy: false`) with the contexts `typecheck`, `unit + component + route tests` and `production build`; `bypass_actors: []`, `current_user_can_bypass: never`. A pull request whose `unit + component + route tests` fails therefore cannot merge to main — proven by reading the ruleset, not by attempting a bad merge; `.github/workflows/ci.yml:414` defines that aggregator job (`:168` `typecheck`, `:436` `production build`) and main push runs report all three (`3544ab7dc`: all three success). First-hour merge throughput after the change, from origin/main first-parent merge commits: 11 pull-request merges in 11:53:55Z–12:53:55Z (#5616, #5613, #5586, #5617, #5619, #5618, #5583, #5625, #5597, #5626, #5629), against 17 in the hour before and 4 in the hour after. `docs/decisions/D-082.md` carries the 25 Dec correction and its enforcement sentence matches the live ruleset it names. All four acceptance legs verified; the row is set to done.
