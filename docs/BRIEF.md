# SkipWait brief — read this first (every AI model)

Sources: `docs/DECISIONS.md` (latest owner rulings; frozen until reopened, D-225), `AGENTS.md` (rules/map), `docs/KIT_V4_BUILD_PLAN.md` §3b (queue). Read them in full. If this brief disagrees, they win; fix it in the same push (D-073).

## What SkipWait is
- skipwait.me: a job seeker sends one ask (an official careers-site or ATS job link, a resume, a short note); only that employer's work-email-verified employees can see, accept and refer.
- Goal (D-010, D-026): the go-to global site for job referrals, getting people referred faster. Compass: referrals are the product; credits are the revenue engine; quality is the moat; never risk anyone's money. Gauges: `docs/MAGIC_GAUGE.md`, `docs/AGENT_READY.md` (D-442/3).

## Rules you must not break
- **Frozen to Nov 17 (D-059; P0s, new data or the owner's newer word only, e.g. D-132):** D-004, D-005, D-006, D-010, D-012(3), D-019, D-023, D-026, D-030 with D-049/D-057, D-031, D-039, D-041, D-042, D-044, D-055.
- **Login (D-030, D-049, D-057, D-406).** Seekers: email link+code (D-406, switch off until released), Google, Microsoft, GitHub, LinkedIn, Slack, email + password; skipwait.me only. Referrers: work-email code (+link, D-406) only on every visit/surface; never password/social (D-081); use `referrerSignInHref()` (`client/src/lib/referrerSignIn.ts`), never `SignInButton`/`openSignIn`. Passkeys: seekers; referrers on the work-email account only (D-408); no Apple (D-333). Pinned by `client/src/pages/loginRule.test.tsx` and `signIn.test.tsx`.
- **Identity.** One canonical person plus verified login aliases: match the exact alias first, never link or merge on an unverified email, never combine two people's credits, asks or referrals; a suspension or sign-out covers every alias.
- **Money.**
  - Never choose an option that spends the owner's money (D-031). Referrers are never paid; basic referring is free (D-055). Referrer priority plans (D-219 (7)) charge nothing until their routing is designed and tested.
  - Fairness (D-006, D-040): never sell referrals, a ranking of people, priority (except that unlaunched plan), visibility or seeker-to-referrer payments; company plans charge nothing until built and tested; employers buy only labeled ads and tooling; referrers never see a seeker's plan; at most 2 open asks per company.
  - A money path that cannot deliver is switched off, never deleted without the owner's say-so (D-042); nothing is offered that the code does not grant (D-044).
  - Charges follow the banded quote: included, monthly free, then purchased at the request level (D-367). Uncovered requests wait free; charge once at first visibility, hold on shortfall (D-034/D-047). Refunds return eligible original sources; employee declines stay charged (D-147). No request expiry; confirm after 30 days before delivery/spend (D-174/D-193/D-411). D-038 timers still run.
  - Say it in referral-only words (D-173, D-180): no page says "credit(s)" or the noun "ask"; requested, accepted and submitted stay distinct. Import money lines from `shared/moneyCopy.ts`. Never call referrals simply "free".
  - Catalog: 3 free referrals a month at any level with a verified card (D-219; D-079 switch off), no welcome credits, no reverse trial (D-051); legacy packs paused (D-219, D-214); passes unsold (`PASS_SALES_ENABLED = false`); Pro/Max gone (D-067). Banded sync provisions prices only (D-367). "India price", no GST (D-007).
  - Pricing (D-219, docs/PRICING.md): frozen banded seeker plans and per-level extras are on sale (#1664, D-370); D-132's credit model stays off. Release readbacks are not complete checkout/payment proof. Writing rule (D-153, frozen): intent first; promise only what works.
  - Seeker payments run only through Chargebee; banded INR/USD use Razorpay (D-367), legacy USD recovery may use PayPal. Never make a real payment (D-065): use test modes, mocks and fixtures. Read `docs/PAYMENTS_TEST_RUNBOOK.md` before touching payments, refunds or credits.
- **Privacy and trust.** A referrer sees no seeker name or resume, and no seeker can message a verified referrer, until that referrer accepts (D-019(e), D-012(3)). A block hides two people from each other everywhere, including delivery. No public per-referrer metrics, invented numbers, sample data, dark patterns, false urgency or pressure on referrers. Agents never reword Terms, Privacy, Refund or Cancellation (live legal text); list those lines for the owner in plan §6.
- **Basics always work (D-019).** Payments, logins and the seeker, referrer and admin flows. A broken basic is a P0: restore it, verify live, report. Changing how a basic works needs the owner.
- **No half-baked flows.** Ship a flow end to end or not at all: every failure is logged, alerted and shown in plain words; every screen handles loading, empty, error and offline; every money change is idempotent, reconciled, recoverable. A user with a pending action gets one idempotent email with a direct link, at most one a day (D-060).
- **Design (D-120, D-150).** Every screen, landing to admin, is redesigned to the goal doctrine, UI and UX (goal line, one next step, one black commit), never the old layout in black (`design/goal-ui/DOCTRINE.md`); until one moves, keep its tokens.
- **Public repo (D-059).** Never commit a secret or put one in a `VITE_*` key; no business numbers or personal data in docs, fixtures or commits.

- Release flags: [banded](plans/PRICING-banded-checkout.md) `BANDED_SALES_ENABLED=true`; [no-expiry/reconfirm](plans/D-174-expiry-clock-removal.md) `ASK_NO_EXPIRY_ENABLED=true`, `ASK_RECONFIRM_ENABLED=true`. Legacy off: `CREDIT_PACKS_ON_SALE=false`, `PASS_SALES_ENABLED=false`.

## Working with the owner

- **Roles (D-225):** Claude sessions build too (D-348). No step waits for one model. Ownership and required CI still apply; no review (D-347).
- Be brutally honest (D-023): risks first, the strongest counter-argument, ideas rated 1–10, "I don't know" over a guess. Each session: fetch `main`, read new decisions, report the log and rated ideas (D-026). D-123/D-126: research, decide on merit, ship flagged, report deviations.
- Never override a decision; recommend a better one with evidence. Value-adding features are pre-approved (D-091); the owner's word is still needed for real cash, posts in his name, prices or credit rules going live, new charges and anything that could upset users (D-123). Record decisions once in the register at highest ID + 1 across main/open branches; sync affected docs in the same push (D-068).

## How to pick work
- **`build`/`resume`/`continue`/`next` (D-225):** [Preflight](BUILD_CONTINUITY.md): fetch main, read instructions/decisions/prior repo-only outcome, check goal/ownership; run `node scripts/next-task.mjs --claim "<your model name>"`, do only its task. Use only its session-tagged name. Newer decisions win: `--report blocked` with ID; named work waits for `re-sync (D-nnn)` (D-202). `docs/plans/assignments.json`: red main; own unfinished (unowned pending above first); unowned pending; new. Red/blocked holds lane/dependents; unmet dependencies hold landing only (D-315); red main holds landings (D-324). No push/`--heartbeat` for 2h frees a claim. `--report` stops/landings/PRs/blocks to CEO; `--status` board. See `docs/DELEGATION.md` §4a.
- [Sharing](plans/SHARE-waiting-request.md): proven native company/role by consent; jobs private; off.
- [Erasure](plans/PRIVACY-erasure-recovery.md) off; gates remain. [Coach](plans/REASONS-coach-release.md)
- [Board discovery](plans/SEARCH-board-discovery.md): original kept; +4 rows, migration first; Wikidata enumeration refused; off/planning only.
- D-074/D-235: follow the packet's paths, push each commit, then preflight/pick after handoff. D-370/D-373: protected PR auto-merge on green required CI, no review/model gate; QA passwords stay in Actions secrets.

## How to ship
- Stack: Express, React, TypeScript, Azure MySQL (Drizzle), Tailwind, React Query; Cloudflare Containers and Pages; pnpm 10, Node 22+.
- Branch or worktree per lane; never force-push, rewrite history, `git reset --hard` a shared tree or commit others' files. Failing test first for logic. Zod at every boundary, shared contracts in `shared/`, no `any`. Every query checks the signed-in owner and company scope (MySQL has no RLS), with a cross-user test. Compute times in the app, never compare MySQL `NOW()` with `Date.now()`. Logs and Sentry carry no tokens, query strings, personal data or single-use links. No new dependency without the owner. Declare env keys in `.env.example`; server secrets need the `src/worker.ts` passthrough.
- Gate, on your commit merged with latest `origin/main`: `pnpm check`; `node scripts/design-token-audit.mjs`; `bash scripts/lint-deploy-migrations.sh`; `node scripts/check-deploy-triggers.mjs`; `LANG=en_US.UTF-8 pnpm vitest run`; `pnpm build`.
- **Green before `main` (D-082/D-370).** Integrate current main; land through protected PR auto-merge (merge commit) with exact required CI and main CI green. Only main's fix lands while it is red. No independent review, landing slot, direct main push or bypass. Docs-only changes use focused checks and required CI; moving main alone needs no full local re-gate. Never weaken a test or use `--no-verify`.
- **Release proof.** Deploys are path-filtered and wait for target main CI before migrations/uploads. Red, missing, skipped or superseded evidence refuses release. Retry/recovery: [`docs/DEPLOY.md`](DEPLOY.md). Verify web/API against expected deployed SHA, readiness and active revision; inspect changed UI at 1280/390. Clean task branches after live check (`node scripts/branch-cleanup.mjs --apply --only <id>`). Mark done only with exact release evidence.
- Migrations: the next free number on `main` (`drizzle/deploy/`) and in plan §5; never destructive; schema-dependent code lands only after its migration is verified.
- Actions §6; map `AGENTS.md`; outcomes and resume suggestions off.
- [Global landing continuation](plans/LANDING-global-trust.md): #2321 merged as `628ede1f`, but acceptance is incomplete. Existing FIFO row returns to `todo`, checked D-478, with a fresh uncreated carrier for the packet's bounded repairs and canonical demo `/`→own-home proof. Preserve the later exact concept; prior deployment/46-test baseline is not repaired acceptance. Docs-only registration supplies no runtime pass or new approval.

## Group Plan

Bulk referrals, later single seats, institution-only 10%, verified-payment activation/emails.
[Slices](plans/GROUP-plan-split.md) preserve candidate approval; D-413 records commercial terms. Build disabled;
Orders built, unmounted.
