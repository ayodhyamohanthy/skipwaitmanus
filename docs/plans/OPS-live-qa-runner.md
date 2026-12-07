# Packet OPS-live-qa-runner: signed-in live QA without handing passwords around (D-373)

> Read `docs/BRIEF.md` first, then this packet. Three rows share it (D-134): `OPS-reviewer-plaintext-reset` (section 2), `OPS-live-qa-runner` (section 3) and `OPS-reviewer-employer-role` (section 3b). The last extends both earlier rows; keep separate worktrees and integrate current main. Each lands on green required CI (D-370).

| Field | Value |
|---|---|
| Rows | `OPS-reviewer-plaintext-reset` (Tier 1: deploy pipeline and production secrets), `OPS-live-qa-runner` (Tier 1: reads credentials, signs in to production), `OPS-reviewer-employer-role` (Tier 1: optional employer credential transport and captures, section 3b) |
| Decisions | D-373 (this packet), D-366 (2) (agents run the reviewer reset; its storage clause is replaced by D-373 (3)), D-369 (secrets ride the release), D-346 (4) (agents run live QA with the demo accounts), D-059 (no secret in the repository), D-370 (green required CI lands every pull request) |
| Verified against | `main` `be9d67e8` on 2026-11-21 |
| Unblocks | `LAUNCH-live-qa`, and every release row whose acceptance still lacks signed-in production captures (for example `D-048-R-home-signed-in`, `D-048-K-home`) |

## 1. Why (evidence)

D-366 (2) let an agent session reset the two demo passwords and keep the plaintext only in that session's private storage. In practice the passwords and the browser ended up in different sessions:

- Nov 20, report `7ca427c1a`: the session holding the passwords signed in as both demo accounts and read 16 authenticated endpoints, but browser capture failed in its environment.
- Nov 21, report `cbe63dbc7`: a session with a working browser could not sign in, because "reviewer passwords were rotated by the 17:29 UTC Deploy API dispatch, so only the session holding the new ones can sign in".

So `LAUNCH-live-qa` has had no signed-in 1280/390 captures since Nov 19, and every release row that cites it is held. GitHub Actions has both a browser and a protected secret store, so the signed-in pass moves there. Nobody hands a password to anybody.

The demo usernames are public in `server/_core/reviewerLogin.ts`: `seeker@reviewer.skipwait.me` and `referrer@reviewer.skipwait.me`. The referrer demo account is verified at the company domain `reviewer.skipwait.me`, so its queue holds no real seeker's request; the seeker demo account sees only its own data. The admin demo account exists only where `REVIEWER_ALLOW_ADMIN=true`, never in production, and this packet never uses it.

## 2. Row OPS-reviewer-plaintext-reset: one secret pair for the release and for QA

**Today.** The reset (`Reviewer QA passwords` with `confirm=reset`, or Deploy API with `reset_reviewer_passwords=true`) reads two scrypt hashes from the repository secrets `REVIEWER_SEEKER_PASSWORD_HASH` and `REVIEWER_REFERRER_PASSWORD_HASH`, validates them and uploads them with the Worker version through the release-time secrets file (`scripts/build-deploy-secrets.mjs`, D-369). Whoever provisions those hashes must compute them with a tool, and nothing else in the pipeline can sign in, because only hashes are stored.

**Change.**
1. Two new repository secrets hold the plaintext: `REVIEWER_SEEKER_PASSWORD` and `REVIEWER_REFERRER_PASSWORD`. Declare both in `.env.example` as workflow-only secrets with blank values and a one-line purpose, exactly like `REVIEWER_RESET`, and extend the config-contract test.
2. In the reset path only, Deploy API passes the two plaintext secrets to `scripts/build-deploy-secrets.mjs` next to the existing hash inputs. The builder:
   - with **both** plaintext values set, derives each hash in the runner with the same algorithm as `hashReviewerPassword` (`scrypt$<16 random bytes as hex>$<scryptSync(password, salt, 32) as hex>`, Node defaults) and writes those hashes into the secrets file under the existing Worker names;
   - with **neither** set, keeps today's behaviour (the hash secrets, with their existing format checks);
   - with **one** set, or a plaintext value shorter than 16 characters, exits non-zero before any production step, naming the missing or short input without printing a value.
3. Every job that receives a plaintext value masks it first (`::add-mask::`). No value goes into a command argument, log, step summary or artifact. The secrets file stays mode 0600 in a private temporary directory and is removed on exit. Ordinary deploys (reset off) pass no reviewer material and keep the Worker's current bindings, as today.
4. Update the recovery guidance in `.github/workflows/reviewer-qa-passwords.yml` and `docs/plans/OPS-deploy-secrets-file.md` section 6: the owner sets the two plaintext secrets on GitHub's settings page, then runs the reset.

**Tests** (red first, synthetic values only): derived hash accepted by `verifyReviewerPassword` and a different password rejected; both, neither, one and short cases; the masking and the "no value in arguments, logs or artifacts" checks already used for the hash inputs; ordinary deploy unchanged; per-job rerun validation kept.

**Done means:** green required CI on the pull request; after landing and provisioning (section 4), one real reset on `main` whose exact release reports ready, and both demo sign-ins on that release, proven by the first `OPS-live-qa-runner` run (or a sanitized receipt if the runner has not landed yet). That run also closes `OPS-reviewer-credential-transport`'s pending live check.

## 3. Row OPS-live-qa-runner: a workflow that signs in and captures

**New files:** `.github/workflows/live-qa.yml`, `scripts/live-qa-signed-in.mjs`, `scripts/liveQaSignedIn.test.ts`.

**Triggers.**
- `workflow_dispatch`, with one optional input `roles` (`both`, `seeker`, `referrer`, `employer` or `all`; default `both` retains seeker + referrer only).
- `workflow_run` of `Deploy API (Cloudflare Containers)` and `Deploy Web (Cloudflare Pages)`, completed on `main`, running only when the conclusion is `success`. A `workflow_run` workflow always runs the default branch's file.
- Never `pull_request` or `push`.

**Job.** `ubuntu-latest`, `permissions: contents: read`, `concurrency: live-qa` (cancel-in-progress false), timeout 20 minutes. Check out `main` except for the manual-`navigate` case below, `pnpm install --frozen-lockfile`, install Chromium the way `ci.yml` does (cached `playwright install --with-deps chromium`), then run the script. The script gets the two plaintext secrets through `env` only, masked first.

**Manual-`navigate` exception — local implementation checkpoint (December 7).**
[`LANDING-global-trust`](LANDING-global-trust.md#latest-main-integration--2026-12-07)
registered ownership before implementation for this shared `live-qa` job's checkout:
`${{ github.event_name == 'workflow_dispatch' && inputs.mode == 'navigate' && github.sha || 'main' }}`.
An explicit manual `navigate` dispatch uses its immutable runner SHA, allowing
the authorized seeker's and referrer's read-only canonical `/`→own-home probes at
1280/390. Automatic runs and manual `journeys`/`passkey` retain `main`; other jobs,
inputs, permissions, secrets, auth and commands remain unchanged. The runner SHA
identifies probe source and is distinct from the live web/API SHAs recorded by
the probe; it proves no candidate deployment. The correction is implemented and
locally validated, uncommitted at this checkpoint on `b37c1cf7a`. Only the shared
checkout line changed; all five other jobs are byte-preserved. The signed-in test
removes only the obsolete global `ref: main` assertion and its title's `main`
word, preserving existing +202/−19 journey fixtures. Red first: 56 passed / 2
failed; after the fix, 4 files / 243 tests, strict helper TypeScript and root
`pnpm check` passed (Node 22.23.2 / pnpm 10.34.7). The landing packet links the
source receipt. Required CI on pre-change `b37c1cf7a` does not certify the new
implementation commit; main `f8ef9af5ae` is not integrated, PR #2340 remains
draft/BEHIND/MERGEABLE. No dispatch or canonical `/`→own-home acceptance has run. The
five-row workflow overlap and signed-in test overlap are recorded in the landing
packet. Additional test overlap includes the in-review `OPS-faq-privacy` row via
broad `scripts/` ownership; it does not own the workflow. Unpublished same-hunk
ownership/agreement remains unknown, with concurrent
work preserved and rechecked before integration under D-309/D-314. No credential,
privacy, auth, pricing or legal boundary changes.

**`scripts/live-qa-signed-in.mjs`.**
- The origin is the constant `https://skipwait.me`. No input, variable or environment value can change it: the passwords are sent to that origin and nowhere else.
- First it reads `/api/health/ready` and the web page's release identity, and records the API and web SHAs.
- For each role it creates one browser context and signs in once through the context's own request API (`POST /api/auth/reviewer/sign-in` with the fixed demo email), so the session cookie stays in the context. Any answer but 200 stops that role immediately with a plain message, and is never retried: the endpoint allows 8 tries per email in 15 minutes. A 401 means the repository secrets do not match the live release, and the message says to run the reset in section 2. A 404 means `REVIEWER_LOGIN_ENABLED` is off in production.
- Routes, each checked against `client/src/App.tsx` when the row is built (drop a route that no longer exists, and say so in the pull request):
  - seeker: `/plans`, `/billing`, `/requests`, `/ask`, `/explore`, `/alerts`, `/inbox`, `/messages`, `/profile`, `/settings`, `/invite`, `/support`, `/assistants`, `/approve`, `/connect-assistant`, `/agents`;
  - referrer: `/referrer-home`, `/queue`, `/referrer/impact`, `/inbox`, `/invite`, `/profile`, `/settings`.
  - employer (explicit `employer` or `all` only): `/employer`, `/employer/talent`, `/employer/billing`.
- The four static, read-only assistant routes support `D-048-K-assistants` canonical proof without using grant, approval, token or form controls or changing secrets.
- At 1280×900 and 390×844 for each route: navigate, wait for the network to go quiet (capped), take a full-page screenshot, and record the document title, the HTTP status of the document, uncaught page errors, console errors, failed requests with status 500 or above, requests with status 400 to 499 as `<status> <method> <path>` with the query string removed (third-party origins kept, D-387), and at 390 whether the page scrolls sideways (`scrollWidth > innerWidth`).
- The runner's only UI interaction is opening the Account menu, confirming Sign out is visible, and closing with Escape; it never selects Sign out, uses assistant grant/approval/token controls, submits forms, visits `/admin`, or makes a business mutation. No money moves.
- Output: `live-qa/<role>/<route>-<width>.png`, `live-qa/summary.json` (release SHAs, per-route results, findings) and a short Markdown table in `$GITHUB_STEP_SUMMARY`. Upload `live-qa/` as the artifact `live-qa-<web sha>` with 14-day retention.
- Exit codes: 1 when a requested password secret is missing (on every trigger, including after a release: D-387 replaced the earlier passing notice), a sign-in fails, a document answers 500 or above, a page throws or does not load, or its account menu check fails; 0 otherwise. Console errors, 4xx requests and sideways scroll are listed as findings without failing the run.

**Tests** (fixtures, no network): the origin cannot be overridden; a password never appears in any line the script prints, in `summary.json` or in an error message; sign-in failure stops the role with no retry; the route list and the exit-code rules; the workflow file has no `pull_request` or `push` trigger, reads the secrets only through `env`, masks them, and pins the origin.

**Done means:** green required CI on the pull request. After the two secrets exist (section 4), one real run on `main` with both sign-ins passing and the artifact uploaded. Its run link is the evidence `LAUNCH-live-qa` attaches.

## 3b. Row OPS-reviewer-employer-role: the employer demo account joins the reset and the runner (D-416)

**Why.** `D-048-R-employer-talent` and `D-048-R-employer-billing` need signed-in employer captures on skipwait.me. `server/_core/reviewerLogin.ts` already defines `employer@reviewer.skipwait.me` (`REVIEWER_EMPLOYER_PASSWORD_HASH`), but the reset and the runner carry only the seeker and referrer passwords, so nobody can sign in as the employer (D-416 (2)).

**Change** (same pattern as section 2, backward compatible):
1. One more workflow-only repository secret, `REVIEWER_EMPLOYER_PASSWORD`, declared in `.env.example` beside the other two and in the config-contract test.
2. The reset path of Deploy API and `Reviewer QA passwords` pass it to `scripts/build-deploy-secrets.mjs`, which derives `REVIEWER_EMPLOYER_PASSWORD_HASH` exactly as for the other two. The employer secret is optional: unset, the reset behaves as today and leaves the employer binding untouched; set but shorter than 16 characters, it fails before any production step. Masking, the 0600 file and the "no value in arguments, logs or artifacts" rules apply unchanged.
3. `scripts/live-qa-signed-in.mjs` gains the `employer` role with routes `/employer`, `/employer/talent` and `/employer/billing` (checked against `client/src/App.tsx` by the tests); `roles` accepts `employer` and `all`. The default stays `both`, so existing runs are unchanged; a run asking for `employer` without its secret exits 1 like the other roles.
4. Section 4 gains the third secret; recovery guidance in `reviewer-qa-passwords.yml` names it.

**Tests** (red first, synthetic values only): employer hash derived and accepted by `verifyReviewerPassword`; unset keeps today's two-role file; short value refused; route list matches `App.tsx`; `parseRoles` cases; no password in output, summary or errors.

**Done means:** green required CI. After the owner adds `REVIEWER_EMPLOYER_PASSWORD`, one real reset and one Live QA run with `roles=employer` signed in on that exact release; its artifact is the signed-in capture the two employer release rows link.

## 4. Provisioning, once (the owner only, D-374/D-416)

1. In GitHub, open the repository's **Settings → Secrets and variables → Actions → New repository secret**. Add `REVIEWER_SEEKER_PASSWORD` and `REVIEWER_REFERRER_PASSWORD`: two different passwords of at least 16 characters. Keep them in a password manager if you want to sign in yourself; nobody else needs them.
   - For employer captures, the owner additionally sets `REVIEWER_EMPLOYER_PASSWORD` (16+ characters on one line). It is optional for the reset and for `both`; never send it through workflow inputs or share its value. After the reset release is ready, run Live QA with `roles=employer` or `all` and `mode=navigate`; keep its exact API/web identities and artifact link. `all` requires all three secrets. An absent employer secret leaves the existing binding untouched; a short or multiline value fails before any production write.
2. After `OPS-reviewer-plaintext-reset` lands: **Actions → Reviewer QA passwords → Run workflow**, type `reset`. The job waits for the Deploy API run it dispatched and, when that succeeds, starts **Live QA (signed in)** itself (D-387): a run started with the workflow's token creates no `workflow_run` event, so the release trigger alone would never fire after a reset.
3. Check that Live QA run: both roles signed in. From then on the runner also starts by itself after every production release that a person or a push started.

Agents may run steps 2 and 3 after the owner provisions the secrets; no session sets them or asks for their values (D-374 (2), D-416 (3)). Never put a value in the repository, a log, an artifact, a chat, a command argument or a pull request.

## 5. Rules

- D-059: no secret value in the repository, logs, step summaries, artifacts, comments or chats. Artifacts hold screenshots of the demo accounts only.
- Login rule unchanged (D-030, D-049, D-057): the reviewer route stays behind `REVIEWER_LOGIN_ENABLED`. Referrer product sign-in stays work-email code only; the demo route is a QA and review tool.
- No real money (D-065): navigation only.
- Every existing deploy gate stays: release gate, migration-first, exact-SHA readiness, the closed `workers.dev`, admin gate.

## Status

One line per row (D-134): `<id>: in progress — <who> — <date> — branch <b>` when it starts, `<id>: done — <sha>` when it is on `main` with its live proof.

- Registered by Claude Code (session `ccr-f3a4e037-1voydq`) on 2026-11-21 under D-373. Nothing built yet.
- D-374 (2), 2026-11-21: the owner adds the two plaintext secrets (section 4, step 1). No session sets them or asks for their values. Steps 2 and 3 are any session's once `OPS-reviewer-plaintext-reset` lands.
- OPS-reviewer-plaintext-reset: landed through #1457 (merge `2186b0ba`) — Claude Code · e969 — 2026-11-21. Live acceptance, one real reset with both demo sign-ins on that exact release, waits for the owner's two secrets (D-374 (2), section 4 step 1). The first `OPS-live-qa-runner` run is that proof.
- OPS-live-qa-runner: in progress — Claude Code · e969 — 2026-11-21 — branch agent/queue/ops-live-qa-runner
- OPS-reviewer-employer-role: in progress — GPT-6.1 Sol · 9267 — 2026-11-30 — optional employer reset and explicit employer/all capture roles on [the claimed carrier](https://github.com/ayodhyamohanthy/skipwaitmanus/tree/agent/queue/ops-reviewer-employer-role); protected CI and live reset/capture acceptance unverified; repository secret-name readback found no employer password provisioned.
