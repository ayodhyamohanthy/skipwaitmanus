# OPS-deploy-incident-retitle — a retitled deploy incident still closes on the next successful deploy

Status: registered Dec 13 2026 (owner go-ahead in session, D-212 light 7). Branch `agent/queue/deploy-incident-retitle`.

## Why

Incident #2509 was opened by Deploy API as `Deploy failed: Deploy API (Cloudflare Containers)` and then retitled to name the bug. Both deploy workflows' notify steps find their incident by exact title only. So the successful deploys on `25aa3cf3` (Dec 11) and `cdb128a7` (Dec 12) never closed it. Light 7 ("No open incident") stayed red, and D-212 held every landing for about 40 hours while more than 10 green pull requests waited. The owner closed it by hand on Dec 13 with the live evidence.

## What

- `.github/workflows/deploy-api.yml` and `.github/workflows/deploy-pages.yml`, step "Notify sync status": an open `incident` issue is this workflow's when its title is `Deploy failed: <workflow>`, or when its body's first line is `Deploy <status> — workflow: <workflow>, commit: …`. A failure comments on it; a success comments and closes it. A pull request, another workflow's incident, and an issue that only quotes the line further down never match.
- `.github/workflows/deploy-pages.yml`, step "Record that the web was not deployed…": the issue it opens starts with that same marker line.
- `scripts/releaseSmoke.test.ts`: runs the workflows' own matcher against the #2509 shape and the non-matches; red against the old workflows.
- `docs/plans/REL-production-watch.md`: the notify rule.

No runtime, schema, money, sign-in, flag or user-surface change.

## Acceptance

- The new tests are red on the old workflows and green on the new ones.
- Required CI is green.
- After landing, the next failed deploy comments on any retitled open incident instead of opening a duplicate, and the next successful deploy closes it.
