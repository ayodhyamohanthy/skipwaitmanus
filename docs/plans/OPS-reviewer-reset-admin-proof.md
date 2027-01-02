# OPS-reviewer-reset-admin-proof: the protected reviewer reset proves four roles after it ships but not the admin demo whose hash it derives (D-437, D-153)

**Row:** `OPS-reviewer-reset-admin-proof` · Tier 2 · lane `ops-reviewer-reset-admin-proof` · branch `agent/queue/ops-reviewer-reset-admin-proof` · decision D-4026 · registered 2 Jan 2027 by CEO review (D-085, D-515 stand-in — the board's red, blocked and re-sync rows: unblock what you may, re-sync what trails a decision).

**In one line:** `.github/workflows/reviewer-qa-passwords.yml:73-118` ("Prove the reset took effect, or fail naming drift") checks `seeker@`, `referrer@`, `employer@` and `suspended@reviewer.skipwait.me` after a reset, but not `admin@reviewer.skipwait.me`, although `deploy-api.yml:311` and `scripts/build-deploy-secrets.mjs:68-69` derive `REVIEWER_ADMIN_PASSWORD_HASH` from the same reset. The admin demo is what the admin-gated Live QA modes sign in as, and the 2 Jan admin hash drift (D-4500, issue #8302) therefore passed this proof step and only failed later as run 53282258440 `sign_in_rejected`.

## Evidence (2 Jan 2027; origin/main `a6202ffacd95b905b84e1b2cb7573b8e5dfa1bb5`; workflows, scripts, merged D-4500 and issue #8302 read)

- **The reset derives the admin hash.** `.github/workflows/deploy-api.yml:311` passes `REVIEWER_ADMIN_PASSWORD: ${{ inputs.reset_reviewer_passwords == true && secrets.REVIEWER_ADMIN_PASSWORD || '' }}`; `scripts/build-deploy-secrets.mjs:68-69` runs `secrets.REVIEWER_ADMIN_PASSWORD_HASH = hashOf("REVIEWER_ADMIN_PASSWORD")` when the plaintext is set. `wrangler.jsonc:160` ships `"REVIEWER_ALLOW_ADMIN": "true"`, `server/_core/reviewerLogin.ts:119` admits the fixed `admin@reviewer.skipwait.me` identity under that flag, and the container receives `REVIEWER_ADMIN_PASSWORD_HASH` (pinned by `server/configContract.test.ts:127`).
- **The proof step omits the admin.** `.github/workflows/reviewer-qa-passwords.yml:79-83` maps only `SEEKER`, `REFERRER`, `EMPLOYER` and `SUSPENDED` from secrets; `:110-117` calls `check` for `seeker@reviewer.skipwait.me`, `referrer@reviewer.skipwait.me`, `employer@reviewer.skipwait.me` and `suspended@reviewer.skipwait.me`. No `ADMIN` env and no admin call exist. The `check` helper (`:88-109`) already treats an empty plaintext as a notice and pass, 404 and 429 as warnings, and any other status as `::error::… hash drift` with exit 1.
- **Admin-gated QA depends on that identity.** `scripts/liveQaSafety.mjs:9,175`, `scripts/liveQaChatMoneyGuard.mjs:117`, `scripts/liveQaPrivacy.mjs:130`, `scripts/liveQaAdminJobs.mjs:153` and `scripts/liveQaAdminFlowHealth.mjs:83` require `REVIEWER_ADMIN_PASSWORD` and fail closed without it; `QA-live-chat-money-guard` was blocked on this identity's sign-in.
- **The drift that surfaced it.** D-4500 (merged `09bff72660`, 18:43 UTC) records repository secret `REVIEWER_ADMIN_PASSWORD` changing at 2027-01-02T04:56:47Z while the Worker's `REVIEWER_ADMIN_PASSWORD_HASH` was never re-derived (latest `reviewer-qa-passwords.yml` run 52063562759 on 2026-12-27; deploy-api run 53332181270 logged `REVIEWER_RESET: false`), so live-qa run 53282258440 failed with `sign_in_rejected` on the admin demo. Open issue #8302 (owner, 11:45 UTC) reports the same admin rejection and the 403 on `/api/admin/approval-queue`. No reset has been dispatched since D-4500 merged at this read.
- **Not covered** (2 Jan 2027, origin/main `a6202ffacd`; `docs/plans/rows/`, `docs/decisions/` and open pull-request files checked): no row, decision or open PR names an admin proof in the reset workflow. The done rows `OPS-reviewer-qa-passwords` (0418), `OPS-reviewer-plaintext-reset` (0357), `OPS-reviewer-credential-transport` (0356) and `QA-admin-demo-access` (0140) built the reset and admin demo paths; `server/configContract.test.ts:130` only asserts the reset contains `REVIEWER_ADMIN_PASSWORD`; `scripts/liveQaWorkflows.test.ts` pins dispatch, env-only secret handling and proof ordering, not an admin check. Open PRs #8366 and #8310 are unrelated; D-4500 is the `QA-live-chat-money-guard` unblock ruling and leaves this proof gap open.

## What to build (`owns`)

- **`.github/workflows/reviewer-qa-passwords.yml`** — add `ADMIN: ${{ secrets.REVIEWER_ADMIN_PASSWORD }}` to the "Prove the reset took effect, or fail naming drift" step's `env:` beside `SUSPENDED`, and add `check "admin@reviewer.skipwait.me" "${ADMIN:-}" "admin"` beside the existing role checks. Keep the existing masked 0600-file helper and the empty-plaintext notice, 404/429 warnings and drift failure unchanged; the password must stay env-only, never an input, argument or log.
- **Red-first `scripts/liveQaWorkflows.test.ts`** — pin that the proof step's `env:` includes `REVIEWER_ADMIN_PASSWORD` and that the step calls `check "admin@reviewer.skipwait.me"` with the admin label; keep `secretReferencesOutsideEnv(RESET)` green.
- **`docs/plans/OPS-reviewer-reset-admin-proof.md`** (this packet) and its row file.

**Not in scope:** the reviewer sign-in route, the admin demo identity or role, `REVIEWER_ALLOW_ADMIN`, the reset derivation in `scripts/build-deploy-secrets.mjs` or `deploy-api.yml`, the live-QA workflows/modes, the reset recovery guidance text, any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking-order change. Running the reset itself stays with `QA-live-chat-money-guard` under D-4500.

## Red-first test (fails before the change)

On origin/main `a6202ffacd`, the proof step has no `REVIEWER_ADMIN_PASSWORD` env entry and no `admin@reviewer.skipwait.me` check, so the new assertions in `scripts/liveQaWorkflows.test.ts` fail; they pass once the env line and check call are added. The existing workflow test guard that no secret reaches an input, argument or log still passes.

## 10/10 precheck (D-437)

- **Any reviewer reset:** after a reset deploy succeeds, the proof step proves the seeker, referrer, employer, suspended and admin sign-ins from the same plaintext secrets the release derived, and fails naming admin drift before it starts signed-in Live QA.
- **Truth (D-153):** a reset that reports success has proven the admin binding too; an unset `REVIEWER_ADMIN_PASSWORD` keeps the existing honest notice, and 404/429 stay warnings rather than false drift.
- **Privacy and secrets (D-019(e), D-059):** the admin password stays env-only in the workflow, masked before use, written to a 0600 temp file and never printed or passed as an argument; no new secret or key.
- **Failure stays honest:** a refused admin sign-in fails the reset run with the existing `hash drift` message; no silent pass.
- **Regression:** `scripts/liveQaWorkflows.test.ts`, `server/configContract.test.ts`, `pnpm check` and required CI on the exact head.

## Acceptance

- Red-first test fails on origin/main `a6202ffacd` and passes after; the reset proof step includes the masked admin env and `check "admin@reviewer.skipwait.me"`; the workflow test secret-handling guard stays green; focused tests, `pnpm check` and required CI on the exact head pass (D-082).
- The next delegated reset run proves or names the admin binding before starting signed-in Live QA; no reset is run by this row itself.
- No change to the server routes, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Decision: [D-4026](../decisions/D-4026.md) (CEO review, D-085, D-515 stand-in — the board's red, blocked and re-sync rows).
- Code on origin/main `a6202ffacd`: `.github/workflows/reviewer-qa-passwords.yml:73-118`; `.github/workflows/deploy-api.yml:311`; `scripts/build-deploy-secrets.mjs:67-69`; `wrangler.jsonc:160`; `server/_core/reviewerLogin.ts:17-20,119`; `server/configContract.test.ts:112-132`; `scripts/liveQaWorkflows.test.ts:10-71`.
- QA modes: `scripts/liveQaSafety.mjs:9,175`; `scripts/liveQaChatMoneyGuard.mjs:117`; `scripts/liveQaPrivacy.mjs:130`; `scripts/liveQaAdminJobs.mjs:153`; `scripts/liveQaAdminFlowHealth.mjs:83`.
- Reports: D-4500 (`docs/decisions/D-4500.md`, merged `09bff72660`); issue #8302; live-qa run 53282258440; reviewer-qa-passwords run 52063562759; deploy-api run 53332181270.

## Status

- OPS-reviewer-reset-admin-proof: todo — registered by CEO review (D-085, D-515 stand-in, red/blocked/re-sync focus), 2 Jan 2027, origin/main `a6202ffacd95b905b84e1b2cb7573b8e5dfa1bb5`, decision D-4026, row file `docs/plans/rows/202701021900-OPS-reviewer-reset-admin-proof.json`. Built: not yet.
