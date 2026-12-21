# P0-email-code-sample-actions: read the production `otp_send` sample through Actions (D-985)

**Row:** `P0-email-code-sample-actions` (Tier 2, P0 as a dependency of `P0-email-code-server`) · lane `p0-email-code-sample-actions` · branch `agent/queue/p0-email-code-sample-actions` · `syncedTo: D-985`.

## Why (21 Dec 2026, main `88b3a3f52`)

- `deepseek-v4.1-flash · 3eb4` reported `P0-email-code-server` blocked at 2026-12-21T02:36:48Z: the merged reader `server/_core/otpSendLog.ts` exits 2 with `CLOUDFLARE_ACCOUNT_ID is not set` (`server/_core/otpSendLog.ts:115-116,151-159`). A session has neither `CLOUDFLARE_ACCOUNT_ID` nor `CLOUDFLARE_API_TOKEN`; both names exist only as repository Actions secrets (`gh secret list`, names only).
- No workflow runs the reader (`.github/workflows` has no `otpSendLog` or `otp_send` reference), so the authorized read cannot happen from a session.
- D-525 authorizes one sanitized production `otp_send` read through the reader with the existing deployment credentials; D-373 (3) says credentials travel through the pipeline, never between sessions. The session's `gh` token carries the `workflow` scope, so `gh workflow run` works once the workflow is on `main`.
- D-985 rules the block valid and moves the read to a workflow-dispatch job that uses the two existing repository secrets.

## What to build

1. **`.github/workflows/otp-send-sample.yml`** — `workflow_dispatch` only (no `push`, `schedule`, `pull_request` or other trigger) with:
   - `inputs.from` and `inputs.to`: `required: false`, `type: string`, description "ISO time or epoch milliseconds". The reader defaults `to` to now and `from` to one hour before; a 7-day maximum is the reader's own limit.
   - `permissions: contents: read`; `concurrency: { group: otp-send-sample, cancel-in-progress: false }`.
   - one job (`runs-on: ubuntu-24.04`, `timeout-minutes: 15`): `actions/checkout@v4`, `pnpm/action-setup@v4`, `actions/setup-node@v4` (`node-version: 22`, `cache: pnpm`), `pnpm install --frozen-lockfile`, then one step that runs `pnpm exec tsx server/_core/otpSendLog.ts`, passing `--from "$FROM"` / `--to "$TO"` only when the two step `env` values are non-empty, with `CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}` and `CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}` in the step's `env` — never echoed, never printed, never uploaded. Pass the dispatch inputs through step `env` (`FROM: ${{ inputs.from }}`, `TO: ${{ inputs.to }}`), never interpolated directly inside `run:`. The reader prints only the sanitized single-line JSON (`event`, `plane`, `latencyMs`, `outcome`, optional safe `requestId`). Append stdout to `$GITHUB_STEP_SUMMARY` and keep the exit code (0 sample, 1 no line in the window, 2 error such as the 403 permission refusal).
2. **`scripts/otpSendSampleWorkflow.test.ts`** — a shape guard reading the workflow file: the only trigger is `workflow_dispatch`; inputs `from` and `to` exist; the only `secrets.*` references are the two Cloudflare names, in the reader step's `env`; the only `pnpm exec` command is the reader; no `echo` of a secret variable; `permissions` are `contents: read`. No network, no Actions run.
3. **Land, then dispatch and record.** After the workflow is on `main` and `main` CI is green:
   - choose a window of up to 7 days that covers a real production sign-in-code send (for example the last 24 hours);
   - `gh workflow run otp-send-sample.yml -f from=<ISO> -f to=<ISO>`, then `gh run watch <id>` and read the run summary — the sanitized line is the sample;
   - record the one sanitized line in `docs/plans/P0-email-code.md` under "The send line" — only `event`, `plane`, `latencyMs`, `outcome` and a safe `requestId` — and report landed on this row. A 403 is D-525's one owner click (Account › Workers Observability › Read on the existing token): record the reader's exact message and report blocked naming that click.
4. When the sample is recorded, set this row `done` and `P0-email-code-server` can then take its dispatch-and-record step (see `docs/plans/P0-email-code.md`).

## Acceptance

- The workflow has no trigger but `workflow_dispatch`; it reads the two existing secrets only into the reader step's env; the sanitized sample line is recorded in `docs/plans/P0-email-code.md` from a real run, or the 403 permission message is recorded as the one owner click.
- No secret value, account id or token is printed, logged or committed.
- Focused checks: `npx vitest run scripts/otpSendSampleWorkflow.test.ts`; `node scripts/check-deploy-triggers.mjs`; `pnpm check`; `pnpm build`.

## Unchanged

No product runtime code, switch, schema, migration, new environment name, dependency, price, money, login, identity, privacy, legal-text or ranking-order change. No new secret or token scope is added or widened; only the two existing repository secrets are read by the job. D-525, D-980 and D-373 (3) stand.
