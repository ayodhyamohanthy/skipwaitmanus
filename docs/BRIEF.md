# SkipWait brief — read this first (every AI model)

Sources: `docs/DECISIONS.md` (frozen rulings, D-225), `AGENTS.md` (rules/map), `docs/KIT_V4_BUILD_PLAN.md` §3b (queue). Read all; they win; fix conflicts in the same push (D-073).

## What SkipWait is
- skipwait.me: a job seeker sends one ask (an official careers-site or ATS job link, a resume, a short note); only that employer's work-email-verified employees can see, accept and refer.
- Goal (D-010, D-026): the go-to global referral site; get people referred faster. Referrals are the product; credits drive revenue; quality is the moat; never risk money. Gauges: `docs/MAGIC_GAUGE.md`, `docs/AGENT_READY.md` (D-442/3).

## Rules you must not break
- **Frozen (D-059; P0s, new data or newer owner rulings only):** D-004, D-005, D-006, D-010, D-012(3), D-019, D-023, D-026, D-030 with D-049/D-057, D-031, D-039, D-041, D-042, D-044, D-055.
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
- **No half-baked flows.** Ship end-to-end: log/alert/explain failures plainly; every screen handles loading/empty/error/offline. Money changes: idempotent, reconciled, recoverable. Pending action: one idempotent email + direct link, max one/person/day (D-060).
- **Design (D-120, D-150).** All screens, landing to admin: goal UI/UX, goal line, one next step, one black commit (`design/goal-ui/DOCTRINE.md`); never recolor old layouts black. Keep tokens until each surface moves.
- [Company-claim sign-in (§5d)](plans/D-048-retire.md#5d-d-048-k-kit-company-claim-signin-design-and-acceptance-checkpoint-december-7-2026): under D-332, three existing seeker-auth components now use Goal primitives in place with exports, auth behavior and copy retained; `COMPANY_CLAIM_ENABLED`/`VITE_COMPANY_CLAIM` remain off, with focused verification, required CI and canonical proof pending.
- **Public repo (D-059).** Never commit a secret or put one in a `VITE_*` key; no business numbers or personal data in docs, fixtures or commits.

- Release flags: [banded](plans/PRICING-banded-checkout.md) `BANDED_SALES_ENABLED=true`; [no-expiry/reconfirm](plans/D-174-expiry-clock-removal.md) `ASK_NO_EXPIRY_ENABLED=true`, `ASK_RECONFIRM_ENABLED=true`. Legacy off: `CREDIT_PACKS_ON_SALE=false`, `PASS_SALES_ENABLED=false`.

## Working with the owner

- **Roles (D-348):** Any capable session builds; ownership/required CI apply, no review (D-347).
- Be brutally honest (D-023): risks first, strongest counter-argument, rate ideas 1–10, "I don't know" over guessing. Each session: fetch `main`, read new decisions, report log/rated ideas (D-026). D-123/D-126: research, decide on merit, ship flagged, report deviations.
- Never override decisions; evidence-backed recommendations only. Value-adding features pre-approved (D-091). Owner approval: real cash, posts in his name, live prices/credit rules, new charges, anything upsetting users (D-123). Register once at highest ID + 1 across main/open branches; sync affected docs in the same push (D-068).

## How to pick work
- **`build`/`resume`/`continue`/`next` (D-225):** [Preflight](BUILD_CONTINUITY.md): fetch main, read instructions/decisions/prior repo-only outcome, check goal/ownership; run `node scripts/next-task.mjs --claim "<your model name>"`, do only its task. Use only its session-tagged name. Newer decisions win: `--report blocked` with ID; named work waits for `re-sync (D-nnn)` (D-202). `docs/plans/assignments.json`: red main; own unfinished (unowned pending above first); unowned pending; new. Red/blocked holds lane/dependents; unmet dependencies hold landing only (D-315); red main holds landings (D-324). No push/`--heartbeat` for 2h frees a claim. `--report` stops/landings/PRs/blocks to CEO; `--status` board. See `docs/DELEGATION.md` §4a.
- [Sharing](plans/SHARE-waiting-request.md): proven native company/role by consent; jobs private; off.
- [Erasure](plans/PRIVACY-erasure-recovery.md) off; gates remain. [Coach](plans/REASONS-coach-release.md)
- [Board discovery](plans/SEARCH-board-discovery.md): original kept; +4 rows, migration first; Wikidata enumeration refused; off/planning only.
- [Best bets](plans/TOP-features.md) (D-456/D-475, L6): saved-profile fit, capacity tie-break; source off; runtime/CI/activation unverified.
- D-074/D-235: packet paths only; push each commit; preflight/pick after handoff. D-370/D-373: protected PR auto-merge, green required CI, no review/model gate. QA passwords: Actions secrets only.
- [Candidate contracts](plans/REFERRER-search.md): off.

## How to ship
- Stack: Express, React, TypeScript, Azure MySQL (Drizzle), Tailwind, React Query; Cloudflare Containers and Pages; pnpm 10, Node 22+.
- Branch/worktree per lane; no force-push, history rewrite, `git reset --hard` on shared trees or others' files in commits. Logic: failing test first. Zod at every boundary; contracts in `shared/`; no `any`. Every query checks signed-in owner/company scope (MySQL: no RLS), with cross-user tests. Compute time in-app, never MySQL `NOW()` vs `Date.now()`. Logs/Sentry: no tokens, query strings, personal data, single-use links. Dependencies need owner approval; env keys in `.env.example`; forward server secrets in `src/worker.ts`.
- Gate, on your commit merged with latest `origin/main`: `pnpm check`; `node scripts/design-token-audit.mjs`; `bash scripts/lint-deploy-migrations.sh`; `node scripts/check-deploy-triggers.mjs`; `LANG=en_US.UTF-8 pnpm vitest run`; `pnpm build`.
- **Green before `main` (D-082/D-370).** Integrate main; protected PR auto-merge (merge commit) needs exact required CI + green main CI. Red main: only its fix lands. No independent review/landing slot, direct main push, bypass, weakened tests or `--no-verify`. Docs-only: focused checks + required CI; main moving alone needs no full local re-gate.
- **Release proof.** Path-filtered deploys need target main CI before migrations/uploads; red/missing/skipped/superseded evidence refuses release. Recovery: [`docs/DEPLOY.md`](DEPLOY.md). Verify web/API expected SHA/readiness/active revision; inspect changed UI at 1280/390. After live check: `node scripts/branch-cleanup.mjs --apply --only <id>`. Done needs exact release evidence.
- Migrations: the next free number on `main` (`drizzle/deploy/`) and in plan §5; never destructive; schema-dependent code lands only after its migration is verified.
- Actions §6; map `AGENTS.md`; outcomes and resume suggestions off.
- [Landing continuation](plans/LANDING-global-trust.md): #2321/`628ede1f` merged; keep its later exact concept. Existing FIFO row `todo`, D-478; fresh/uncreated `agent/queue/global-trust-landing-acceptance-20261207`. Packet repairs + canonical demo `/`→own-home proof pending. Deployment/46 tests are baseline, not repaired acceptance; registration grants no runtime pass/approval.

## Group Plan

Bulk referrals, later single seats, institution-only 10%, verified-payment activation/emails.
[Slices](plans/GROUP-plan-split.md) preserve candidate approval; D-413 records commercial terms. Build disabled;
Orders built, unmounted.
