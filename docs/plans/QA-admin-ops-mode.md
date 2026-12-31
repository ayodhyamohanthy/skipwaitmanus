# QA-admin-ops-mode: a Live QA `admin-ops` mode proves the signed-in `/admin/flow-health` panel with the QA admin demo

**Registration · 24 Dec 2026 · `todo` · Tier 2.** [D-1228](../decisions/D-1228.md) · `agent/queue/qa-admin-ops-mode` · no dependencies.

**Who it is for:** the `SEEKER-wait-ui` row and every admin-ops acceptance that needs a live signed-in admin panel proof. The QA admin demo credential is provisioned (D-542, `QA-admin-demo-access` done) and `REVIEWER_ALLOW_ADMIN=true` is in production (`wrangler.jsonc:140`), but no Live QA mode visits `/admin/flow-health`.

## Why

`SEEKER-wait-ui` is `todo` on carrier `agent/queue/seeker-wait-ui-20261224` with one remaining acceptance leg: the live signed-in `/admin/flow-health` panel with the QA admin demo (packet `docs/plans/SEEKER-wait-expectation.md` §6, §9; Status line 213). The UI is built and released (PR #2352, merge `218e43450`; release `f214d7315`), and every other leg was verified in PR #5378. The block report `9ee3ed79c` (deepseek-v4.1-flash · 0d9f, 24 Dec 2026) records that no Live QA mode visits `/admin/flow-health`:

- `.github/workflows/live-qa.yml:20` lists the modes: navigate, privacy, employer, safety, journeys, passkey, a11y, network, referrer-journey, referrer-prefs, seeker-journey, inbox-signin, agent, referral-outcomes, ai, request-sharing, inbox, meanwhile, push. No `admin-ops` mode exists.
- `scripts/liveQaPrivacy.mjs:17,314` signs in as `admin@reviewer.skipwait.me` on `https://skipwait.me` with `REVIEWER_ADMIN_PASSWORD` and calls `/api/admin/privacy-requests`; `scripts/live-qa-safety.mjs:397` signs in as the same admin demo and calls `/api/admin/safety-reports` and `/api/admin/company-suggestions`. Neither visits `/admin/flow-health`.
- `e2e/admin-ops-width.e2e.ts:95-96` covers `/admin/flow-health` with fictional fixtures (`ok("/api/admin/flow-health", HEALTH)`), not live.

The panel section to prove (packet §6): "Admin `/admin/flow-health` gets a flat 'First answers after delivery — last 90 days' section using existing goal ops components and the same Re-check action, explicit answered/matured captions and empty/error/retry states. Preserve the baseline."

## What to build (`owns`)

- **`.github/workflows/live-qa.yml`**: add the `admin-ops` mode to the `mode` input options and description, add a manual-dispatch-only job (`if: github.event_name == 'workflow_dispatch' && inputs.mode == 'admin-ops'`, never on push or pull_request), mask `REVIEWER_ADMIN_PASSWORD`, run `node scripts/live-qa-admin-ops.mjs`, and upload the redacted `live-qa/admin-ops/` evidence. Follow the `privacy` job (`:760`) as the template.
- **`scripts/live-qa-admin-ops.mjs`**: the mode runner. Signs in as the QA admin demo (`admin@reviewer.skipwait.me`, `REVIEWER_ADMIN_PASSWORD`) on `https://skipwait.me`, fails closed without the secret, and visits `/admin/flow-health` at 1280, 390 and 320. It asserts:
  - the page renders the "First answers after delivery — last 90 days" section with its answered and matured captions;
  - the baseline section is preserved;
  - the empty, error and retry states are honest (a failed read shows the error state and the Re-check action retries without replacing the baseline);
  - the admin demo's identity is `admin@reviewer.skipwait.me` with role `admin` (never the founder account, D-400);
  - captures and a redacted `summary.json` are persisted under `live-qa/admin-ops/` (no secrets, emails or personal data).
- **`scripts/liveQaAdminOps.test.ts`**: unit tests for the mode's pure contracts (config fails closed without the admin secret, the panel assertions and summary completeness, the redaction).
- **`docs/plans/QA-admin-ops-mode.md`**: this packet.
- **`docs/plans/tasks/1457-QA-admin-ops-mode.json`**: the task row file.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No new dependency, schema, migration, switch, environment key, price, money, login, identity, privacy or legal-text change; the privacy and safety modes, the admin routes and the `/admin/flow-health` page stay unchanged.

## Acceptance

- Red-first `scripts/liveQaAdminOps.test.ts` fails before the mode and passes after.
- A manual dispatch of `Live QA (signed in)` with `mode=admin-ops` on a live release that contains PR #2352 and release `f214d7315` signs in as the QA admin demo, visits `/admin/flow-health` at 1280/390/320, and records the "First answers after delivery — last 90 days" section, the preserved baseline, and the empty/error/retry states with captures and a redacted summary.
- The mode fails closed without `REVIEWER_ADMIN_PASSWORD` and never runs on push or pull_request.
- `pnpm check`, the focused Vitest files and `pnpm build` pass on the branch merged with current `main`; required CI green on the exact head.
- No new dependency, schema, migration, switch, environment key, price, money, login, identity, privacy or legal-text change.

## Sources

- Block report `9ee3ed79c` (deepseek-v4.1-flash · 0d9f, 24 Dec 2026); PR #5378 (merged 13:24:58Z); packet `docs/plans/SEEKER-wait-expectation.md` §6, §9, Status line 213.
- `.github/workflows/live-qa.yml:20,551,760`; `scripts/liveQaPrivacy.mjs:17,314`; `scripts/live-qa-safety.mjs:397`; `wrangler.jsonc:140`; `server/_core/reviewerLogin.ts:28`; `e2e/admin-ops-width.e2e.ts:95-96`.
- D-1228, D-542 (2), D-400, D-438, D-700, D-1209, D-200, D-378.

## Status

- QA-admin-ops-mode: in review — Claude Code · db76 — 2026-12-25 — branch agent/queue/qa-admin-ops-mode. The `admin-ops` mode is built (`scripts/live-qa-admin-ops.mjs`, job `admin-ops` in `.github/workflows/live-qa.yml`) and proven live.
  - Live proof: manual dispatch 51707346711 on head `38f9cbc86` passed on API `11493c158` and web `61bd170c6`, a stable release.
    - The QA admin demo signed in with the `admin` role.
    - Every state at every width was verified with the baseline shown: ready, empty (simulated), error (simulated) and retry, at 1280, 390 and 320.
    - The artifact `live-qa-admin-ops-61bd170c6…` holds the 12 captures, 12 snapshots and the summary, with no email or password in them.
    - The earlier dispatch 51707027757 on `815ad41c0` also passed.
  - What the live run does not prove: production's answer currently holds no answered and no matured request.
    - The live ready and retry captures therefore show the empty reading ("No first answer in the last 90 days yet.", dashes, never 0), and the summary records `cohorts: empty`.
    - The populated reading (figures and the answered/matured captions) is proven two other ways:
      - by `scripts/liveQaAdminOps.test.ts`, which renders the real `GoalResponseTimePanel`;
      - by a credential-free dry run of the same `flowHealthProver` against the production bundle with fixture answers (12/12 verified; a missing baseline fails all 12).
  - Build choices:
    - The browser sends only GET and HEAD to `https://skipwait.me`.
    - Empty and error are simulated in the test browser only.
    - Captures are the section alone. The full admin page carries revenue and company corridors, and the artifact is readable by anyone who can read this public repository.
    - `scripts/ciMarkerSkip.test.ts` (Playwright job count 17 → 18) was added to `owns`.
- QA-admin-ops-mode: done — a78cd3d88 — ZCode deepseek-v4.1 · debc — 2026-12-25 — closed as the duplicate carrier during the SEEKER-wait-ui D-986 verification: the `admin-ops` mode is merged (PR #5491 `a78cd3d88`; PR #5495 `0fb3ef16a`) and live-proven (dispatch 51707346711), and `QA-admin-flow-health` (PR #5547 `4e07c252d`, run 51752213113) is the accepted carrier for the same admin-panel leg. No runtime change.
