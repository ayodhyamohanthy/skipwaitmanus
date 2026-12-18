# Packet MOBILE-app-flow: one goal per screen, both roles captured, an app on the phone

Ruling: D-414 (owner, Nov 27 2026). Mocks reviewed by the owner in session: landing role choice, seeker and referrer sign-in (A + C), the "Where do you work now?" sheet (B) and the two-lane flow (`.review/flow-both-roles.png` in that session; the screens are described below so the packet stands alone).

## 1. Why (measured on skipwaitmanus main `b0442f087`, live web `524b944`, iPhone 13 390x664)
- Landing `/`: 7,070 px tall (about 11 screens), 698 words; the search, its one action, is below the first screen and the cookie card covers the bottom third.
- Sign-in `/sign-in`: 1,268 px (2 screens); the role choice sits mid-page and the five social buttons are below the fold.
- Referrer supply is the bottleneck ("No referrers yet"); most seekers are employed and could refer at their current employer.

## 2. Standing mobile rules (apply to every screen from now on; DESIGN.md carries them)
1. One goal per screen: each mobile screen fits one viewport (100dvh at 390x664 and 320x568) with one primary action in thumb reach; longer content moves to a sheet or the next screen.
2. Signed-in people never see the marketing landing: `/` and the installed app open their home (seeker home, or Queue for a verified referrer).
3. The installed app stays `display: standalone` with `start_url` `/` (already true in `client/public/manifest.webmanifest`).
4. The cookie notice is a slim one-line bottom bar; its wording is unchanged (privacy text is the owner's).
5. Proof content (mass applying vs referral, the hiring-time figures with their source, how it works, fair rules, FAQ) lives on one indexable "How it works" page linked from the landing and the footer; desktop keeps its layout until a later row.
6. Every change ships behind a switch that starts off, with 1280 and 390 captures, and the switch flips only after landing → search-start and sign-in completion are compared with the old version.

## 3. Rows (each lands on its own; switches start off)
### PRIVACY-own-employer-guard (Tier 1) - first
A person never sends a referral request to their own current employer. In `createCompanyReferralRequest` (`server/db.ts`), before any wallet lock or spend, if the requesting person (any alias of the canonical person) holds an active verified work email at the target company domain, refuse with a typed error `own_employer`; nothing is created, reserved or spent, and no notice is sent. The composer shows: "You work at <Company>. We don't send requests to your own employer, so colleagues never see you're looking. Nothing was used." with "Find another company". Waiting/held asks created before the guard are left alone. Owns `server/db.ts` (guard call only), `server/ownEmployerGuard.ts`, `server/ownEmployerGuard.test.ts`, `shared/ownEmployer.ts`, `client/src/pages/explore/useAskComposer.tsx` (the refusal state only), this packet. Tests: canonical-person aliases, unverified or lapsed work email does not block, other companies unaffected, no ledger row on refusal, cross-user isolation.

**Domain scope (D-415 (2)).** "At the target company domain" means: the verified work email's domain equals the request's company domain, or equals any other domain the company directory (`companyDomains`) lists for that company, or is a subdomain of one of them, or one of them is a subdomain of it. Only a verified work email (`profiles.workEmailVerifiedAt` set) on any account of the canonical person counts; a Google or Microsoft sign-in at a company domain does not (known gap, the owner's call after launch). A replay of a request created before the guard (same seeker, same idempotency key) still returns that request.

### MOBILE-landing-choice (Tier 2)
Behind `MOBILE_LANDING_V2` (on since MOBILE-v2-release, D-435 (4); rollback is false): the mobile landing is one screen. Headline "Referrals, straight from people inside."; one line "Verified employees, private requests, no application pile."; "What brings you here?" with two cards: **I want a referral** (black) holding the search field inline ("Company, job title or job link") and "3 free requests a month"; **I can refer someone** ("Help good people in through your company's own process. Always free.") opening the referrer work-email sign-in with the role carried. Small print: "A referral is an introduction, never a promise of a job." Signed-in visitors are routed to their home (rule 2). The long sections move to `/how-it-works` (rule 5) with their figures and sources unchanged. Owns `client/src/pages/Home.tsx`, `shared/landingContent.ts`, `client/src/pages/goal/how-it-works/**`, `client/src/App.tsx` (one route), `scripts/prerender-public-pages.tsx` (the new page), `client/src/components/CookieConsent.tsx` (layout only, rule 4), landing tests, this packet.

### MOBILE-signin-onescreen (Tier 1, sign-in surface; methods unchanged)
Behind `MOBILE_SIGNIN_V2` (on since MOBILE-v2-release, D-435 (4); rollback is false). A: the role chosen on the landing arrives selected ("You chose I want a referral · Switch"), never asked twice; the header Sign in shows both role cards first. C: seeker screen = "Sign in to get referred.", email field, one black "Email me a sign-in link", "Continue with Google" visible, Microsoft/GitHub/LinkedIn/Slack/password under "More ways to sign in", one line of small print. Referrer screen = "Sign in with your work email.", work email, "Send my code", "We'll send a code to confirm you work there. We use it only for that.", "Always free. Referrers are never paid." The login rule is unchanged (D-030/D-049/D-406/D-408): referrer surfaces offer only the work-email code; `loginRule.test.tsx` and `signIn.test.tsx` keep every pin. Owns `client/src/pages/goal/sign-in/GoalSignInPage.tsx`, `GoalSeekerForm.tsx`, `GoalReferrerCodeForm.tsx`, `GoalAuthFrame.tsx`, `client/src/pages/goal/sign-in/mobileSignIn.test.tsx`, this packet.

### MOBILE-both-prompt (Tier 1) - after PRIVACY-own-employer-guard

Behind `BOTH_ROLES_PROMPT` (on since MOBILE-both-prompt-release, D-538; rollback is false). Once per person, right after their first request is sent, a bottom sheet: "Where do you work now?" / "Verify your work email and you can refer good people at your company too." / "Requests you've already sent stay unchanged. New requests won't go to your own employer." / work email / "Verify my work email" / "Not now". It uses the existing in-portal work-email verification (D-057); a dismissal or a verification is stored on the account so it never shows again. Verified people get the Queue tab (existing behaviour). A referrer signed in with only a work email who opens Find is first asked to add a personal login (D-057) so their job search is not tied to their work identity. Owns `client/src/components/requests/BothRolesSheet.tsx`, its test, the mount in `client/src/pages/explore/useAskComposer.tsx` (sent state only), `shared/bothRolesPrompt.ts`, the account-preference read/write it needs, this packet.

### D-089.ui (existing row) - placement approved by D-414 (2)
Built as packet `docs/plans/D-089-request-inbox.md` §4.8, §4.9 and §5.2 specify.

## 4. Not changed
Prices, plan contents, money rules, legal text (Terms, Privacy, Refund wording, cookie wording), the login rule's methods, referrer fairness. No switch goes on without its comparison and real-phone check.

## Remaining work routing

The work-email-only referrer's Find personal-login nudge remains unbuilt, as merged
[#1744](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1744) records. Its registered
[`D-057-referrer-continuity.find` child](D-057-referrer-continuity-find.md) remains draft preparation
awaiting the actual hook and reusable personal-login sheet from its UI dependency; see its
[dependency evidence and resume requirements](D-057-referrer-continuity-find.md#dependency-evidence-and-resume-requirements).
It must consume that real linking/UI result before adding the nudge on both existing discovery frames.
Registration is neither nudge nor release completion and does not reopen completed `MOBILE-both-prompt`.
D-421 kept `MOBILE_LANDING_V2`, `MOBILE_SIGNIN_V2` and `BOTH_ROLES_PROMPT` off; D-435 (4) then released the first two
in MOBILE-v2-release after agent journeys at 390 and 320, with the comparison after launch and the real-phone check the founder's (D-434).

### MOBILE-both-prompt-release (Tier 2, owner Dec 3: "pusht o production whatever is built")

Turn on the built "you can be both" sheet: `BOTH_ROLES_PROMPT = true` in `shared/bothRolesPrompt.ts`, keeping `false` as the rollback. The prerequisite repair now persists dismissal through an authenticated, idempotent POST and the existing operational activity log, serializes by canonical person, removes that receipt during account erasure, and keeps the privacy copy prospective: requests already sent stay unchanged; new requests do not go to a verified own employer. Before the flip: its tests pass with the switch on (an explicit off-value test stays); `pnpm check`, focused tests, `pnpm build`; captures of the sheet after a demo seeker's first request at 390 and 1280, the dismissed state and the verified-already state (no sheet). After deploy: the demo seeker's first-request journey on skipwait.me shows the sheet once, the work-email verification inside it uses the in-portal path (`/api/work-email/otp/*`, D-057), and 24 hours of Sentry are clean.

#### Release precheck (proof pending)

Human: immediately after sending a first request, a seeker wants control, fears exposing their search to colleagues, and expects "Not now" to survive reloads and linked logins. Reciprocity (Cialdini, _Influence_) invites helping others without implying anyone has helped them yet; autonomy (Ryan & Deci 2000) requires a durable, voluntary choice. Both principles are cited in [PSYCHOLOGY.md](../PSYCHOLOGY.md#principles-we-use-and-what-each-means-here). They would thank us only if declining is respected and the privacy explanation is true.

- Capture the sheet, code, verified, dismissed and already-verified states at 1280x800, 390x664 and 320x568. Check every currently supported language and country entry context; current sheet copy comes from `shared/bothRolesPrompt.ts` and is English. Record fallback and gaps rather than claim translation or real-device proof.
- Use keyboard and a screen reader; record actual focus on opening (dialog, without opening the email keyboard), Tab containment and visible focus, announced title/labels/errors, code-field focus, Done focus and return to the sent state on close. Source intent and component tests do not establish the browser result.
- Prove slow, offline and error recovery: failed eligibility reads leave the sent request usable; verification retains the typed address; wrong, expired or rate-limited codes and failed enrollment have an honest retry. A failed dismissal offers Retry or "Dismiss for now", without claiming the choice was saved.
- Match the prospective privacy sentence in `BOTH_ROLES_COPY.privacy`: "Requests you've already sent stay unchanged. New requests won't go to your own employer." Check the own-employer guard across canonical-person aliases; verification must not rewrite an existing request.
- Re-run first-send eligibility, alias, cross-user, already-verified and durable dismissal/replay checks in the existing shared/server/client suites and `e2e/both-roles-prompt.e2e.ts`. The prompt read and dismissal must create or change no referral request or ledger entry; dismissal writes only its operational receipt. Capture before/after evidence without account values. These checks and a release Gauge assessment remain pending for this candidate.

#### c363 continuation and local validation tooling

Repo-safe preflight receipt: the primary resumed `MOBILE-both-prompt-release` as `GPT-6.1 Sol · c363` on `agent/queue/mobile-both-prompt-flip`, following takeover `4cd714666` and claim `204ff7900`. Its current-instruction read used main `46e2e3c`, decisions D-475 through D-478, this packet, `AGENTS.md`, `docs/BRIEF.md`, `docs/PRD.md` and the [previous PR #2115 outcome](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2115#issuecomment-7456802653). The tooling worker also read current `origin/main` `7766836c4`; no newer numbered decision or change to these target paths was found. Goal: loops L4/L6, invite an employed seeker to help others while preserving their sent request and voluntary choice.

Planned paths for this bounded tooling checkpoint: `@e2e/bothRolesPromptRelease.ts`, rename `@e2e/both-roles-prompt-release.e2e.ts` to `@e2e/both-roles-prompt-release.release.ts`, new `@e2e/bothRolesPromptRelease.config.ts`, `@docs/plans/MOBILE-app-flow.md` and `@design/goal-ui/captures/mobile-both-prompt-release/README.md`. The three release QA files extend the row's literal `owns` under D-370's full edit rights; they isolate the true-switch proof without changing the ordinary CI config or runtime. The existing `e2e/both-roles-prompt.e2e.ts` remains in ordinary CI. No dependency, schema, migration or deployment change belongs to this checkpoint.

Before repair, `pnpm exec playwright test -c e2e/playwright.config.ts --list both-roles-prompt-release` incorrectly collected all six true-switch release cases while the source flag was false. The renamed suite now has an explicit config: one worker, no retries, automatic traces/video/screenshots off, a fresh API on port 33163 with `reuseExistingServer: false`, and an explicit already-prepared loopback `E2E_DATABASE_URL` required before execution. Discovery needs no server or database. The helper still requires literal true source for an actual candidate, hashes the renamed suite and config, and puts its temporary Vite env beside the assigned worktree under this session's approved OpenCode scratch root. It never changes the flag or mocks eligibility. Command outcomes and remaining proof are in the [evidence README](../../design/goal-ui/captures/mobile-both-prompt-release/README.md); canonical QA prerequisites below remain open.

#### Canonical QA disposition (D-480, activation pending)

The demo seeker's request history remains intact. Live-QA cleanup withdraws requests and preserves their rows; `server/bothRolesPromptStore.ts` reads the person's first two requests across all statuses and aliases, so cleanup cannot restore first-request eligibility. The [prior PR #2115 acceptance comment](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2115#issuecomment-7456802653) records the original fresh-actor/code-delivery gap.

D-480 (2)(c) supplies the current technical disposition: use a dedicated run-scoped ephemeral seeker in the isolated local MySQL release journeys for positive first-request and in-portal verification proof; canonical checks preserve the demo history, expect an honest `show: false`, verify the deployed flag and authenticated contract with zero 5xx, and retain 1280/390/320 captures plus the full post-release Sentry interval. No fresh production identity, deleted request history or relaxed production predicate is needed. The existing local helper simulates send/DNS/delivery only; OTP verification, the enrollment receipt, ownership, dismissal and requests use the real local handlers and database.

The earlier request for a coordinator acceptance amendment is resolved by D-480; it is not a standing task block. Positive local journeys and captures still precede activation. Canonical signed-in checks and a full enabled-release 24-hour watch remain unverified. The prior pre-release Sentry baseline is dated off-state evidence, not a post-release watch.

#### December 8 verification continuation

Earlier make-green `1c9391649`, `GPT-6.1 Sol · b3e0`, retained PR #2282 and
main `b34b0e806`. D-480's local-positive/canonical-contract disposition governs;
the source switch remains false until actual enabled-candidate proof. The
reported company-selection bottleneck is repaired only in the existing client
test: scope the identical link role/name to its company row and independently
run all three negative-response scenarios under the unchanged timeout. E2E
helper types are named at their owning module; no runtime, eligibility, auth,
ledger, schema, dependency, source-switch or workflow change is introduced.

Exact predecessor CI 47964145671 fails before journeys at inherited
`0137_board_discovery.sql:313`, MySQL 3141. PR #2356 was the earlier collation-only
attempt; current scratch-schema repair belongs to BUG-2366 / GPT-6.1 Sol · 5415
([ownership transfer](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2366#issuecomment-7507079021)). A clean isolated source checkout reuses the
existing installed package store without installation. Local enabled-browser,
captures, canonical and 24-hour acceptance remain unverified, not inferred from
ordinary CI or a missing local database binary.

After the final tooling edit, the five focused shared/server/store/erasure/client
suites pass **65 tests**. The first-request/dismissal mount case finishes in
11.489 s under the unchanged 20 s timeout; all three negative-response cases
pass independently. The release helper/suite/config pass strict TypeScript
using repository compiler options. Dedicated Playwright discovery exits zero
with six cases; ordinary discovery finds zero release cases as intended.
Token, migration and deploy-trigger audits pass. These are deterministic tooling
checks, not executed enabled browser journeys or screenshots. The exact
takeover's CI 47982288898 passes typecheck, all unit shards/aggregate and build,
but the new source checkpoint still requires its own CI. No switch is flipped.

#### 5651 takeover: cache-isolation tooling only

`GPT-6.1 Sol · 5651` retains PR #2282 with main `2241271122` integrated. The only
helper change sets Vite `cacheDir` to `join(envDir, "vite-cache")`, avoiding the
symlinked shared `node_modules` cache while preserving temporary-directory
`finally` cleanup, literal true-source prerequisite and all network guards.
The original fails the explicit-cache assertion; four isolated shutdown/failure
checks, six-case discovery and strict release-tooling TypeScript now pass.
Observed takeover [CI 48000884274](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48000884274),
head `5a16960624`, passes typecheck, all unit shards/aggregate and production build;
E2E fails at schema preparation before journeys. BUG-2366 / 5415 owns that repair,
not this cache checkpoint. Exact new CI, enabled-browser/captures, canonical and
24-hour release proof remain unverified; source stays false. No browser or root
`pnpm check` / `pnpm build` ran in this bounded checkpoint.

## Status

- MOBILE-both-prompt-release: switched on — Claude Code agent — 2026-12-17 — D-538 (owner: turn on what is built); `BOTH_ROLES_PROMPT = true` in `shared/bothRolesPrompt.ts` (false is the rollback), contract test now pins "ships on" while the off path stays covered through the existing `flags.bothRoles` mock seam and the server's `deps.enabled` seam; request history and the PR #2115 dismissal repair untouched. 42 focused files / 597 tests (prompt, sheet, composer, Explore/Ask, erasure suites) passed (one `ask.test.tsx` timeout under concurrent `tsc` load re-ran 18/18 green alone), `pnpm check` passed. The dedicated MySQL release E2E (`e2e/both-roles-prompt-release.release.ts`), 1280/390/320 captures, live captures and the 24 h Sentry watch follow the deploy.
- MOBILE-both-prompt-release: make-green continuation — GPT-6.1 Sol · b9aa — 2026-12-09 — detached integration HEAD `6987243c455f`, task branch origin tip `a0bc771c372a`, main `54d052591649`; frozen install passed and six release cases were discovered. No isolated MySQL server/container runtime is available on this host, so safe schema preparation and browser execution could not start (0 cases, no captures or accounts created). Exact CI 48071336548 confirms immutable `0137_board_discovery.sql:313` MySQL 3141 before journeys; BUG-2366 remains separately owned by GPT-6.1 Sol · 5415. `BOTH_ROLES_PROMPT` remains false; positive local, canonical and 24 h evidence remains unverified.
- MOBILE-both-prompt-release: make-green takeover — GPT-6.1 Sol · 9939 — 2026-12-08 — retained [PR #2282](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2282), head `b18ee9a1ca`, main `2241271122`; focused prompt suites 5 files/65 tests pass (44.33s); exact CI 48071336548 passes typecheck, all unit shards and build, but E2E fails before app startup at `0137_board_discovery.sql:313` (MySQL 3141; shared BUG-2366 / GPT-6.1 Sol · 5415); dedicated disposable MySQL proof is in progress; `BOTH_ROLES_PROMPT` stays false and enabled-browser/canonical/24 h proof remains unverified.
- MOBILE-both-prompt-release: make-green takeover — GPT-6.1 Sol · 5651 — 2026-12-08 — retained [PR #2282](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2282), integrated main `2241271122`; cache-isolation tooling only, four cleanup checks + six-case discovery + strict release TypeScript pass; observed CI 48000884274 fails before journeys at schema preparation (BUG-2366 / 5415), new exact CI pending; source false and enabled-browser/canonical/24 h proof unverified.
- MOBILE-both-prompt-release: make-green — GPT-6.1 Sol · b3e0 — 2026-12-08 — retained [PR #2282](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2282), main `b34b0e806`; scoped query tests/named tooling types, 65 focused tests + strict E2E typecheck and 6-case discovery pass; new exact CI pending, source false and enabled-browser/canonical/24 h proof unverified.
- MOBILE-both-prompt-release: unblocked by D-480 (2)(c) — Claude Code — 2026-12-07 — never delete request history; prove positive first-request + in-portal OTP sheet in dedicated local MySQL E2E (`e2e/both-roles-prompt-release.release.ts`, added to `owns` with its config/helper), capture 1280/390/320 states, flip `BOTH_ROLES_PROMPT = true`, and verify canonical `/api/account/both-roles-prompt` contract + 24 h Sentry watch.
- MOBILE-both-prompt-release: GPT-6.1 Sol · 1d6f — 2026-12-04 — prerequisite repair adds durable canonical-person dismissal, erasure cleanup, truthful prospective privacy copy and retryable client persistence; focused 63/63, `pnpm check`, `pnpm build`, token audit, detector and isolated MySQL 8/8 green; live first-request journey, 390/1280 release captures and 24 h Sentry remain unverified; `BOTH_ROLES_PROMPT` stays false.
- Human: A seeker who just sent a first request wants control and a clear next step, fears exposing the search to colleagues, and expects “Not now” to mean not again. Reciprocity is the honest reason to offer the second role; durable choice and prospective privacy copy preserve autonomy and trust.
- Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8 — focused UI tests cover first-send, dismissal, retry, verification, offline and phone focus; live proof remains pending.
- MOBILE-landing-choice: Claude Code · cb1d — 2026-11-30 — built behind `MOBILE_LANDING_V2` (off; switch in `shared/landingContent.ts`). Phone landing `client/src/pages/goal/home/GoalMobileLanding.tsx` (the packet's words; the seeker card holds the inline search and the page's one black commit — "(black)" read as the black commit, since a black card would hide it; the referrer card opens `referrerSignInHref()`, login rule unchanged); phones only (`useIsPhone`, <641px), desktop keeps GoalLandingV9; signed-in visitors still get HomeSignedIn. `/how-it-works` (`client/src/pages/goal/how-it-works/GoalHowItWorks.tsx`) renders the landing's proof sections, moved unchanged into `LandingProofSections.tsx` (GoalLandingV9's server markup is byte-identical to main). Route always present (the edge middleware must list it, `seoRouteCoverage`), but linked, prerendered and in the sitemap only when the switch is on. Cookie `variant="bar"`: same words and choices, smaller and in the page flow; one line is impossible with the unchanged wording (about 110 characters), so it is about two lines plus the buttons. Proof: `client/src/pages/landingMobileChoice.test.tsx` (12) plus 27 neighbouring suites (340 tests), `pnpm check`, token audit. Captures `design/goal-ui/captures/mobile-landing-choice/` (local Vite, switch forced on in the working tree only, every `/api` stubbed as signed out): the current phone landing is 7,070 px tall at 390x664 (before); the new one fits exactly one screen at 390x664, 375x667, 360x640 and 320x568, with and without the cookie bar. **Before the switch flips:** (1) the landing → search-start and sign-in completion comparison (rule 6) and a real-phone check; (2) the prerendered `/` snapshot is the desktop landing, so a phone loading `/` cold sees it until the bundle mounts; give the snapshot the phone layout or accept that swap; (3) below 375 px wide the search field sits beside its button and the hint "Company, job title or job link" is cut off (the field's label is complete for screen readers).
- XP-landing-mobile: Codex GPT-6 · 6e8f — 2026-12-02 — preserves the prior compared phone entry, narrow search hint, responsive cold snapshot/query handoff and visible reveals; [comparison and retained release](XP-first-experience.md#xp-landing-mobile-release-tier-2-retained-base-acceptance). `MOBILE_LANDING_V2` remains off. `XP-landing-mobile-release` immediately follows preparation in Base and retains physical-phone, completed-sign-in comparison, protected CI and canonical acceptance; viewport emulation is not a device pass.
- XP-landing-mobile-release: re-synced — Claude Code · 4f98 — 2026-12-03 — under D-435 (4) the landing switch flips in `MOBILE-v2-release` after agent journeys at 390/320; the comparison runs after launch and the physical-phone check is the founder's after release (D-434). See the ruling in `XP-first-experience.md`.
- MOBILE-app-flow: Claude Code · 33aa, 2026-11-27 — packet written from the owner-approved mocks; rows registered (D-414); nothing built.
- MOBILE-signin-onescreen: GPT-6.1 Sol · 7b73 — 2026-11-29 — repaired malformed-link recovery so explicit query intent survives invalid fragments while valid links retain their encoded plane; current main integrated; focused sign-in suite 53/53 passed and `pnpm check` passed; `MOBILE_SIGNIN_V2` remains false; activation comparison and real-phone acceptance stay separate.
- PRIVACY-own-employer-guard: Claude Code · 77ec — 2026-11-28 — took over from GPT-6.1 Sol · d719 (quiet over 2 h; no code had reached origin across five sessions). Built: `shared/ownEmployer.ts` (contract, words, D-415 (2) domain rule), `server/ownEmployerGuard.ts` (canonical-person reads, directory domains, replay pass-through), the guard call in `createCompanyReferralRequest` before any wallet read, lock or write, the 409 `own_employer` branch in `server/privateReferralRoutes.ts`, and the composer refusal with "Find another company". Proof: `server/ownEmployerGuard.test.ts` (aliases, unverified, other company, cross-user, directory and subdomain, replay, store SQL, route body, call order), the composer case in `client/src/pages/exploreDrawer.test.tsx` (red without the change), and `e2e/own-employer.e2e.ts` on real MySQL (409, no request, no ledger row).
- MOBILE-both-prompt: Claude Code · 77ec — 2026-11-28 — built behind `BOTH_ROLES_PROMPT` (off). `shared/bothRolesPrompt.ts` (switch, copy and strict contracts), `server/bothRolesPrompt.ts` + `server/bothRolesPromptStore.ts` (`GET /api/account/both-roles-prompt?requestId=` and idempotent `POST /api/account/both-roles-prompt/dismiss`, 404 while off; canonical-person reads and serialized operational receipt), `client/src/components/requests/BothRolesSheet.tsx` + `bothRolesPromptApi.ts` (goal bottom sheet over a scrim; durable dismissal/retry; email, code and verified steps through the existing in-portal work-email receipt, D-057; personal inboxes refused by the shared consumer-domain rule), mounted by `useAskComposer` in its sent state. The receipt is removed by the existing profile-erasure transaction for the canonical person's account IDs; no migration or business-state mutation. The privacy copy now says existing requests stay unchanged and new requests to a verified own employer are blocked. Remaining: the Find nudge belongs to `D-057-referrer-continuity.find`; a Google-signed-in seeker still needs the existing D-245 step-up before referrer actions. Proof: focused client/server/shared/erasure suites, isolated MySQL proof, `pnpm check`, `pnpm build`, token audit and detector pass. Existing 390x664/1280x800 captures remain local stubbed layout evidence only; switch, live first-request journey, new release captures and 24 h Sentry remain unverified.
