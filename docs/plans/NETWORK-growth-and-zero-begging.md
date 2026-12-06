# Packet NETWORK-growth-and-zero-begging: six user-back moats that replace LinkedIn begging and pull whole networks onto SkipWait (D-476)

> Read `docs/BRIEF.md`, `docs/MAGIC_GAUGE.md`, `docs/PSYCHOLOGY.md` and `docs/DECISIONS.md` (D-055, D-087, D-177, D-323, D-450, D-454, D-457, D-475, D-476) first. Every slice below builds dark behind its own `false` switch, keeps frozen prices (`shared/planFamily.ts`) and `D-055` (referrers never paid, never charged) untouched, and never auto-messages any contact without the user's own tap (`D-087`).

## 1. Owner vision & user-back diagnosis

Owner, Dec 5 2026:
> "our platform should have everything what a global job referral platform should have. think from user back approach think what all users will love to have and make job referral a easy walk rather than begging on linkedin . also our platform should be designed in such. away it encourages people to bring their entire network contacts colleagues friends."

### Why LinkedIn referrals feel like "begging" — and how SkipWait flips every emotion

| What happens on LinkedIn today | How it makes people feel | SkipWait's user-back flip |
|---|---|---|
| Sending 30 cold connection notes & awkward "Sir/Ma'am please refer me" DMs into a black hole | **Seekers** feel humiliated, ghosted and desperate; **Employees** feel ambushed by unprepared strangers | **Dignified 60-Second Referral-Ready Builder (`PITCH-builder`):** turns 3 calm factual inputs into a crisp, zero-cringe brief + readiness checklist so every candidate sounds like a peer, never a beggar |
| Employees get flooded with disorganized DMs asking for resumes, job IDs and "why you?" | **Employees** ignore DMs or burn out | **DM Auto-Reply & Bio / Email Signature Kit (`DM-KIT-*`):** 1-tap copyable LinkedIn bio badge, polite DM auto-reply template, Slack status and QR card so every incoming LinkedIn DM converts into a structured SkipWait user (Hotmail/Calendly loop) |
| Corporate teams run internal referral drives ("Hiring 5 backend engineers this month!") in email/Slack threads nobody outside can organize | **Employees** paste messy Google Forms on LinkedIn | **Shareable Team Referral Drives (`DRIVE-*`, completing `D-177`):** a verified employee publishes a multi-role hiring drive link (`/drive/<slug>`) that colleagues co-host and share across LinkedIn/WhatsApp/X |
| Friends, college alumni, bootcamp cohorts and laid-off teammates job-hunt alone in scattered WhatsApp groups | **Groups** repeat the same searches with no visibility into who already works where | **Trusted Referral Circles (`CIRCLE-*`):** opt-in private invite-link circles (ex-company alumni, college batch, tech guild, layoff support pod) showing **aggregate-only** verified insider company coverage + waiting needs inside the circle, pulling entire 20–500-person cohorts onto SkipWait in one link |
| A candidate gets referred & hired, then disappears until their next job search 3 years later | Platform loses its warmest future supply | **Hired -> Verified Insider Pay-It-Forward Loop (`PAYFORWARD-*`):** turns a hired seeker's new work email into an active referrer seat + optional anonymized milestone card ("Someone helped me into <Company> — now I review requests here") |
| Candidates get referred into the ATS and then fail the first round because they don't know what the team actually cares about | Referral feels unfinished | **Post-Refer 3-Bullet Insider Prep Note (`PREP-note`):** optional 60-second structured team context from the accepting referrer ("What our loop tests · What to highlight · Team culture") — zero confidential leaks, pure human generosity |

---

## 2. Six features & 18 file-owned queue rows (all switches start `false`)

### Feature 1: Dignified Zero-Begging Referral-Ready Builder (`PITCH-*`)
- **Human (`docs/PSYCHOLOGY.md`):** a seeker anxious about sounding desperate · wants a peer-level, credible 3-line brief without begging · IKEA effect (Norton et al. 2012) + goal gradient (Kivetz et al. 2006, *"3 of 3 strong reasons ready"*) · yes, zero cringe, 100% their own facts.
- **What it builds (`PITCH_BUILDER_ENABLED = false` in `shared/pitchBuilder.ts`):**
  - Interactive 3-slot structured composer helper inside `/ask` and `AskDrawer`: (1) *Relevant shipped work*, (2) *Measurable scope/scale*, (3) *Why this exact team/role* — plus live anti-begging tone lint (flags phrases like *"please sir"*, *"desperately looking"*, *"any role available"* and suggests calm peer phrasing without auto-overwriting) and a deterministic `Referral-Ready: 3/3` readiness meter.
- **Rows:**
  1. `PITCH-contracts` (Tier 2, `todo`, dependsOn: `[]`) — `shared/pitchBuilder.ts`, `shared/pitchBuilder.test.ts`.
  2. `PITCH-ui` (Tier 2, `todo`, dependsOn: `["PITCH-contracts"]`) — `client/src/components/ask/PitchBuilder.tsx`, `client/src/components/ask/pitchBuilder.test.tsx`, `client/src/pages/explore/useAskComposer.tsx`, `docs/plans/GOAL_UI_COVERAGE.md`.
  3. `PITCH-release` (Tier 2, `todo`, dependsOn: `["PITCH-contracts", "PITCH-ui"]`) — flips `PITCH_BUILDER_ENABLED = true`, 1280/390/320 captures, 24 h Sentry.

### Feature 2: Referrer DM Auto-Reply, Bio Badge, Email Signature & QR Kit (`DM-KIT-*`)
- **Human (`docs/PSYCHOLOGY.md`):** a verified referrer tired of unstructured LinkedIn/WhatsApp DMs · wants one polite reply that saves 10 minutes per DM while helping candidates · effort reduction (Fogg B = MAP) + social currency (Berger 2013) · yes, turns inbox chaos into calm structure (Calendly/Hotmail viral loop L4).
- **What it builds (`REFERRER_DM_KIT_ENABLED = false` in `shared/referrerDmKit.ts`):**
  - Mounted on `/referrer-home` alongside `GoalReferralLinkPanel`: generates tailored 1-tap copy snippets bound to the referrer's real `/refer/<company>/<alias>` link:
    1. **Polite LinkedIn DM Auto-Reply:** *"Happy to take a look! I review referrals in one structured place so nothing gets lost in DMs — drop the job link and 2 lines on your fit here (free, private until accepted): https://skipwait.me/refer/..."*
    2. **LinkedIn Featured / Bio one-liner** + **Work/Personal Email Signature line** + **Slack/Discord community status** + **Client-rendered SVG QR code** (zero external QR API call) for conferences/meetups.
- **Rows:**
  1. `DM-KIT-contracts-ui` (Tier 2, `todo`, dependsOn: `[]`) — `shared/referrerDmKit.ts`, `shared/referrerDmKit.test.ts`, `client/src/components/referrer-home/ReferrerDmKit.tsx`, `client/src/components/referrer-home/referrerDmKit.test.tsx`, `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`, `docs/plans/GOAL_UI_COVERAGE.md`.
  2. `DM-KIT-release` (Tier 2, `todo`, dependsOn: `["DM-KIT-contracts-ui"]`) — flips `REFERRER_DM_KIT_ENABLED = true`, 1280/390/320 captures, 24 h Sentry.

### Feature 3: Trusted Referral Circles — Alumni, Cohort, Layoff & Friends Pods (`CIRCLE-*`)
- **Human (`docs/PSYCHOLOGY.md`):** an alumni lead, bootcamp/university group, laid-off team or friend group · wants everyone in the group to pool their company access so members help each other privately · relatedness & descriptive social norms (Ryan & Deci 2000; Goldstein et al. 2008) · yes, brings 20–500 contacts onto SkipWait with one invite link while keeping individual identities & resumes strictly private.
- **Privacy & fairness guardrails:**
  - Switch `REFERRAL_CIRCLES_ENABLED = false` (`shared/referralCircles.ts`).
  - Any signed-in member can create a Circle (name, kind: `friends` | `alumni` | `cohort` | `community` | `layoff_pod`, revocable invite code `/circles/join/<code>`, max 500 members, rate-limited).
  - Inside a Circle, members see **only aggregate company coverage & demand** across Circle members: *"Verified insiders in this circle work at: Wipro, Merkle, Stripe · Open referral requests from circle members: 6"* — **never** exposing who works where, never exposing who is job-hunting to their own employer (`D-414` own-employer exclusion enforced across canonical people!), and never selling circle access or bypassing `D-055`.
  - When a seeker sends a normal referral request and ticks *"Tag my circle <Circle Name>"* (optional), a verified referrer at that company who is **also** in that Circle sees a calm trust badge `Shared circle: <Circle Name>` on the request (increasing response speed & acceptance via authentic shared-community trust, Rajkumar et al. *Science* 2022), while keeping name/resume locked until acceptance (`D-019(e)`).
- **Rows:**
  1. `CIRCLE-contracts` (Tier 1, `todo`, dependsOn: `[]`) — `shared/referralCircles.ts`, `shared/referralCircles.test.ts`.
  2. `CIRCLE-migration` (Tier 1, `todo`, dependsOn: `["CIRCLE-contracts"]`) — `drizzle/deploy/*_referral_circles.sql`, `e2e/referral-circles-migration.e2e.ts`.
  3. `CIRCLE-backend` (Tier 1, `todo`, dependsOn: `["CIRCLE-contracts", "CIRCLE-migration"]`) — `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/referralCirclesStore.ts`, `server/referralCirclesRoutes.ts`, `server/referralCircles.test.ts`, `server/privacyErasureSteps.ts`, `server/privacyErasureSteps.test.ts`, `server/_core/index.ts`, `AGENTS.md`.
  4. `CIRCLE-ui` (Tier 1, `todo`, dependsOn: `["CIRCLE-contracts"]`) — `client/src/pages/goal/circles/GoalCircles.tsx`, `client/src/pages/goal/circles/circlesGoal.test.tsx`, `client/src/App.tsx`, `functions/_middleware.ts`, `scripts/seoRouteCoverage.test.ts`, `docs/plans/GOAL_UI_COVERAGE.md`, `docs/plans/GOAL_UI_MIGRATION.md`.
  5. `CIRCLE-release` (Tier 1, `todo`, dependsOn: `["CIRCLE-backend", "CIRCLE-ui"]`) — flips `REFERRAL_CIRCLES_ENABLED = true`, composed MySQL own-employer/k-privacy proof, 1280/390/320 captures, 24 h Sentry.

### Feature 4: Shareable Team Hiring & Referral Drives (`DRIVE-*`, completing `D-177`)
- **Human (`docs/PSYCHOLOGY.md`):** a verified employee or hiring lead whose org is hiring 3–10 roles this quarter · wants one clean shareable drive page (`/drive/<slug>`) to post on LinkedIn/X/Slack instead of answering 50 DMs, and wants teammates at the same company to co-review · autonomy & shared load (Ryan & Deci 2000) · yes, turns one employee post into dozens of high-intent structured seekers + co-hosting colleagues.
- **What it builds (`REFERRAL_DRIVES_ENABLED = false` in `shared/referralDrives.ts`):**
  - Verified employee creates a 30-day Drive (`title`, `teamSummary`, 1–10 `career_portal_confirmed` or `employee_shared` roles per `D-177` §2, publish-time attestation, zero money/bonus fields per `D-177` §3.3).
  - Public indexable/shareable `/drive/:driveSlug` page (with edge Open Graph unfurling!) showing the verified company badge, the list of roles with 1-tap `Request referral`, and a `Co-host this drive (colleagues at <Company>)` button (`referrerSignInHref()`) so teammates verify their work email and share the incoming requests!
- **Rows:**
  1. `DRIVE-contracts-migration` (Tier 1, `todo`, dependsOn: `[]`) — `shared/referralDrives.ts`, `shared/referralDrives.test.ts`, `drizzle/deploy/*_referral_drives.sql`, `e2e/referral-drives-migration.e2e.ts`.
  2. `DRIVE-backend` (Tier 1, `todo`, dependsOn: `["DRIVE-contracts-migration"]`) — `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/referralDrivesStore.ts`, `server/referralDrivesRoutes.ts`, `server/referralDrives.test.ts`, `server/privacyErasureSteps.ts`, `server/_core/index.ts`, `AGENTS.md`.
  3. `DRIVE-ui` (Tier 2, `todo`, dependsOn: `["DRIVE-contracts-migration"]`) — `client/src/pages/goal/drives/GoalReferralDrive.tsx`, `client/src/pages/goal/drives/GoalCreateDrive.tsx`, `client/src/pages/goal/drives/referralDrives.test.tsx`, `client/src/App.tsx`, `functions/_middleware.ts`, `scripts/seoRouteCoverage.test.ts`, `docs/plans/GOAL_UI_COVERAGE.md`, `docs/plans/GOAL_UI_MIGRATION.md`.
  4. `DRIVE-release` (Tier 2, `todo`, dependsOn: `["DRIVE-backend", "DRIVE-ui"]`) — flips `REFERRAL_DRIVES_ENABLED = true`, 1280/390/320 captures, 24 h Sentry.

### Feature 5: Hired Seeker -> Verified Insider Pay-It-Forward Loop (`PAYFORWARD-*`)
- **Human (`docs/PSYCHOLOGY.md`):** a seeker who just landed an offer or started their new job (`GoalLanded` / `OUTCOME-tracking`) · feels gratitude and pride · reciprocity (Cialdini) + peak-end rule (Kahneman et al. 1993) · yes, converts yesterday's seekers into tomorrow's verified referrers (Loop L3 -> L4).
- **What it builds (`PAY_FORWARD_INSIDER_ENABLED = false` in `shared/payForwardInsider.ts`):**
  - When a seeker records `payForward: "yes"` on `/landed` (or marks an offer outcome), offers a 1-screen **Become a Verified Insider at Your New Company** onboarding card (verify new work email via in-portal `D-057` OTP, or schedule a gentle 30-day start-date reminder email — max 1 email per `D-060`) plus an optional user-copied milestone card (*"An insider opened the door for me at <Company>. Now I'm paying it forward on SkipWait."*).
  - Backend eligibility reads only the signed-in seeker's own closed referral and durable `landedJourney.payForwardChoice = "yes"`; it returns a strict boolean and performs no write. This child ships the immediate-verification path, not delayed email scheduling. `PAYFORWARD-ui-release` also waits for `D-057-referrer-continuity.employment-release` so employer changes use the versioned D-057 flow, never direct profile upsert.
- **Rows:**
  1. `PAYFORWARD-contracts-backend` (Tier 1, `todo`, dependsOn: `[]`) — `shared/payForwardInsider.ts`, `shared/payForwardInsider.test.ts`, `server/payForwardInsider.ts`, `server/payForwardInsider.test.ts`, `server/_core/index.ts`, `AGENTS.md`.
  2. `PAYFORWARD-ui-release` (Tier 2, `todo`, dependsOn: `["PAYFORWARD-contracts-backend", "D-048-K-kit-request-states"]`) — `client/src/pages/goal/seeker-small/PayForwardInsiderCard.tsx`, `client/src/pages/goal/seeker-small/payForwardInsiderCard.test.tsx`, `client/src/pages/goal/seeker-small/GoalLanded.tsx`, `docs/plans/GOAL_UI_COVERAGE.md`, flips `PAY_FORWARD_INSIDER_ENABLED = true` after 1280/390/320 proof.

### Feature 6: Post-Refer 3-Bullet Insider Interview Prep Note (`PREP-*`)
- **Human (`docs/PSYCHOLOGY.md`):** a referrer who just clicked `Mark as referred` and wants the candidate they vouched for to actually pass the interview, and a seeker nervously preparing · competence & relatedness (Ryan & Deci 2000) + peak-end rule · yes, makes a SkipWait referral 10x warmer and more effective than a cold portal submission.
- **What it builds (`INSIDER_PREP_NOTE_ENABLED = false` in `shared/insiderPrepNote.ts`):**
  - Optional 3-prompt micro-card shown to the referrer right after `Mark as referred`: (1) *What our first screen focuses on*, (2) *One thing to highlight from your background*, (3) *Public prep resource / team blog link* — with explicit guardrail reminder (*"Share general interview structure only, never confidential questions or internal docs"*), delivered into the accepted seeker's conversation thread.
- **Rows:**
  1. `PREP-contracts-backend` (Tier 2, `todo`, dependsOn: `[]`) — `shared/insiderPrepNote.ts`, `shared/insiderPrepNote.test.ts`, `server/insiderPrepNote.ts`, `server/insiderPrepNote.test.ts`, `server/_core/index.ts`, `AGENTS.md`.
  2. `PREP-ui-release` (Tier 2, `todo`, dependsOn: `["PREP-contracts-backend"]`) — `client/src/components/referrer/InsiderPrepNoteCard.tsx`, `client/src/components/referrer/insiderPrepNoteCard.test.tsx`, `client/src/pages/conversation/ReferrerConversation.tsx`, `client/src/pages/conversation/SeekerConversation.tsx`, `docs/plans/GOAL_UI_COVERAGE.md`, flips `INSIDER_PREP_NOTE_ENABLED = true` after 1280/390/320 proof.

## D-477 UI Addendum (`PITCH-ui`, `CIRCLE-ui`, `DRIVE-ui`, `DM-KIT-contracts-ui`)

- **`PITCH-ui`:** adopt `webapp/src/components/skipwait/PitchBuilder.tsx` layout (`"Peer-level readiness: n/3 strong signals"`, `"Zero-begging check"` badge, toggleable 3-slot builder for shipped work / measurable scope / team fit, and non-destructive anti-begging lint hints) rendered exclusively with `--g-*` Goal tokens.
- **`CIRCLE-ui` & `DRIVE-ui`:** adopt `webapp/src/components/skipwait/CirclesAndDrivesSection.tsx` card structure (Create Circle + kind selector + Join-by-code side-by-side form, aggregate-only circle company-coverage cards with `"Share group link"`, Co-hosted Referral Drive card with per-role `Ask ->` actions) backed by real server `/api/circles` & `/api/drives` data (`D-019(e)` privacy, zero hardcoded sample pods/drives per `D-086`/`D-087`).
- **`DM-KIT-contracts-ui`:** adopt `webapp/src/components/skipwait/ReferrerDmKit.tsx` 3-snippet layout (`Polite DM Auto-Reply`, `Bio / Featured One-Liner`, `Email Signature & Slack Status`) + pure client-side SVG matrix bound to the referrer's real alias link, using `--g-*` Goal tokens.

## Status

- Packet written and 18 file-owned build/release rows registered across `PITCH-*`, `DM-KIT-*`, `CIRCLE-*`, `DRIVE-*`, `PAYFORWARD-*` and `PREP-*` (D-476) — Claude Code — 2026-12-05. Every switch starts `false`.
- `CIRCLE-contracts`: in progress — GPT-6.1 Sol · 6473 — 2026-12-05 — branch `agent/queue/circle-contracts` (`95a3b7da0`, initial Zod contracts).
- `CIRCLE-contracts`: done — Gemini · d477 — 2026-12-06 — branch `agent/queue/circle-contracts` (preserved `95a3b7da0`, merged `origin/main`; hardened `shared/referralCircles.ts` with `REFERRAL_CIRCLES_ENABLED = false`, `canAdmitReferralCircleMember` 500-member cap guard, invite URL/plain-label guards, canonical D-414/block/suspension/k=3 `aggregateReferralCircleCompanies`, and `canExposeSharedCircleBadge`; 12/12 tests + `pnpm check` green; runtime/migration/UI/activation remain `CIRCLE-migration`, `CIRCLE-backend`, `CIRCLE-ui`, `CIRCLE-release`).
- `PAYFORWARD-contracts-backend`: in progress (takeover) — GPT-6.1 Sol · 6ba1 — 2026-12-06 — branch `agent/queue/payforward-contracts-backend`; preserves `3ae7a4a43` planning; source implementation, delayed reminder scheduling and activation remain unverified; delayed scheduling remains unfinished.
- `PITCH-ui`, `CIRCLE-ui`, `DRIVE-ui`: synced to `D-477` UI layout conventions (zero hardcoded sample data, `--g-*` Goal tokens only) — Antigravity — 2026-12-05.
