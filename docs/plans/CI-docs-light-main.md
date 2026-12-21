# CI-docs-light-main: a docs-only push to main takes the docs-light path

| Field | Value |
|---|---|
| Task / tier | `CI-docs-light-main` / Tier 2 |
| Lane / branch | `ci-docs-light-main` / `agent/queue/ci-docs-light-main` |
| Depends on | none (stacks on #4150 and #4152, which edit the same workflow file) |
| Checked | main `7fc48cb82`, 21 Dec 2026, 04:40 IST |

## Problem, measured

The Actions queue was 46 deep. Nine of the ten CI runs queued on main were docs-only commits -
`7fc48cb82`, `5c0c5f848`, `898a391b6`, `58ef200cb`, `4720d519c`, `091210337`, `1fab1a543`, `3605d3d43`,
`16bce50d8` - each touching nothing outside `docs/`, `agent/` and top-level `.md` files. Each one still
queued typecheck, three unit shards, four e2e shards, a production build and three CodeQL analyzes, roughly
fifteen jobs per docs-only merge.

The docs-light classifier (`scripts/classifyCiChange.mjs`, D-542 (8)) already existed, but it answered only
for a pull request, so every docs-only merge to main ran the full suite. The cost was not only the queue:
Deploy API run `50688982953` sat `queued` from 22:31Z past 23:10Z waiting for a runner while production stayed
on `9b410c914` and main reached `7fc48cb82`, 192 commits and 54 code files ahead.

## Change

1. `scripts/classifyCiChange.mjs`: `decide()` and `classify()` answer the docs-light question for a push to the
   default branch, read from `before..sha`, with the same allow-list and the same merge-base requirement a pull
   request gets. `classify()` previously refused to read a diff at all for a non-pull-request event.
2. `.github/workflows/ci.yml`: `BASE_SHA`/`HEAD_SHA` come from `github.event.before`/`github.sha` on a push,
   `BASE_IS_DEFAULT_BRANCH` is true for a push to the default branch, and the `typecheck` job skips its install
   and typecheck steps on a docs-only commit. Every script gate still runs: canonical task list, row files,
   design tokens, deploy trigger coverage, 10/10 gate, review gate, scope check.
3. `.github/workflows/deploy-api.yml`: `resolve-target` accepts a skipped required check only on a commit the
   same classifier calls docs-only, asked per candidate with its own diff against its first parent. A check
   with no run at all still fails everywhere, and success and neutral are unchanged.

## The four refusals

- **No empty marker path on a push.** `marker_only` stays pull-request-only; an empty push is substantive.
- **No all-zero base.** A push with no previous commit is substantive before any read.
- **No event other than a push to the default branch.** `workflow_dispatch`, `merge_group`, `schedule`, a
  re-run and a push to any other ref all run the full suite.
- **No path outside the three.** Every changed path must be `docs/` with a documentation extension
  (md, json, png, jpg, jpeg, webp, gif, txt), a top-level `.md`, or `.md` under `design/` or `research/`;
  `docs/plans/assignments.json` is named explicitly. One other path runs everything, and an unreadable,
  shallow or contradictory read runs everything.

## What green means afterwards

On a docs-only commit on main: `typecheck` is green with `tsc` not run; `unit + component + route tests` is
green with shard 1 running the script tests and the tests that read docs and shards 2 and 3 skipping vitest;
`production build` is green with both builds skipped; `e2e journeys` keeps the docs-only early exit it already
had. Every other commit on main, and every pull request, is unchanged.

## What it no longer catches

A type error, a unit or component failure, or a build break introduced by a docs-only commit. The code in such
a commit is byte-identical to its parent's, so the only way to break one is through a file the allow-list
admits - and that assumption is now a check, not a sentence. `scripts/docsLightImportGuard.test.ts` walks
`client/src`, `server`, `shared` and `src` and fails when any of them imports a path the allow-list admits, or
when `tsconfig.json`, `vite.config.ts` or `vitest.config.ts` aliases `docs/`, `design/` or `research/`.

Its first run found the real build input, and it sits outside the allow-list: `design/goal-ui/content.json` is
imported by `shared/shareImpactCard.ts`, `shared/i18n/catalog.ts` and `client/src/pages/CompanyClaim.tsx`, and
the allow-list admits only `.md` under `design/` and `research/`, never `.json`. A change to that file already
runs the full suite, so the skip set is what is actually safe rather than what the sentence claimed. Red-first:
a planted `import x from "../docs/DECISIONS.md"` in `shared/` fails the guard naming the target, and removing
it passes.

It does not loosen the deploy guarantee: a commit still ships only when its own CI is green, and a skipped
required check now counts as a pass on a docs-only commit only - before this change it counted on any commit.

## Rollback

Remove the push branch from `decide()` and `classify()` (or set `BASE_IS_DEFAULT_BRANCH` back to the
pull-request-only expression in `ci.yml`), and every push runs the full suite again. The deploy-side condition
is inert once no commit is docs-only.

## Proof

- `scripts/classifyCiChange.test.ts` 68 tests: DL7 proves `classify()` reads a push, grants the light path on
  the default branch, and refuses a non-default push, an all-zero base, another event and an empty push;
  DL8 proves the workflow output carries `docs_only=true` for a docs-only push and `false` for one that
  changes code. DL5 and DL8's push assertions fail against main's classifier.
- `scripts/deployResolveAnchor.test.ts`, `scripts/deploySupersedeQueued.test.ts`,
  `scripts/requireGreenRelease.test.ts` and `scripts/releaseSmoke.test.ts` stay green: 226 tests together.

## Why this carries no queue row

It is a workflow and script change with its own packet, registered as a docs-only change under D-200 (2). No
application runtime, schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy or legal-text change.
