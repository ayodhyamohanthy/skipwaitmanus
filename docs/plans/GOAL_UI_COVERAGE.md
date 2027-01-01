# GOAL_UI_COVERAGE: every page and every component has exactly one goal-redesign row (D-167)

> Read `docs/BRIEF.md`, then `design/goal-ui/DOCTRINE.md`, then this file. It is the catalogue the D-048 rows are checked against, the packet for the rows it defines in §6, and the place a new route or component gets its owner. It never replaces a row's own packet.

| Field | Value |
|---|---|
| Decisions | D-150 (a real goal redesign, UI and UX, landing to admin; never a recolour), D-149 (in place only with a parity check and a Tier 1 review), D-120, D-071 (approved comps), D-134 (rows, lanes, owns), D-151, D-166, D-167 |
| Verified against | `main` `dd849c48` (Oct 23 2026): `client/src/App.tsx` routes, every `.tsx` under `client/src/components/` (goal and `ui` primitives excluded), and their importers under `client/src/pages/` |
| Rows defined here | `D-048-F-goal-check`, `D-048-F-shell-parts`, `D-048-F-coverage`, `D-048-p3-skippy`, `D-048-p3-agents` |

## 0. Where we are (measured Oct 23)
- **12 of 98 page files** import the goal components; **35 still import the kit** (`components/kit/*`), and the rest use their own legacy markup.
- `kit/button.tsx` is imported by 39 pages and `kit/preview-kit.tsx` by 19.
- Of the 94 routes, the pages redesigned to the doctrine are the signed-out landing (`/`, V9) and My asks (`/requests`, #533). Six more went live in place as recolours that D-150 says do not count yet (`/explore`, `/explore/:slug`, `/ask`, `/queue`, the seeker `/conversation`), and their redesign rows are queued.
- Seven routes had **no row anywhere** until this file: `/skippy`, `/agents`, `/reviewer-sign-in`, `/company/claim`, `/company/dashboard/:slug`, `/admin/money-check` and `/admin/skippie`. §2 gives each an owner. The three guide pages were already covered by `D-048-p3-policy`.

## 1. Definition of moved (D-150, made executable)
A page or component counts as moved only when **all** of these hold, on its own pull request.
1. **Goal line first.** The page opens with one `h1` in the user's words: what they are here to get done ("Get referred.", "Get referred at {Company}.", "Get your asks answered."). The goal line comes from its row in `docs/plans/GOAL_UI_MIGRATION.md`'s contract table, or the row proposes one there in the same PR and its captures go to the owner (D-150).
2. **One next step.** One "Your next step" block (`GoalNextStep`, §6.1) holds **exactly one** black commit (`GoalButton variant="primary"`, which renders `data-g-primary`). Everything else is ghost or a plain link.
3. **Status is a dot and text** (`GoalStatus`), and **the cost shows before every ask** (the shared cost line in `shared/moneyCopy.ts`).
4. **No kit, no recolour.** The page module and every component it renders import nothing from `components/kit/*`, `components/ui/*` or `styles/kit.css`. Goal tokens only (`node scripts/design-token-audit.mjs`).
5. **The flow is rebuilt, not repainted.** The PR states the user's steps to the goal before and after, in clicks or screens. It also lists every function of the old page as kept or consciously dropped with a reason (the D-149 parity list), and every behaviour test it ported. A PR whose step count, layout order and copy are unchanged, with only colours swapped, fails review (D-150).
6. **Proof.** Captures at 1280 and 390 from fictional fixtures, matching the approved comp where one exists (`design/goal-ui/pick/`), plus every state: loading, empty, error, offline (team rule 8).
7. **The test says so.** The page exports `GOAL_PAGE = { goalLine: "..." }`. Its test calls `assertGoalPage(container, GOAL_PAGE)` (§6.1), and `goalPagesBoundary.test.ts` (§6.1) checks its imports.
8. **Review.** Tier 1 surfaces (money, sign-in, identity, privacy, decisions, asks) get an independent review before landing (D-074, D-149, D-151), and reviewers check items 1-7 by name.

## 2. Every route and its owning row
Rows marked "to be added by its lane packet" exist in `docs/plans/D-048-phase-3-split.md` and enter `docs/plans/assignments.json` when their lane packet lands (D-134). Redirects and the DEV-only showcase have no UI to move.

| Route | Page | Owning row(s) | Row state |
|---|---|---|---|
| `/` | `pages/Home` | `D-048-p3-home`, `D-048-p3-home-signed-in` | D-048-p3-home: done; D-048-p3-home-signed-in: to be added by its lane packet |
| `/fast/:linkCode` | `pages/FastTrackLink` | `D-048-p3-links` | D-048-p3-links: to be added by its lane packet |
| `/refer/:companySlug/:vanityAlias` | `pages/VanityFastTrackLink` | `D-048-p3-links` | D-048-p3-links: to be added by its lane packet |
| `/r/:token` | `pages/AskInviteLink` | `D-090-BYOR` | D-090-BYOR: fix round in progress on #632 |
| `/request-share/:token` | `pages/RequestShare` | `SHARE-ui` | SHARE-ui: built, `REQUEST_SHARING_ENABLED` off |
| `/appeal/:token` | `pages/Appeal` | `AUDIT-appeal-path` | AUDIT-appeal-path: built, evidence pending |
| `/share-card/:token` | `pages/ShareCard` | `D-048-p3-links` | D-048-p3-links: to be added by its lane packet |
| `/email-review/:linkToken` | `pages/EmailReviewAction` | `D-048-p3-email-review` | D-048-p3-email-review: todo |
| `/start` | `pages/Onboarding` | `D-048-p3-start` | D-048-p3-start: todo |
| `/request` | — | none: redirect to /ask | — |
| `/requests` | `pages/MyRequests` | `D-048-p3-live-review-requests` | D-048-p3-live-review-requests: done |
| `/radar` | `pages/goal/radar/GoalRadar` | `RADAR-seeker-home` | RADAR-seeker-home: goal-native from the start (D-552; `assertGoalPage` in `radar.test.tsx`); loading, signed-out, empty, error, offline and ready states |
| `/verify` | `pages/Verify` | `D-048-p3-verify` | D-048-p3-verify: to be added by its lane packet |
| `/ask` | `pages/Ask` | `D-174-seeker-journey-build`, `D-048-p3-live-review-find` | D-174-seeker-journey-build builds the journey (D-189 packet), then D-048-p3-live-review-find does the doctrine acceptance (D-193 (5)) |
| `/explore` | `pages/Explore` | `D-174-seeker-journey-build`, `D-048-p3-live-review-find` | D-174-seeker-journey-build builds the journey (D-189 packet), then D-048-p3-live-review-find does the doctrine acceptance (D-193 (5)) |
| `/explore/:slug` | `pages/ExploreCompany` | `D-174-seeker-journey-build`, `D-048-p3-live-review-find` | D-174-seeker-journey-build builds the journey (D-189 packet), then D-048-p3-live-review-find does the doctrine acceptance (D-193 (5)) |
| `/companies/:domain` | `pages/ExploreDiscoveredCompany` | `SEO-company-web` | Gated worldwide company SEO door (COMPANY_SEO_ENABLED=false) reusing the goal shell and existing request prefill |
| `/alerts` | `pages/Alerts` | `D-048-p3-alerts` | D-048-p3-alerts: to be added by its lane packet |
| `/notifications` | — | none: redirect to /alerts | — |
| `/onboarding` | `pages/ProfileSetup` | `D-048-p3-onboarding` | D-048-p3-onboarding: todo |
| `/profile` | `pages/Profile` | `D-048-p3-profile` | D-048-p3-profile: to be added by its lane packet |
| `/work` | `pages/Work` | `D-048-p3-profile` | D-048-p3-profile: to be added by its lane packet |
| `/p/:handle` | `pages/PublicProfile` | `D-048-p3-public-profile` | D-048-p3-public-profile: to be added by its lane packet |
| `/referrer-home` | `pages/ReferrerHome` | `D-048-p3-referrer-home` | D-048-p3-referrer-home: todo |
| `/referrer/find-candidates` | `pages/goal/referrer/FindCandidates` | `RSEARCH-referrer-ui` | RSEARCH-referrer-ui: goal-native candidate search, verified at 1280/390/320; `RSEARCH-release` turns it on and mounts the referrer-home/verify entry |
| `/invite` | `pages/Invite` | `D-048-p3-invite` | D-048-p3-invite: todo |
| `/referrer-setup` | `pages/ReferrerSetup` | `D-048-p3-referrer-home` | D-048-p3-referrer-home: todo |
| `/safety` | `pages/Safety` | `D-048-p3-support` | D-048-p3-support: to be added by its lane packet |
| `/help` | `pages/Help` | `D-048-p3-support` | D-048-p3-support: to be added by its lane packet |
| `/landed` | `pages/Landed` | `D-048-p3-seeker-small` | D-048-p3-seeker-small: todo |
| `/sign-in` | `pages/SignIn` | `D-048-p3-signin` | D-048-p3-signin: to be added by its lane packet |
| `/reviewer-sign-in` | `pages/ReviewerSignIn` | `D-048-p3-signin` (D-167) | D-048-p3-signin: to be added by its lane packet |
| `/report` | `pages/Report` | `D-048-p3-support` | D-048-p3-support: to be added by its lane packet |
| `/suggest-company` | `pages/SuggestCompany` | `D-048-p3-seeker-small` | D-048-p3-seeker-small: todo |
| `/company/claim` | `pages/CompanyClaim` | `D-048-p3-for-companies` (D-167) | D-048-p3-for-companies: to be added by its lane packet |
| `/company/dashboard/:slug` | `pages/CompanyClaim` | `D-048-p3-for-companies` (D-167) | D-048-p3-for-companies: to be added by its lane packet |
| `/for-companies` | `pages/ForCompanies` | `D-048-p3-for-companies` | D-048-p3-for-companies: to be added by its lane packet |
| `/admin-review` | `pages/AdminReview` | `D-048-p3-admin` | D-048-p3-admin: to be added by its lane packet |
| `/app-states` | `pages/AppStates` | `D-048-p3-system` | D-048-p3-system: to be added by its lane packet |
| `/emails` | `pages/Emails` | `D-048-p3-system` | D-048-p3-system: to be added by its lane packet |
| `/developers` | `pages/Developers` | `D-048-p3-dev` | D-048-p3-dev: to be added by its lane packet |
| `/assistants` | `pages/Assistants` | `D-048-p3-assistants` | D-048-p3-assistants: todo |
| `/skippy` | `pages/Skippy` | `D-048-p3-skippy` (D-167) | D-048-p3-skippy: to be added by its lane packet |
| `/agents` | `pages/goal/agents/GoalAgents` | `D-048-p3-agents` (D-167), `AGENT-PAY-ui` (D-475) | D-048-p3-agents: done — goal body moved to `client/src/pages/goal/agents/GoalAgents.tsx` by AGENT-PAY-ui (re-exported by `pages/SeekerAgents.tsx` and `goal/assistants/GoalSeekerAgents.tsx`); not moved (no captures, §1.7 not claimed). `AGENT-PAY-ui` adds `AgentSpendGrantControls` per agent behind `AGENT_PAYMENT_GRANTS_ENABLED = false` |
| `/approve` | `pages/Approve` | `D-048-p3-assistants` | D-048-p3-assistants: todo |
| `/connect-assistant` | `pages/ConnectAssistant` | `D-048-p3-assistants` | D-048-p3-assistants: todo |
| `/developer-console` | `pages/DeveloperConsole` | `D-048-p3-dev` | D-048-p3-dev: to be added by its lane packet |
| `/forgot-password` | `pages/ForgotPassword` | `D-048-p3-signin` | D-048-p3-signin: to be added by its lane packet |
| `/reset-password` | `pages/ResetPassword` | `D-048-p3-signin` | D-048-p3-signin: to be added by its lane packet |
| `/wallet` | — | none: redirect to /plans | — |
| `/thread` | `ThreadListAlias` | `D-048-p3-inbox` | D-048-p3-inbox: todo |
| `/thread/:requestId` | `ThreadDetailAlias` | `D-048-p3-conversation`, `D-048-p3-live-review-conversation` | D-048-p3-conversation: todo; D-048-p3-live-review-conversation: done (seeker side) — landed `99f8a1f2` (#786); not moved (§1.6 states and §1.7 not claimed) |
| `/conversation/:requestId` | `pages/ReferralConversation` | `D-048-p3-conversation`, `D-048-p3-live-review-conversation` | D-048-p3-conversation: todo; D-048-p3-live-review-conversation: done (seeker side) — landed `99f8a1f2` (#786); not moved (§1.6 states and §1.7 not claimed) |
| `/messages` | `pages/Messages` | `D-048-p3-messages` | D-048-p3-messages: to be added by its lane packet |
| `/share` | `pages/ShareHub` | `D-048-p3-seeker-small` | D-048-p3-seeker-small: todo |
| `/share-target` | `pages/ShareTarget` | `MOBILE-device-native` | MOBILE-device-native: goal-native from the start (behind `MOBILE_DEVICE_NATIVE`, off) |
| `/warm-paths` | `pages/goal/warm-paths/GoalWarmPaths` | `WARM-ui` | WARM-ui: goal-native from the start (released by `WARM-path-finder`; `WARM_PATH_FINDER_ENABLED = true`, `false` is the rollback; `assertGoalPage` in `warmPaths.test.tsx`) | WARM-sources (D-553, D-566): two more optional on-device CSV sources (college and past-employer lists) behind `WARM_SOURCES_ENABLED = false`, merged by company with honest source labels; `warmSources.test.tsx`.
| `/circles` | `pages/goal/circles/GoalCircles` | `CIRCLE-ui` | CIRCLE-ui: goal-native from the start, behind `REFERRAL_CIRCLES_ENABLED = false` (rollback: keep false); `assertGoalPage` in `circlesGoal.test.tsx` |
| `/circles/join/:code` | `pages/goal/circles/GoalCircles` | `CIRCLE-ui` | CIRCLE-ui: invite join view of the same component, behind `REFERRAL_CIRCLES_ENABLED = false` |
| `/groups/claim` | `pages/goal/groups/candidate/GoalGroupClaim` | `GROUP-candidate-ui` | GROUP-candidate-ui: goal-native from the start, dark behind `GROUP_PLAN_ENABLED = false` (D-413 §6.10, D-475); token-free sign-in return, claim confirmation, plain refusals |
| `/groups/claim/:token` | `pages/goal/groups/candidate/GoalGroupClaim` | `GROUP-candidate-ui` | GROUP-candidate-ui: same component with the invitation token kept in memory/sessionStorage and scrubbed from telemetry |
| `/groups/permissions` | `pages/goal/groups/candidate/GoalGroupPermissions` | `GROUP-candidate-ui` | GROUP-candidate-ui: goal-native from the start, dark behind `GROUP_PLAN_ENABLED = false`; delegation consent/revoke and proposal approve/decline with the candidate's own document, note and current cost |
| `/groups` | `pages/goal/groups/buyer/GoalGroups` | `GROUP-buyer-ui` | GROUP-buyer-ui: goal-native buyer flow behind `VITE_GROUP_PLAN = false` (rollback: keep false); `assertGoalPage` in `GoalGroups.test.tsx` |
| `/drive/:driveSlug` | `pages/goal/drives/GoalReferralDrive` | `DRIVE-ui` | DRIVE-ui: goal-native from the start, dark behind `REFERRAL_DRIVES_ENABLED = false` (D-177, D-476; `assertGoalPage` in `referralDrives.test.tsx`) |
| `/drives/new` | `pages/goal/drives/GoalCreateDrive` | `DRIVE-ui` | DRIVE-ui: goal-native referrer drive composer, dark behind `REFERRAL_DRIVES_ENABLED = false` (D-177, D-476; `assertGoalPage` in `referralDrives.test.tsx`) |
| `/referral-proof` | `pages/goal/referral-proof/GoalReferralProof` | `REFERRAL-proof-link` | REFERRAL-proof-link: goal-native from the start (D-556, D-558, D-569; `assertGoalPage` in `referralProof.test.tsx`); two-sided consent, copy active link, revoke, loading/empty/error/offline states |
| `/proof/:token` | `pages/goal/referral-proof/GoalReferralProofPublic` | `REFERRAL-proof-link` | REFERRAL-proof-link: minimal public proof page (company, role, verified marker, date), noindex/no-store, goal tokens only |
| `/inbox` | `pages/UnifiedInbox` | `D-048-p3-inbox` | D-048-p3-inbox: todo |
| `/queue` | `pages/MyCompanyInbox` | `D-048-p3-live-review-queue` | D-048-p3-live-review-queue: todo |
| `/settings` | `pages/Settings` | `D-048-p3-settings` | D-048-p3-settings: to be added by its lane packet |
| `/referrer` | `pages/Referrer` | `D-048-p3-referrer` | D-048-p3-referrer: todo |
| `/refer` | `pages/ReferDoor` | `REFER-door` | REFER-door: built on the goal frame, build row live in the queue (D-508 (2), D-511) |
| `/referrer/impact` | `pages/ReferrerImpact` | `D-048-p3-referrer` | D-048-p3-referrer: todo |
| `/premium` | `pages/Premium` → `pages/goal/premium/GoalPremium` | `D-048-p3-premium` | Goal implementation on the task branch; selected-total, pause, referrer and recovery parity verified; draft review and release proof remain required. |
| `/plans` | `?` | `D-048-p3-plans` | D-048-p3-plans: to be added by its lane packet |
| `/billing` | `pages/Billing` | `D-048-p3-plans` | D-048-p3-plans: to be added by its lane packet |
| `/privacy` | `pages/TrustPrivacy` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/account-deletion` | `pages/AccountDeletion` | `PRIVACY-self-serve-account-deletion` | D-2023: public self-serve deletion page, no-JS snapshot, goal tokens |
| `/terms` | `pages/Terms` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/refunds` | `pages/RefundPolicy` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/shipping` | `pages/ShippingPolicy` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/cancellations` | `pages/CancellationPolicy` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/about` | `pages/About` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/contact` | `pages/Contact` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/pricing` | `pages/Pricing` | `D-048-p3-pricing` | D-048-p3-pricing: to be added by its lane packet |
| `/support` | `pages/Support` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/status` | `pages/Status` | `AUDIT-status-page` | B10 public /status |
| `/guidelines` | `pages/Guidelines` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/job-referral-platforms` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/what-is-skipwait` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/skipwait-vs-job-boards` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/how-to-apply-for-jobs` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/job-applying-platforms` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/for-employees` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/choosing-a-job-referral-platform` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/how-employees-refer-candidates` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/referral-request-message-template` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/how-to-ask-for-a-referral` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/how-to-get-a-referral-without-knowing-anyone` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/linkedin-referral-message-examples` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/referral-vs-cold-application` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/job-referral-platform-india` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/referral-refund-rules` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/es` | `pages/Home` | `D-048-p3-home` | I18N-es-pt-landing wave B: the Spanish landing twin, registered by its own queue row |
| `/pt-br` | `pages/Home` | `D-048-p3-home` | I18N-es-pt-landing wave C: the Brazilian Portuguese landing twin, registered by its own queue row |
| `/hi/job-referral-kaise-maange` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/hi/job-referral-platform` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/es/como-pedir-un-referido` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/es/elegir-plataforma-de-referidos` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/pt-br/como-pedir-uma-indicacao` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/pt-br/como-escolher-plataforma-de-indicacoes` | `pages/GuidePage` | `D-048-p3-policy` | D-048-p3-policy: to be added by its lane packet |
| `/how-it-works` | `pages/goal/how-it-works/GoalHowItWorks` | `MOBILE-landing-choice` | MOBILE-landing-choice: built as a goal page (`assertGoalPage` in `landingMobileChoice.test.tsx`); linked, prerendered and in the sitemap only while `MOBILE_LANDING_V2` is on (D-414) |
| `/offline` | `pages/Offline` | `D-048-p3-system` | D-048-p3-system: to be added by its lane packet |
| `/wall` | `pages/OpportunityWall` | `D-048-p3-discovery` | D-048-p3-discovery: to be added by its lane packet |
| `/referrer/wall-link` | `goal/wall-link/GoalWallLink` | `WALL-referrer-link` | WALL-referrer-link: opt-in public link settings (D-568) |
| `/w/:token` | `goal/wall-link/GoalWallReferrerLinkPublic` | `WALL-referrer-link` | WALL-referrer-link: public referrals page (D-568) |
| `/verified-history` | `pages/goal/verified-history/GoalVerifiedHistory` | `VERIFIED-history` | VERIFIED-history: goal-native from the start (D-553; `assertGoalPage` in `verifiedHistory.test.tsx`); private history, revocable expiring share link, loading/empty/error/offline states |
| `/history/:token` | `pages/goal/verified-history/GoalVerifiedHistoryPublic` | `VERIFIED-history` | VERIFIED-history: public page showing only employer names and verified date ranges (D-553) |
| `/jobs` | `pages/JobExplorer` | `D-048-p3-discovery` | D-048-p3-discovery: to be added by its lane packet |
| `/jobs/:jobPath` | — | `SEARCH-job-pages-pages` | SEARCH-job-pages-pages: redirect to `/jobs?job=<id>` for the server-rendered role page (D-545); no UI of its own |
| `/employer` | `pages/EmployerDashboard` | `D-048-p3-employer` | D-048-p3-employer: to be added by its lane packet |
| `/employer/talent` | `pages/TalentDiscovery` | `D-048-p3-employer-talent` | D-048-p3-employer-talent: to be added by its lane packet |
| `/employer/billing` | `pages/EmployerBilling` | `D-048-p3-employer-billing` | D-048-p3-employer-billing: to be added by its lane packet |
| `/employer/opportunities` | `pages/EmployerOpportunities` | `D-048-p3-employer` | D-048-p3-employer: to be added by its lane packet |
| `/admin` | `pages/AdminOverview` | `D-048-p3-admin` | D-048-p3-admin: to be added by its lane packet |
| `/admin/partners` | `pages/AdminPartners` | `D-048-p3-admin-ops` | D-048-p3-admin-ops: to be added by its lane packet |
| `/admin/bonuses` | `pages/AdminBonuses` | `D-048-p3-admin-ops` | D-048-p3-admin-ops: to be added by its lane packet (D-099 slice A, D-374) |
| `/post-opportunity` | `pages/PostOpportunity` | `D-048-p3-post` | D-048-p3-post: todo |
| `/admin/activity` | `pages/AdminActivity` | `D-048-p3-admin-ops` | D-048-p3-admin-ops: to be added by its lane packet |
| `/admin/approvals` | `pages/AdminApprovalQueue` | `D-048-p3-admin-approvals` | D-048-p3-admin-approvals: to be added by its lane packet |
| `/admin/approvals/:kind/:id` | `pages/AdminApprovalRecord` | `D-048-p3-admin-approvals` | D-048-p3-admin-approvals: to be added by its lane packet |
| `/admin/payments` | `pages/AdminPaymentsReview` | `D-048-p3-admin-money` | D-048-p3-admin-money: to be added by its lane packet |
| `/admin/catalog-sync` | `pages/AdminCatalogSync` | `D-048-p3-admin-money` | D-048-p3-admin-money: to be added by its lane packet |
| `/admin/privacy-requests` | `pages/AdminPrivacyRequests` | `D-048-p3-admin-people` | D-048-p3-admin-people: to be added by its lane packet |
| `/admin/flow-health` | `pages/AdminFlowHealth` | `D-048-p3-admin-ops` | D-048-p3-admin-ops: to be added by its lane packet |
| `/admin/token-recovery` | `pages/AdminTokenRecovery` | `D-048-p3-admin-money` | D-048-p3-admin-money: to be added by its lane packet |
| `/admin/users` | `pages/AdminUsers` | `D-048-p3-admin-people` | D-048-p3-admin-people: to be added by its lane packet |
| `/admin/users/:id/support` | `pages/goal/admin/GoalAdminSupport` | `ADMIN-support-view` | ADMIN-support-view: goal page built (D-393); captures and exact-SHA acceptance owed |
| `/admin/schema` | `pages/AdminSchema` | `D-048-p3-admin-ops` | D-048-p3-admin-ops: to be added by its lane packet |
| `/admin/companies-import` | `pages/AdminCompanyImport` | `D-048-p3-admin` | Admin company import (JOBS-index-seed-boards): pastes a planned row list, previews the plan and writes the rows it marks add; `D-048-p3-admin` owns the frame, captures and exact-SHA acceptance owed |
| `/admin/smoke` | `pages/AdminSmoke` | `D-048-p3-admin-ops` | D-048-p3-admin-ops: to be added by its lane packet |
| `/admin/money-check` | `pages/AdminMoneyCheck` | `D-048-p3-admin-money` (D-167) | D-048-p3-admin-money: to be added by its lane packet |
| `/admin/skippie` | `pages/AdminSkippie` | `D-048-p3-admin-ops` (D-167) | ADMIN-skippie-goal: goal page built (D-528); captures and exact-SHA acceptance owed |
| `/admin/feedback` | `pages/goal/admin/GoalAdminFeedback` | `FEEDBACK-admin-ui` | FEEDBACK-admin-ui: goal page built behind `GIVE_FEEDBACK_ENABLED = false` (D-472); captures and exact-SHA acceptance owed by `FEEDBACK-release` |
| `/admin/open-referrals` | `pages/goal/admin/GoalAdminOpenReferrals` | `OPEN-metrics` | OPEN-metrics: private supplied-snapshot admin panel, released by `OPEN-release` (D-425, D-497, `OPEN_TO_REFERRALS_ENABLED = true`; false is the rollback); 1280/390 captures in `design/goal-ui/captures/open-to-referrals/` |
| `/components` | — | none: DEV-only showcase, never shipped | — |

## 3. Shared components (used by two or more pages) and their owners
A component is redesigned once, by its owner row; the other rows that use it wait for that row or keep the old one until it lands. They never edit it.

| Component | Used by | Owner row | Rule |
|---|---|---|---|
| `kit/button.tsx`, `kit/preview-kit.tsx`, `kit/status-pill.tsx` | 39, 19 and 2 pages | none: each page row replaces its own use with `GoalButton`, goal states and `GoalStatus` | Deleted by `D-048-K-kit` once its last importer moves; `D-048-F-coverage` prints how many importers remain |
| `nav/PublicNav.tsx` | every public page's frame: `/`, `/jobs`, `/explore`, `/explore/:slug`, `/pricing`, `/how-it-works`, `/status`, `/company/claim` and the reading pages through `GoalStaticFrame` | `SCORECARD-nav-shell` (new, §6.7) | One navigation for every public page, built once and mounted by `GoalStaticFrame` and the pages that frame it; fetch-free by construction (plain anchors, no `useAuth`, no `useQuery`, no router state), goal tokens only, no kit or ui imports |
| `AccountMenu.tsx`, `NotificationBell.tsx`, `BetaNotice.tsx`, `CookieConsent.tsx` | every signed-in page; the landing and `/settings` | `D-048-F-shell-parts` (new, §6.2) | Shell-wide, so they move before the surfaces that show them |
| `AppToaster.tsx`, `install/InstalledAppBadge.tsx` | app-wide (`App.tsx`, `main.tsx`) | `PERF-phone-budget-2500` (issue 2239) | Split out of `PwaStatus.tsx` and `main.tsx` to keep the entry bundle small; goal tokens only, no kit/ui imports |
| `DeferredMount.tsx` | `App.tsx` (the toaster), `main.tsx`, `AppShell.tsx`, `GoalAppShell.tsx`, `GoalShell.tsx` and `ShellClaimOffer.tsx` | `PERF-phone-budget-2500` (issue 2239) | Added 27 Dec 2026: optional chrome mounts a moment after the screen's first paint so its chunks do not take bandwidth or CPU from the route graph; renders only the caller's children after the delay, or the caller's fallback, so it has no markup, className or styling of its own |
| `AdminNav.tsx`, `Brand.tsx` (in admin), `admin/AdminSignInCta.tsx`, `StatusBadge.tsx` | 13, 20, 6 and 4 admin pages | `D-048-p3-admin` (the admin goal frame) | The other admin rows depend on it |
| `PolicyPageShell.tsx` | 11 policy, about, contact, pricing and guide pages | `D-048-p3-policy` | The legal words stay the owner's (D-001's lasting rule) |
| `app-states/SystemStates.tsx` | 15 pages and `App.tsx` | `D-048-p3-system` (the `/app-states` gallery) | Each page row swaps its own loading, error and empty use to `GoalStates`; `SystemStates` retires in `D-048-K-kit` |
| `app-states/QuietBoundary.tsx` | the four optional components in `main.tsx` (`InstallPrompt`, `InstallBar`, `WebPushOffer`, `InstalledAppBadge`) | `BUG-stale-chunk` (D-1087) | Added 22 Dec 2026 so a chunk a deploy replaced costs the prompt and not the page: it renders nothing when a child throws and reports to Sentry with its boundary name. Goal tokens only, no kit or ui imports; the owning lane should review this line |
| `ActionErrorCard.tsx`, `LoadingSkeleton.tsx` | 3 pages each | none: replaced by `GoalStates` in each page row | Retire in `D-048-K-kit` |
| `SeekerSignIn.tsx`, `ReferrerOtpSignIn.tsx`, `PasswordForm.tsx`, `CheckEmailStep.tsx` | sign-in, the goal sign-in, `/referrer`, company claim | `D-048-p3-signin` | Login rule pins stay green (D-030, `loginRule.test.tsx`) |
| `WorkEmailSignIn.tsx` | `/email-review`, `/referrer` | `D-048-p3-verify` | Work-email code only (D-030) |
| `ask/PinnedWorkPicker.tsx` | `/ask`, the drawer, the composer | `D-048-p3-live-review-find` | |
| `ask/EvidenceChoices.tsx` | `/ask`, the drawer on `/explore` and `/explore/:slug` | `VOUCH-ui` (D-572) | New and goal-native, behind `VOUCH_EVIDENCE_ENABLED` (off): up to 3 ticked verified past employer ids and the default-off AI summary consent with exact honest copy; no raw email; loading/empty/failed/offline |
| `continuity/FindLoginPrompt.tsx`, `requests/FirstSessionReferrerPrompt.tsx` | `App.tsx`, app-wide: `FirstSessionReferrerPrompt` on `/` and `FindLoginPrompt` on `/referrer-home` only | `D-057-referrer-continuity.find` (moved 1 Jan 2027) | Both are prompts, not page chrome: each owns one path, so they cannot stack. `FindLoginPrompt` is a fixed-position, non-modal bottom sheet above the tab bar with no scrim and no page-flow slot, which is the property that matters - it replaced a mount inside `GoalAppShell`/`DiscoveryFrame` that inserted a card above the list after paint and broke scroll restoration on the phone shell. Its lazy chunk sits behind `QuietBoundary name="referrer-find-nudge"`, so a stale chunk costs the offer and not the page. Goal tokens only, no kit or ui imports |
| `referrer-review/VouchEvidence.tsx` | `/queue` (queue detail) and `/referrer?request=` (claimed review) | `VOUCH-ui` (D-572) | New and goal-native, behind `VOUCH_EVIDENCE_ENABLED` (off): shared pinned work, verified past employer domains and dates with the honest note, and AI brief states; loading/empty/error/offline/retry; no score or verdict |
| `thread/introCallDraft.ts` | both sides of `/conversation` | `VOUCH-ui` (D-572) | New and goal-native, behind `VOUCH_EVIDENCE_ENABLED` (off): Suggest a 15-min call fills an editable draft with two 15-minute windows on the next two business days; never sends; no calendar or video |
| `ask/PitchBuilder.tsx` | `/ask`, the drawer on `/explore` and `/explore/:slug` (under the Why me reasons) | `PITCH-ui` (D-476) | New and goal-native, behind `PITCH_BUILDER_ENABLED` (off): toggleable 3-slot factual builder, deterministic peer-level readiness meter, non-destructive calm-phrasing hints and explicit Apply-to-reasons tap; never the primary black commit |
| `ask/AskContactFields.tsx` | `/ask`, the drawer on `/explore` and `/explore/:slug` | `FIRSTVISIT-packet-contact` (D-019(e)) | New and goal-native, behind `REFERRAL_PACKET_ENABLED` (off): optional email (defaulted to sign-in email), phone and LinkedIn; revealed only to the accepting referrer in the packet and cleared on erasure |
| `requests/RequestShareSheet.tsx` | `/requests` and the explore drawer's sent state | `SHARE-ui` (D-507) | New and goal-native, behind `REQUEST_SHARING_ENABLED` (off): preview-before-create share sheet; no new primary button |
| `requests/BothRolesSheet.tsx` | `/ask`, the drawer on `/explore` and `/explore/:slug` (the composer's sent state) | `MOBILE-both-prompt` (D-414) | New and goal-native, behind `BOTH_ROLES_PROMPT` (off); the work-email code only through the in-portal routes (D-057), never the referrer code login |
| `requests/FirstSessionReferrerPrompt.tsx` | `App.tsx`, mounted once above every route but rendering only on `/` | `MOBILE-both-prompt` (D-414) | Added 1 Jan 2027: the first-session offer mounts on the signed-in landing surface and nowhere else, so a sheet about where you work never lands on top of a page a person chose; renders nothing while signed out, while auth loads, with the switch off, or when the server says this person is not to be asked |
| `requests/CompanyResponseTime.tsx` | `/ask`, the drawer on `/explore` and `/explore/:slug` (after the cost line), `/requests` (under a pending request) | `SEEKER-wait-ui` (D-438) | New and goal-native, behind `COMPANY_RESPONSE_TIME_ENABLED` (off): one quiet paragraph of answer-time context, never a control the send depends on |
| `requests/OpenToReferralsPrompt.tsx` | `/ask`, the drawer on `/explore` and `/explore/:slug` (the composer's sent state), `/settings` (Privacy) | `OPEN-seeker-optin` (D-425, D-471) | New and goal-native, released by `OPEN-release` (D-497; `OPEN_TO_REFERRALS_ENABLED = true`, false is the rollback): chooses companies and roles, previews the ceiling card, then explicit unticked consent; revocable at once |
| `requests/InterestedInYou.tsx` | `/requests` (Interested in you tab) | `OPEN-interest-inbox` (D-425, D-480) | Released by `OPEN-release` (D-497; `OPEN_TO_REFERRALS_ENABLED = true`): lists open interests, shows the real quote before accept, requires the seeker's own unattached resume and note; goal tokens only |
| `requests/PreAcceptQuestionPanel.tsx` | `/queue` and both sides of `/conversation` | `CLARIFY-ui` (D-475) | New and goal-native, released by `CLARIFY-release` (D-475, D-497; `PRE_ACCEPT_QUESTION_ENABLED = true`, false is the rollback): one anonymous question before acceptance and one reply; goal tokens only, no primary button |
| `referral/ReferralCallPanel.tsx` | both sides of `/conversation` (an accepted referral) | `NO-SHOW-call-ui` (D-1141, D-1318) | New and goal-native: lists a referral's calls, proposes a future time (10-120 minutes), confirms or declines the other side's proposal, records the viewer's own attendance after the start time and files a missed-call report with the policy's consequence before confirming; the server's rules and refusal sentences only; goal tokens and Goal primitives only, no primary black button |
| `outcomes/OutcomePanel.tsx` | both sides of `/conversation` | `OUTCOME-ui` (D-426) | New and goal-native, behind `REFERRAL_OUTCOMES_ENABLED` (off): independent private reports with unchecked sharing, seeker-only public-count consent and one GoalSheet; goal tokens and Goal primitives only, no primary black commit |
| `requests/AtsProofBadge.tsx` | both sides of `/conversation` | `ATS-CONFIRM-backend-ui` (D-179, D-475) | New and goal-native, behind `ATS_RECEIPT_PROOF_ENABLED` (off): truthful reported/confirmed ATS receipt provenance after actual reported submission, and the seeker's optional in-memory `.eml` upload; goal tokens only, no primary button |
| `referrer-review/AtsSubmitCard.tsx` | `/conversation` (referrer, after acceptance) | `ATS-EMPLOYER-ui` (D-179, D-553) | New and goal-native, behind `ATS_EMPLOYER_SUBMIT_ENABLED` (off): truth-label send card with exact-fields preview, sending/sent/failed/reconcile states and the reported-by-you fallback; goal tokens and GoalButton only, no primary button |
| `requests/AtsSubmitStatus.tsx` | `/conversation` (seeker, after acceptance) | `ATS-EMPLOYER-ui` (D-179, D-553) | New and goal-native, behind `ATS_EMPLOYER_SUBMIT_ENABLED` (off): seeker consent of the exact fields, withdraw, and truthful sent-to-ATS/failed states with the job link; goal tokens and GoalButton only, no primary button |
| `pages/explore/SaveSearchAlertButton.tsx` | `/explore` (job-title search results, including none yet) and `/jobs` (under the match count) | `ALERTS-ui` (D-475) | New and goal-native, behind `ALERTS_DIGEST_ENABLED` (off): names the exact saved search and any filter an alert does not keep; idempotent create through the pinned `/api/seeker-job-alerts` envelope |
| `admin/UnlistedDemandView.tsx` | `/admin`, the companies view | `D-086.admit` (D-086) | Read-only admission queue of unlisted domains; no create, list or prefill control, and nothing is listed automatically (D-101) |
| `OneTapShareActions.tsx` | `/wall`, `/referrer` | `D-048-p3-referrer` | `D-048-p3-discovery` adopts it after |
| `profile/ProfileLinkSheet.tsx`, `profile/VisibilityOptions.tsx` | `/profile`, `/work`, `/p/:handle` | `D-048-p3-profile` | `D-048-p3-public-profile` adopts after |
| `referrer/ReferrerSetupDialog.tsx`, `referrer/ReferrerWorkspace.tsx` | `/referrer`, `/referrer/impact` | `D-048-p3-referrer` | |
| `thread/ThreadDecisionPanels.tsx`, `thread/ThreadModal.tsx` | both sides of `/conversation` | `D-048-p3-conversation` (referrer side) | `D-048-p3-live-review-conversation` (seeker side) adopts after |
| `AppShell.tsx` | `App.tsx` and the system pages | `D-048-F-credits` (shell meta and credits) | W0 already moved its frame (#361) |
| `location/LocationPicker.tsx` | Explore, active jobs filter and fallback jobs search | `LOC-typeahead` | Goal-native editable combobox; public suggestions, explicit selection and free-text recovery |
| `location/NearMeButton.tsx` | Explore location box | `MOBILE-near-me` | Goal-native "Use my location"; browser prompt only after the tap, rounded position posted once, nothing stored; `NEAR_ME_ENABLED` on since the owner's Dec 12 yes (D-468, D-514) |
| `install/InstallPrompt.tsx` | app-wide, mounted once in `main.tsx` | `MOBILE-install` | Goal-native from the start; `MOBILE_INSTALL_PROMPT=true` on the `MOBILE-install-release` carrier (D-459; rollback is false); live activation unverified |
| `install/InstallBar.tsx` | app-wide, mounted once in `main.tsx` | `MOBILE-install-everyone` (D-488) | Goal-native slim 44px phone bar after the first result search or second visit, 30-day Close, fail-closed storage, `MOBILE_INSTALL_BAR=true` (rollback false); phone menu item in `GoalMoreMenu.tsx` |
| `push/WebPushControls.tsx` | `/settings?section=notifications` and app-wide offer mounted once in `main.tsx` | `PUSH-web` (D-427/D-435/D-489) | New and goal-native from the start: explicit gesture-only device consent, quiet hours and timezone, success-moment offer that never stacks or prompts on a first visit; goal tokens only, no kit/ui; behind `WEB_PUSH_ENABLED=false` until PUSH-qa/release |
| `goal/settings/alertChannels.tsx` | `/settings?section=notifications` (Notifications) | `ALERTS-channels-ui` (D-571) | New and goal-native from the start: "Alerts beyond email" hidden while `ALERTS_CHANNELS_ENABLED=false`; Slack and Microsoft Teams webhook connect with masked status, replace and disconnect; WhatsApp phone and six-digit verification only while `WHATSAPP_ALERTS_ENABLED=true`; loading, error, signed-out and offline states; goal tokens only, no kit/ui |
| `refer/ReferrerFears.tsx` | the work-email step of the goal referrer sign-in (`GoalReferrerCodeForm`, `GoalOtpSignIn`, `GoalVerify`) | `REFER-fears-signin` (D-511) | Goal-native from the start: the two true lines and the five `EMPLOYER_RULES_POINTS` as native details marks, goal tokens only, no kit/ui imports, no new step or sign-in method |
| `referrer/VouchChoice.tsx` | `/inbox` (queue accept step), the referrer side of `/conversation`, `/email-review`, `/referrer?request=` | `REFER-honest-vouch` (D-511) | Goal-native from the start: two native radios, neither preselected, goal tokens only; the kit-styled `/referrer` claimed review reuses it until that page moves |
| `SignedInHintSync.tsx` | app-wide, mounted once in `main.tsx` | `BUG-1989` | Renders nothing: keeps the device's signed-in mark (`lib/signedInHint.ts`) in step with the session so the landing snapshot may show early only on signed-out devices |
| `auth/DeviceAutoPrompt.tsx` | app-wide, mounted once in `_core/auth.tsx` | `AUTH-device-auto-prompt` (D-510) | Renders no UI: browser-owned saved-account prompt on seeker surfaces only, behind `DEVICE_AUTO_PROMPT_ENABLED` (off); referrer surfaces never get Google One Tap or FedCM |
| `opportunities/PostRulesGate.tsx` | `/wall` and the company door composer (RULES-ask, D-517) | `RULES-ask` | Goal-native from the start: ticks per `check` rule, fields per `ask` rule, cost line on the same step, Request disabled until every rule is answered, Report rules link; goal tokens only, no kit/ui |
| `onboarding/ResumeAutofillBanner.tsx` | `/onboarding` and `/ask` (after a PDF resume upload) | `AUTOFILL-ui` (D-475 (6)(b)) | New and goal-native, behind `RESUME_AUTOFILL_ENABLED` (on since `AUTOFILL-release`, D-497; rollback: false): clearly labelled one-tap editable suggestions from the uploaded PDF resume; nothing is saved until the seeker applies, and every filled field stays editable |

| `home/BestBets.tsx` | `/explore` (seeker home) and `/jobs` (under the results) | `MATCH-best-bets` / `MATCH-best-bets-release` (D-456, D-475, D-497, D-539) | New and goal-native, on since `MATCH-best-bets-release` (`BEST_BETS_ENABLED=true`; false is the rollback): up to ten open jobs ranked by fit then current referrer visibility; "Ask for a referral" to `/ask?jobUrl=`; loading, error/retry, zero-profile prompt, empty and offline-with-cache states; never implies a referral is likely |
| `refer/ReferralRequestCard.tsx` | `/refer` (the referrer door the email opens) | `REFER-door-arrival` (owner, 22 Dec 2026) | New and goal-native: the request the link carried, drawn as its shape (role, place, employment, when posted) with goal tokens only; the candidate's note, name and resume stay closed until the work email is verified, and Accept and Pass are outlined and lead to that step rather than acting. Added 23 Dec 2026 with the red-main fix. |
| `trust/NoShowConsequence.tsx` | `/ask` (before Send), the queue accept step, the referral conversation accept step and the claimed review | `NO-SHOW-ban` (D-1141) | New and goal-native: one paragraph of the no-show consequence, read from the same constant the server writes into the suspension notice, so the warning and the enforcement cannot drift; no kit or ui imports and no control of its own |
| `refer/ReferrerVerifyLink.tsx` | `/explore/:slug`, `/companies/:domain`, the route-code loading fallback and both demand lines | `REFER-company-verify-link` (D-940) | New and goal-native from the start: one inline "Verify your work email" link that follows `useReferrerAccess` — signed-out keeps `referrerSignInHref()`, unverified links to `/verify`, `code_required` renders `GoalWorkEmailStepUp`, verified links to `/queue` (same company) or `/post-opportunity`; no new primary button |

## 4. Single-page components move with their page's row
Each listed component is redesigned by the row that owns its page (§2), in the same PR, one component per commit where the row is large. A component not listed here or in §3 must get an owner in this file before anyone edits it.


- `pages/goal/referrer-home/GoalReferrerHome.tsx` (owner `REFERRER-rewards`): `referrer-home/ReferrerRewardBadge.tsx`, the badge and status a referrer sees for what they have delivered. It renders from the impact summary the home already loaded, so it adds no request and no table, and it is drawn with goal tokens only. Added 23 Dec 2026 with the referrer-rewards row.
- `App.tsx` (owner row `D-048-F-app-wrapper`, with the global toaster; packet `docs/plans/D-048-F-app-wrapper.md`): `ErrorBoundary.tsx`, `PwaStatus.tsx`
- `pages/AdminFlowHealth.tsx` (owner `D-048-p3-admin-ops`): `admin/BaselineMetricsPanel.tsx`; D-490 A1 adds `pages/goal/admin-ops/UnmatchedCompanyDomains.tsx` and `pages/goal/admin-ops/unmatchedCompanyDomainsApi.ts` on the existing `/admin/flow-health`, with explicit attachment through the existing company PATCH. See [the routing packet](GAPS-dec9.md) for verification.
- `pages/AdminOverview.tsx`: `admin/AdminOverviewView.tsx`, `admin/AdminSectionViews.tsx`, `admin/AdminShell.tsx`
- `pages/AdminPaymentsReview.tsx`: `admin/PaymentReviewRow.tsx`
- `pages/AdminReview.tsx`: `admin/ReviewCaseDetail.tsx`
- `pages/Alerts.tsx`: `alerts/NotificationGroups.tsx`, `alerts/SavedAlerts.tsx`
- `pages/Alerts.tsx` (child build `ALERTS-ui`, `ALERTS_DIGEST_ENABLED` off; the Kit retirement of `SavedAlerts.tsx` stays `D-048-K-kit-saved-alerts`): `alerts/SavedJobAlerts.tsx`, goal-native saved job searches above the watched companies with pause, resume and delete on the server's word.
- `pages/AppStates.tsx`: `app-states/DeviceStates.tsx`
- `pages/Approve.tsx`: `assistants/ApprovalSheet.tsx`
- `pages/Assistants.tsx`: `assistants/AssistantPanels.tsx`
- `pages/Billing.tsx`: `plans/BillingPanels.tsx`, `plans/CancelPlanDialog.tsx`, `plans/KitDialog.tsx`
- `pages/goal/plans/GoalBilling.tsx` (row `FIRSTVISIT-pricing-consistency`, D-219): `plans/BillingHistory.tsx`, the caller's own per-request ledger rows (GET /api/credits/ledger), goal tokens and GoalNum only.
- `pages/CompanyClaim.tsx`: `explore/CompanyResponseSignal.tsx`
- `pages/ComponentShowcase.tsx`: `AIChatBox.tsx`
- `pages/DeveloperConsole.tsx`: `developers/AppDetails.tsx`, `developers/RegisterAppForm.tsx`
- `pages/EmployerDashboard.tsx`: `employer/EmployerFrame.tsx`, `employer/EmployerOverview.tsx`
- `pages/Explore.tsx` and `pages/ExploreCompany.tsx` (components mounted by row `D-086.mount`, page redesign still `D-048-p3-live-review-find`): `demand/CompanyDemandLine.tsx`, `demand/CompanyDemandList.tsx`
- `pages/ExploreCompany.tsx` (child build `D-174-seeker-journey-build.jobs-list`, switch off; page doctrine acceptance remains `D-048-p3-live-review-find`): `pages/explore/CompanyJobs.tsx`, using Goal fields, secondary actions and neutral sourced rows. No availability inference or feature activation.
- `pages/ExploreCompany.tsx` (child build `D-099-bonus-line`, switch off; page doctrine acceptance remains `D-048-p3-live-review-find`): `pages/explore/CompanyBonusLine.tsx` and `bonus/ReportBonusFigure.tsx`, one sourced employer fact and its existing report form. Nothing appears in the directory; no action or wording ties a bonus to referring (D-374).
- `pages/ExploreCompany.tsx` (child build `OUTCOME-ui`, `REFERRAL_OUTCOMES_ENABLED` off; page ownership unchanged): `outcomes/CompanyOutcomesLine.tsx`, one optional self-reported, as-of-dated, thresholded aggregate line; renders nothing on failure, threshold or off and leaves jobs/search/request actions working (D-426).
- `pages/goal/admin/GoalAdminOverview.tsx` (child build `SEARCH-worldwide-open-request`, `DISCOVERED_REQUEST_ENABLED` off; page redesign ownership unchanged): `admin/DiscoveredCompaniesView.tsx`, the read-only newest additions list using goal primitives and tokens, audited in both goal boundary contracts. No activation or administrator release acceptance.
- `pages/goal/admin-money/GoalAdminPayments.tsx` (child build `GROUP-recovery`, D-413 §6.7; page redesign ownership unchanged): `admin/GroupPlanReview.tsx`, the admin-only Group Plan recovery review queue using goal primitives and tokens, audited in both goal boundary contracts and hidden while its routes are unmounted. No activation or administrator release acceptance.
- `pages/Home.tsx`: `VisualJourney.tsx`
- `pages/Invite.tsx`: `referrer-home/CompanyRequestPanel.tsx`, `referrer-home/InviteLinkPanel.tsx`
- `pages/Landed.tsx`: `requests/RequestStates.tsx`
- `pages/Messages.tsx`: `FollowButton.tsx`, `messages/ReferrerRuleCard.tsx`
- `pages/MyCompanyInbox.tsx` (child build `RULES-decide`, D-517): `opportunities/PostRulesReview.tsx` (goal tokens and GoalNum only; mounted by the goal queue; the poster reads each rule beside the seeker's answer and may decline naming the rule)
- `pages/MyRequests.tsx`: `requests/AskInviteSheet.tsx`, `requests/ReconfirmRequest.tsx`, `requests/CoverageInviteSheet.tsx` (new goal-native control owned by `D-174-held-ask-reconfirm`, D-193; company-coverage invitation sheet owned by `REFER-coverage-invite-sender`, D-1004; page redesign ownership unchanged)
- `pages/OpportunityWall.tsx`: `PartnerModuleCard.tsx`, `ZeroActivityShareCard.tsx`
- `pages/Plans.tsx`: `plans/PendingCheckoutReturn.tsx`, `plans/PlanCards.tsx`, `plans/PlansCredits.tsx`, `plans/PlansKitSections.tsx`, `plans/PlansReference.tsx`, `plans/UpgradeMoments.tsx`
- `pages/PlansV2.tsx` (row `BANDED-ui`, D-367): `plans/BandedExtraReferrals.tsx`, `plans/BandedPlanAction.tsx`
- `pages/PostOpportunity.tsx`: `opportunities/MyOpenings.tsx`
- `pages/Profile.tsx`: `profile/PrivacyControls.tsx`, `profile/ProfileForm.tsx`
- `pages/PublicProfile.tsx`: `profile/PublicWorkGrid.tsx`
- `pages/ReferralConversation.tsx`: `thread/ShareWinCard.tsx`, `thread/ThreadMain.tsx`
- `pages/ReferDoor.tsx` (owner `REFER-door`, D-508 (2), D-511; goal-readable, fetch-free): `refer/PolicyCheck.tsx`, `refer/RequestArt.tsx`, `refer/MeritArt.tsx`, `refer/ReferDoorBand.tsx`
- `pages/conversation/ReferrerConversation.tsx` (row `REFER-packet`, released by `REFER-packet-release`: `REFERRAL_PACKET_ENABLED` true, false is the rollback): `referrer/ReferralPacket.tsx`, beside Mark as referred
- `pages/conversation/ReferrerConversation.tsx` (row `PREP-ui-release`, Goal-native; `INSIDER_PREP_NOTE_ENABLED` on; optional three-bullet interview prep note after acceptance, read-only once sent, no black commit): `referrer/InsiderPrepNoteCard.tsx`; `pages/conversation/SeekerConversation.tsx` renders the prep-note message as its own card
- `pages/ReferralRequest.tsx`: `SeekerCreditsCard.tsx`
- `pages/Referrer.tsx`: `referrer/CapacitySettingsPanel.tsx`, `referrer/ClaimedReview.tsx`, `referrer/CoverageInviteBanner.tsx`, `referrer/ReferrerOverview.tsx`, `referrer/ReferrerSignInDialog.tsx`
- `pages/ReferrerHome.tsx`: `referrer-home/HomeAside.tsx`, `referrer-home/ReferrerSampleRows.tsx`, `referrer-home/ShareImpactCard.tsx`, `referrer-home/WaitingAsks.tsx`
- `pages/ReferrerHome.tsx` (child build `D-089.ui`, switch `REQUEST_INBOX_LINK_ENABLED` off; placement D-414 (2); goal-native and already moved, release `D-089-request-inbox`): `referrer-home/GoalReferralLinkPanel.tsx`
- `pages/ReferrerHome.tsx` (row `FLYWHEEL-colleague-invite`, Goal-native; `COLLEAGUE_INVITE_ENABLED` off; company-only count and user-copied sign-in link, no reward): `referrer-home/ColleagueInviteCard.tsx`
- `pages/ReferrerHome.tsx` (row `DM-KIT-contracts-ui`, Goal-native; `REFERRER_DM_KIT_ENABLED` on since D-538, PR #2755; 3 copyable snippets + a real scannable QR code (ISO/IEC 18004, encoded on the device, PNG save) bound to active alias link): `referrer-home/ReferrerDmKit.tsx`
- `pages/goal/referrer-home/GoalReferrerHome.tsx` (row `OPEN-referrer-cards`, D-425/D-471; `OPEN_TO_REFERRALS_ENABLED` on since `OPEN-release` D-497; goal-native anonymous cards and role-tied interest step): `referrer-home/OpenCandidates.tsx`, `referrer-home/OpenCandidateInterest.tsx`
- `pages/goal/referrer-home/GoalReferrerHome.tsx` and `pages/goal/referrer-home/GoalReferrerSetup.tsx` (row `REFERRER-why-bonus`, D-055/D-099/D-374; `VITE_BONUS_PAGES` on, rollback off; goal-native): `bonus/referrerBonus.tsx`, the employer's sourced bonus fact on setup and the private Referred/Interview/Hired/Bonus-due tracker on home; no call to action, never a SkipWait payout.
- `pages/goal/referrer-home/GoalReferrerHome.tsx` and `pages/goal/referrer-home/GoalReferrerSetup.tsx` (row `WALL-refer-from-careers`, D-568; goal-native "Roles you refer for" panel): `wall-picks/WallCareersPicksPanel.tsx`, `wall-picks/WallPolicyGate.tsx`, `wall-picks/WallCareerJobRow.tsx`
- `pages/goal/discovery/GoalWall.tsx` (row `WALL-front`, D-568; goal-native public wall filters and live referral drive cards): `wall-front/WallFilterBar.tsx`, `wall-front/WallDrivesSection.tsx`
- `pages/ReferrerSetup.tsx`: `referrer-home/SetupWizard.tsx`
- `pages/goal/referrer/GoalReferrerImpact.tsx` (row `RECORD-referrer-home`, D-552; goal-native record sections): `referrer-record/ReferrerRecordSections.tsx`
- `pages/conversation/SeekerConversation.tsx` and `pages/conversation/ReferrerConversation.tsx` (row `OUTCOME-capture`, D-558; mounted by `OUTCOME-capture-wire`, D-985; goal-native one-tap any-news prompt over the existing outcome API, sharing off): `outcome-capture/OutcomeCapturePrompt.tsx`
- `pages/goal/links/GoalPrivateLinkLanding.tsx`, `pages/conversation/SeekerConversation.tsx`, `pages/goal/public-profile/GoalPublicProfile.tsx` and `pages/goal/referrer/GoalReferrerImpact.tsx` (row `GIVING-card`, D-557; goal-native opt-in public giving record, never ranked, each count labelled verified or reported): `giving-card/GivingCard.tsx`, `giving-card/GivingCardSettings.tsx`, `giving-card/GivingCardPublic.tsx`, `giving-card/GivingCardShareLine.tsx`
- `pages/explore/CompanyJobs.tsx` and `pages/explore/AskDrawer.tsx` (row `WARM-first-routing`, D-553; goal-native warm-first block mounted above the verified-insider request): `warm-first/WarmFirstSection.tsx`, `warm-first/WarmConnectionsCheck.tsx`, `warm-first/CircleCoverage.tsx`, `warm-first/WarmMessageDraft.tsx`, `warm-first/WarmButton.tsx`
- `components/referrer/ClaimedReview.tsx` (row `FIT-packet`, D-553; goal-native review facts): `referrer-review/FitPacket.tsx`, and (row `REFER-handoff`, D-556; goal-native one-line hand-off to a verified colleague) `referrer-review/Handoff.tsx`
- `components/referrer/ReferralPacket.tsx` (row `REFER-portal-kit`, D-556; goal-native, inside the accepted packet): `referrer-review/PortalKit.tsx`
- `pages/Ask.tsx` and `pages/explore/AskDrawer.tsx` (row `PITCH-card`, D-556; goal-native device-local pitch card beside the Why me reasons): `pitch-card/PitchCardPanel.tsx`, `pitch-card/PitchCardFields.tsx`
- `pages/goal/settings/AccountSection.tsx`, `pages/goal/referrer/GoalReferrerImpact.tsx` and `pages/goal/sign-in/GoalResetPassword.tsx` (row `D-057-referrer-continuity.ui`, D-057; goal-native private record, personal-login and employment/gap sheets and purpose-bound password setter behind the two off switches): `continuity/PrivateReferrerHistory.tsx`, `continuity/PersonalLoginSheet.tsx`, `continuity/EmploymentSheet.tsx`, `continuity/ReferrerContinuityPanel.tsx`, `continuity/LinkPersonalPassword.tsx`
- `components/goal/GoalAppShell.tsx` and `pages/goal/discovery/DiscoveryFrame.tsx` (row `D-057-referrer-continuity.find`, D-057; goal-native Find/discovery personal-login nudge behind `REFERRER_CONTINUITY_ENABLED=false`): `continuity/ReferrerFindNudge.tsx`
- `pages/Settings.tsx`: `settings/AccountPanels.tsx`, `settings/AppPanel.tsx`, `settings/BlockedPeople.tsx`, `settings/NewAskEmailRow.tsx`, `settings/NotificationPanels.tsx`, `settings/PrivacyPanels.tsx`, `settings/RegionPanel.tsx`, `settings/SettingsNav.tsx`, `settings/SlackReviewAlerts.tsx`, `settings/TalentConsentPanel.tsx`, `settings/settingsUi.tsx`
- `pages/UnifiedInbox.tsx`: `inbox/InboxThreadList.tsx`
- `pages/Verify.tsx`: `verify/VerifyPanels.tsx`
- `pages/Work.tsx`: `profile/AddWorkSheet.tsx`, `profile/WorkCard.tsx`
- `pages/goal/settings/PrivacySection.tsx` (row `RSEARCH-seeker-ui`, D-460/D-475; goal-native find-me opt-in, exclusions and anonymous Interests list mounted only while the shared switch is on): `offers/FindMeOptIn.tsx`, `offers/FindMeInterests.tsx`

## 5. Components nothing imports (retire, do not redesign)
`DisplayPrefsSync.tsx`, `ReferrerCreditsCard.tsx`, `ReferrerFastTrackCard.tsx`, `RequestStatusTimeline.tsx`, `requests/RequestRow.tsx` and `requests/RequestSummary.tsx` had no importer under `client/src/pages/` on `dd849c48`. `D-048-K-kit` re-checks each with `git grep`, including imports from `App.tsx`, `main.tsx` and tests, and deletes it only if it is still unused.

## 6. Rows defined here
### 6.1 `D-048-F-goal-check` (Tier 2, lane `design-check`, after `D-048-F-primitives`)
- **New** `client/src/components/goal/GoalNextStep.tsx`: the "Your next step" block (a `section` with `aria-labelledby` pointing to its heading "Your next step", a one-line reason and a single child slot for the commit). Promote it from the block in `client/src/pages/MyRequests.tsx` without editing that page. Export it from `client/src/components/goal/index.ts` (one line).
- **New** `client/src/test/goalPageContract.ts`: `assertGoalPage(container, { goalLine })` fails unless all of these hold:
  - there is exactly one `h1` and its text equals `goalLine`;
  - exactly one element carries `data-g-primary`, and it sits inside the `GoalNextStep` region;
  - no element carries a class defined in `client/src/styles/kit.css`. Read the class selectors from that file at test time; kit classes share no prefix (`.credit-…`, `.plan-…`, `.work-…`).
- **New** `client/src/test/goalPagesBoundary.test.ts`: it finds every page under `client/src/pages/` that exports `GOAL_PAGE` and fails if that file, or any component it imports from `client/src/components/` (one level deep), imports `components/kit/*`, `components/ui/*` or `styles/kit.css`. The test lives in its own file so it never edits `goalBoundary.test.ts`, which `D-048-F-flags` owns.
- **Tests first:** `goalPageContract.test.tsx` renders fixtures that pass, and fixtures that fail for each rule (two `h1`, two primaries, a primary outside the next-step block, a class from `kit.css`).
- **Owns:** the four files above, plus `client/src/components/goal/index.ts (switch only)`.

### 6.2 `D-048-F-shell-parts` (Tier 2, lane `design-shell`, after `D-048-F-credits` and `D-048-F-goal-check`)
- Redesign `AccountMenu.tsx`, `NotificationBell.tsx`, `BetaNotice.tsx` and `CookieConsent.tsx` with goal primitives and tokens only.
  - Behaviour is unchanged: the same menu entries and links; the bell's count, routing and polling as today; the beta notice's dismissal; and the cookie choices with `applyAnalyticsConsent` exactly as today.
  - Every existing test is kept, and captures are taken on a signed-in page and on the landing.
- **CEO ruling on the builder's two calls (#767, Oct 28):**
  - *Primitives.* For these four global parts, goal tokens plus the Radix primitive the goal tree builds on count as goal primitives: `AccountMenu` uses `@radix-ui/react-dropdown-menu` directly, as `GoalDrawer` and `GoalSheet` use theirs. Where a goal primitive exists, the part wears its recipe class for class, and its test renders the primitive and compares, so the two cannot drift. Importing `GoalButton` into a part waits until `goalBoundary.test.ts` lists that part; the file's owning row makes that edit, not this one.
  - *One black commit.* The cookie banner floats over pages that each own the one black commit on their screen (DESIGN.md §1), so neither choice is black. "Essential only" and "Accept all" both wear `GoalButton variant="outline" touch="large"`, and refusing looks exactly as easy as accepting. The words, the choices, the stored value and `applyAnalyticsConsent` are unchanged.
  - *Two bells.* Signed in, the shell shows two bells at both widths: the account menu's counted bell and `GoalShell`'s own Alerts link. Both open `/alerts`, because `/notifications` redirects there. Removing one needs `GoalShell.tsx` or `AppShell.tsx` and must keep the unread count, so it belongs to a follow-up row, not this one.
- **Owns:** the four components and their tests.

### 6.3 `D-048-F-coverage` (Tier 3, lane `design-check`, after `D-048-F-goal-check`)
- **New** `scripts/goalUiCoverage.test.ts`. It reads the routes in `client/src/App.tsx` and the route table in §2. It fails when:
  - a route has no line in the table;
  - a line names a row that is neither in `docs/plans/assignments.json` nor in the split's table;
  - a `.tsx` under `client/src/components/` (goal and `ui` excluded) appears in neither §3, §4 nor §5.
- It prints, without failing, the number of pages that still import `components/kit/*`.
- **Owns:** `scripts/goalUiCoverage.test.ts`. A PR that adds a route or a component must then add its line here, and this file becomes one of that PR's owned paths.

### 6.4 `D-048-p3-skippy` (Tier 1, lane `d048-skippy`)
- **Scope:** `/skippy`, the seeker's assistant chat (`client/src/pages/Skippy.tsx`, 234 lines, which imports no shared component).
- **Goal line (proposed, recorded in the contract table by the builder):** "Get your ask ready." **Next step:** "Send it", which uses the normal ask path and shows its cost first (D-144).
- **Holds:** behind `SKIPPIE_SEEKER_ENABLED` (off); the Skippy findings on #520 (`SKIPPY-fix`) land first. This row depends on `REGISTER-520`, and the CEO adds `SKIPPY-fix` to its `dependsOn` once that row exists on `main`.
- **Owns:** `client/src/pages/Skippy.tsx` and `client/src/pages/Skippy.test.tsx`.

### 6.5 `D-048-p3-agents` (Tier 1, lane `d048-agents`)
- **Scope:** `/agents`, the seeker's agent grants (`client/src/pages/SeekerAgents.tsx`, 197 lines).
- **Goal line (proposed):** "Let an assistant help, on your terms." **Next step:** "Grant access". Every limit, expiry, revoke and pause-all control stays visible (D-141); the key is shown once.
- **Holds:** behind `SKIPPIE_AGENT_ENABLED` (off).
- **Owns:** `client/src/pages/SeekerAgents.tsx` and a new `client/src/pages/seekerAgents.test.tsx`. **This row owns no capture folder and claims no §1.6 proof.** No capture was ever committed on the wiring head `9dd7236e` (`git ls-tree -r 9dd7236e --name-only -- design/goal-ui/captures/agents/` is empty), and the capture owns amendment is carried by the separate registry pull request #777 (`agent/registry/d048-agents-captures`, open, unmerged) so exactly one route registers it. Until that lands and its captures are committed and inspected, this row states none. §1.6 also binds a page that counts as moved, and this row disclaims §1.7 below, so it cannot invoke §1.6 for itself.
- **Delivered (Oct 28):** the goal body already existed as `client/src/pages/goal/assistants/GoalSeekerAgents.tsx` (built and reviewed with `D-048-p3-assistants`, #563). This row wires it on the shared `assistants` surface id — the same id that owns the `/agents` route in `client/src/lib/goalSurfaces.ts` — keeps the kit page as `LegacySeekerAgents` when the flag is off, and pins every D-141 control plus the not-enabled, error/retry, signed-out and offline states in `client/src/pages/seekerAgents.test.tsx` (10 tests; the 7 goal tests fail against the kit page before the switch). Delivered is the wiring and its tests: **no captures, no flag change, nothing enabled.**
### 6.5a `AGENT-PAY-ui` (Tier 1, lane `agent-pay-ui`)
- **Scope:** optional per-agent payment controls on `/agents`: `client/src/pages/goal/agents/AgentSpendGrantControls.tsx`, `client/src/pages/goal/agents/agentSpendGrantControls.test.tsx`, `client/src/pages/goal/agents/GoalAgents.tsx`.
- **Controls:** one section per grant, rendered only while `AGENT_PAYMENT_GRANTS_ENABLED` is true (off until `AGENT-PAY-release`). Explicit paid-spend consent with a lifetime cap (`1..10`, never reset), allowed referral levels, independent checkout-preparation consent with allowed plan families, the spend used so far, and a one-tap "Turn off payment access now" that sends the shared disabled settings. Settings are validated with `agentPaymentGrantSettingsSchema` before any request; the copy keeps card entry and 3-D Secure on Chargebee's hosted page.
- **Backend contract used (AGENT-PAY-backend built it):** `GET/POST /api/seeker/agents/:id/payment-grant` with `{ settings }` and `{ settings, spentReferrals }`. Until `AGENT-PAY-release` flips `AGENT_PAYMENT_GRANTS_ENABLED`, the endpoint answers 404 and the section is not mounted; once on, the saved settings and lifetime spend count are real. No migration, price, provider call or activation is added here.
- **Goal-line note:** the shipped h1 is "Let your agent prepare a better referral" (#563), not the proposed line above. The body uses `AssistantLayout`'s next-step block like the other assistant surfaces and does not export `GOAL_PAGE`, so this row does not claim §1.7's moved contract; moving all assistant surfaces onto `GoalNextStep`/`GOAL_PAGE` is future work, not this row's. Because the contract is not satisfied, the row's test does not call `assertGoalPage` — an assertion it could not pass would be a false claim, not proof.
- **Routed, not fixed here (all three outside this row's `owns`):**
  1. *Goal contract.* `client/src/pages/goal/assistants/AssistantLayout.tsx:21` renders `<section aria-label="Your next step">`, while `client/src/test/goalPageContract.ts:14` selects `section[aria-labelledby="…"]`, and `GoalSeekerAgents.tsx` exports no `GOAL_PAGE`. Both files sit in `client/src/pages/goal/assistants/**`, owned by `D-048-p3-assistants`. Changing `AssistantLayout` would also restyle `/assistants`, `/approve` and `/connect-assistant`, which this row must not touch.
  2. *Draft-only copy.* `GoalSeekerAgents.tsx:108` labels the four limits "Referrals per send", "Referrals per day", "Referrals per week" and "Sends per day", and `:115` repeats "referrals/send … sends/day", while `:105` promises "No sends, purchases or automatic applications." The server counts draft creations and their quote-cost (`server/seekerAgentRoutes.ts:89`, `server/seekerAgentDeps.ts:46`), so the labels describe a capability the product does not have. Same owner row, same file. This row removed the tests' dependence on those nouns instead (below) so the copy fix is not blocked by a test that certifies the wrong wording.
  3. *Server event detail.* The activity list renders `ev.detail` verbatim (`GoalSeekerAgents.tsx:116`) and server draft/limit events carry internal credit wording. That is a server-owned string, a separate bounded follow-up, and no server file is edited here.
- **Test wording note (finding 2, in-owns half):** `client/src/pages/seekerAgents.test.tsx` no longer asserts the disputed limit labels by their text; it pins the same four limit controls by their ids (`limit-creditsPerAsk`, `limit-creditsPerDay`, `limit-creditsPerWeek`, `limit-asksPerDay`) plus the promise that the agent cannot send. Coverage is the same four controls and one stronger promise assertion; no behaviour assertion was dropped, and the POST body still pins all four limit keys.

### 6.6 Gap pages folded into rows whose lane packets are not written yet
The split's row text now names them, so their lane packet writer adds them:
- `/admin/money-check` goes to `D-048-p3-admin-money`, and `/admin/skippie` to `D-048-p3-admin-ops`.
- `/reviewer-sign-in` goes to `D-048-p3-signin`. It stays behind `REVIEWER_LOGIN_ENABLED`, for the fixed demo accounts only.
- `/company/claim` and `/company/dashboard/:slug` go to `D-048-p3-for-companies`, already Tier 1. They stay aggregate-only and behind `COMPANY_CLAIM_ENABLED`, with the same-account single-use email link (D-107).
- The three guide pages already belonged to `D-048-p3-policy`: its row covers them through `GuidePage.tsx`.

### 6.7 `SCORECARD-nav-shell` (owner, 21 Dec 2026: "Fix everything until everything is 10/10")
- **New** `client/src/components/nav/PublicNav.tsx`: one public header for every public page. Before it the site carried three shells (the app shell, a marketing header, and a logo-plus-Sign-in header on `/how-it-works`), and Pricing and Plans were reachable only from the footer. It exports `PUBLIC_NAV_LINKS`, `PublicNavLinks` (the link row) and `PublicHeader` (brand, links, one Sign in, and a phone `Menu` disclosure), and its `links` prop is optional: omitted, the header renders `PUBLIC_NAV_LINKS`.
- Pricing and Plans carry `phoneRow: true`, so a phone shows the price without opening the menu; at 320px four labels wrapped the header onto a second row, two fit.
- Fetch-free by construction: plain anchors, no `useAuth`, no `useQuery`, no router state, so a prerendered reading page can never start a session or an API call from its chrome. Goal tokens only, no kit or ui imports, which is why §3 lists it as shared and `goalPagesBoundary.test.ts` audits it as `goal-styled`.
- Mounted by `components/goal/GoalStaticFrame.tsx` and the pages that frame themselves: `pages/CompanyClaim.tsx`, `pages/Status.tsx`, `pages/goal/how-it-works/GoalHowItWorks.tsx`, `pages/goal/discovery/DiscoveryFrame.tsx`.
- **Owns:** `client/src/components/nav/PublicNav.tsx`, `client/src/components/nav/publicNav.test.tsx`, and the one-line audit entry in `client/src/test/goalPagesBoundary.test.ts`.

## 7. How agents work on this together
- **One row, one surface (or a named group), one PR.** Inside a row, one component per commit, so a reviewer can follow it and a takeover can resume it.
- **Lanes run side by side.** Rows in different lanes with disjoint `owns` build at the same time (D-109, D-134). A shared component's owner row goes first, and rows that use it wait or keep the old one.
- **Order inside the program:**
  1. the foundation rows (`D-048-F-*`, with §6.1 and §6.2);
  2. the redesign rows of the live pages (`D-048-p3-live-review-*`);
  3. the lane rows, top down in `docs/plans/assignments.json`;
  4. each surface's release row `D-048-R-<id>` directly after its build row (D-317, D-332);
  5. each surface's retirement row `D-048-K-<surface>` 7 days after its release (`docs/plans/D-048-retire.md`, D-332);
  6. `D-048-K-kit` last.
- **Every surface row depends on `D-048-F-goal-check`.** Lane packets add it to each row they add.
- **A new route or component** needs its line here (§2-§5) in the same PR (D-167). Ask the CEO with `--report blocked` when no row fits.

## Status
- D-048-F-goal-check: todo; waits for D-048-F-primitives.
- D-048-F-shell-parts: done — `fb98c70a` (Nov 13, D-333 (2) Tier 2 landing). AccountMenu, NotificationBell, BetaNotice and CookieConsent are on goal tokens with behaviour pinned (`client/src/components/shellParts.goal.test.tsx`, 31 assertions; every existing suite kept) and no colour literal left. Current `main` merged at `fb98c70a` with both conflicts resolved keeping both sides: this row's goal-styled menu entries, plus D-057 §0b.8c's `code_required` referrer navigation in `AccountMenu.tsx`. Every required check is green on that exact head (typecheck, unit + component + route tests, production build, e2e journeys). Two calls were never this row's to make and stay reported, not widened: (1) `GoalButton` in the consent banner needs `client/src/components/goal/goalBoundary.test.ts` (`MOVED_SURFACES`, owned by D-048-F-flags / D-048-p3-assistants / D-090-BYOR), and its `primary` variant would also break `GoalLanding.test.tsx`'s document-wide one-primary count, so the banner's actions carry the GoalButton recipe in tokens; (2) the 390px duplicate chrome (GoalShell.tsx renders its own Alerts bell beside the phone slot's menu bell, and the menu element renders twice) lives in GoalShell.tsx / index.css, neither in this row's owns.
- D-048-F-coverage: done — landed `f9ee7ef8` (test) with the catalogue line it found missing (`referrer-home/ShareImpactCard.tsx` on the `pages/ReferrerHome.tsx` row); CI green, no deploy due (scripts + docs only).
- D-048-p3-skippy: review — agent/queue/d048-skippy — 20e997cc3
- D-048-p3-agents: done — landed `157447ab` — the goal body (`pages/goal/assistants/GoalSeekerAgents.tsx`, #563) behind the shared `assistants` surface (flag off), kit page kept as the fallback; `client/src/pages/seekerAgents.test.tsx` pins the switch, every D-141 control and the not-enabled/error/signed-out/offline states. **Not moved:** no captures are delivered and §1.6/§1.7 are not claimed; the capture `owns` amendment rides #777, and the goal-contract and draft-only-copy defects are routed to `D-048-p3-assistants`, which owns `client/src/pages/goal/assistants/**`. **Landing (Oct 29):** the reviewed head `28106b84` carried an independent pass; `main` `5a13c7e3` merged into it with no conflict hunk; the packet was checked against D-225–D-232 and none affects this row; the code landed as `157447ab` through draft PR #778 (`/agents` renders the kit page in production until the `assistants` surface is released).
