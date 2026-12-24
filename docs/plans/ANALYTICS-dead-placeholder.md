# ANALYTICS-dead-placeholder: production HTML still ships unreplaced `%VITE_ANALYTICS_*%` placeholders (issue #102)

| Field | Value |
|---|---|
| Task / tier | `ANALYTICS-dead-placeholder` / Tier 2 |
| Lane / branch | `analytics-dead-placeholder` / `agent/queue/analytics-dead-placeholder` |
| Depends on | none |
| Tracked issue | #102 (open; labels `growth`, `P1`) |
| Checked | main `57d81b78b`, D-599 |

## Why

Live `GET https://skipwait.me/` (18:48 UTC, web `ee7962536`) still contains one literal
`%VITE_ANALYTICS_ENDPOINT%` and one `%VITE_ANALYTICS_WEBSITE_ID%`. The inline loader at
`client/index.html:210-211` returns early when a placeholder remains, so no analytics script loads.
Issue #102's first acceptance criterion — "No `%VITE_` placeholder in production HTML" — has been
unmet since Sep 23.

Code facts on `57d81b78b`:

- `client/index.html:210-211` reads `%VITE_ANALYTICS_ENDPOINT%` and `%VITE_ANALYTICS_WEBSITE_ID%`
  and returns early when either is empty or still starts with `%`.
- `.env.example:269-270` leaves both blank.
- `vite.config.ts` has `transformIndexHtml` plugins for the debug collector (line 83) and
  `%VITE_GIT_COMMIT_SHA%` (line 175), but nothing for the analytics placeholders; Vite leaves an
  undefined `%VITE_*%` placeholder in the built HTML, so every deploy ships the literals.
- `client/src/lib/analyticsLoader.test.ts` runs the loader with values filled in, so it never
  catches the unset-placeholder case.

D-204 (3) superseded D-054's tool choice: Umami is wired and optional; no new client tracking SDK
until consent is designed (D-087). The owner has not provisioned Umami (no env values), and the
Privacy wording for a third-party analytics tool is owner-reserved (D-054, D-434 (3)). This row
does not enable any third-party script, add an env key or touch Privacy text: it removes the dead
placeholder from production HTML and keeps the optional loader working when the owner later sets
the env.

## What to build (`owns`)

- **`vite.config.ts`**: add a `transformIndexHtml` step (or extend the existing commit-meta plugin)
  that replaces unset `%VITE_ANALYTICS_ENDPOINT%` and `%VITE_ANALYTICS_WEBSITE_ID%` with empty
  strings in the built HTML (or strips the dead loader block when both are unset), so
  `dist/index.html` contains no `%VITE_` placeholder. Keep the loader working when both env values
  are set; do not clobber real values. Do not add an env key or change `.env.example` semantics.
- **`client/index.html`**: keep the loader guard (it already returns early on empty/placeholder
  values); no third-party script is added.
- **`client/src/lib/analyticsLoader.test.ts`**: red-first test that runs the real build transform
  with the env unset and asserts the built HTML has no `%VITE_` placeholder and the loader returns
  early; with both values set asserts the script still loads with `data-exclude-search="true"` and
  never on `/reset-password` (existing cases stay).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, switch, environment key, dependency, price,
money, login, identity, privacy, legal, copy or API-shape change. No third-party script is enabled;
no owner provisioning is required.

## 10/10 precheck (D-437)

- **Any visitor:** no broken request, no third-party script, no change to page content or
  performance; the optional loader still works when the owner provisions Umami.
- **Truth:** the production HTML no longer carries a dead placeholder; issue #102 acceptance 1 is
  met and verifiable with `curl`.
- **Failure stays honest:** if the build ever leaves a `%VITE_` placeholder, the test fails.
- **Privacy:** no new data collection; no script loads while the env is unset.
- **No new cost or risk:** a build-time string transform only.

## Acceptance

- Red-first `client/src/lib/analyticsLoader.test.ts` fails before the transform and passes after;
  existing analytics loader cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current
  `main`.
- Built `dist/index.html` contains no `%VITE_` placeholder; after deploy, live
  `GET https://skipwait.me/` contains no `%VITE_ANALYTICS` literal (issue #102 acceptance 1; PR body
  `Refs #102`, never a closing keyword).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy
  or legal-text change.

## Sources

- Live read 2026-12-18 18:48 UTC: `https://skipwait.me/` (web `ee7962536`), `/api/health` (API
  `ee6d7ece3`).
- `client/index.html:210-211`, `vite.config.ts:83,175`, `.env.example:269-270`,
  `client/src/lib/analyticsLoader.test.ts`.
- Issue #102; D-054, D-204 (3), D-087, D-434 (3), D-085.

## Status

- ANALYTICS-dead-placeholder: in progress — DeepSeek V4.1 Flash 1214 · f4ed — 2026-12-19 — branch agent/queue/analytics-dead-placeholder — red-first tests written (2 failed before the transform), `stripUnsetAnalyticsPlaceholders` and the `analyticsPlaceholderPlugin` added to `vite.config.ts`; build and live readback pending.
