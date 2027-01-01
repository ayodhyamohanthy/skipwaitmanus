// Moved-page import boundary (D-167 (3), GOAL_UI_COVERAGE.md section 6.1): a
// page that exports GOAL_PAGE claims to be moved, so nothing it renders may
// pull in components/kit/*, components/ui/* or styles/kit.css. This file lives
// apart from goalBoundary.test.ts, which D-048-F-flags owns.
//
// D-241 (Oct 30) strengthens it: the page's whole runtime import graph inside
// the repository is walked (root aliases @/ and @shared/, relative specifiers,
// index barrels with `export … from` / `export * from`, and dynamic import();
// `import type` / `export type` are not runtime edges). Besides the kit, ui and
// kit-stylesheet ban, a reached module must be goal code (components/goal/**,
// pages/goal/**) or sit on the AUDITED list below, whose kinds are checked
// mechanically. Negative controls prove the five probe shapes D-241 (1)
// reproduced, and the legacy OneTapShareActions, all fail. No waivers: a new
// entry is a reviewed change that states its reason (D-241 (5)).
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, dirname, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

const CLIENT_SRC = join(__dirname, "..");
const REPO_ROOT = join(CLIENT_SRC, "..", "..");
const SHARED_DIR = join(REPO_ROOT, "shared");
const PAGES_DIR = join(CLIENT_SRC, "pages");
const COMPONENTS_DIR = join(CLIENT_SRC, "components");
const BANNED = /components[\\/]kit[\\/]|components[\\/]ui[\\/]|styles[\\/]kit\.css$/;
const GOAL_DIRS = [join(COMPONENTS_DIR, "goal") + sep, join(PAGES_DIR, "goal") + sep];

type AuditKind = "behavior-only" | "goal-styled" | "dual-tone";
type AuditEntry = { file: string; kind: AuditKind; reason: string; goalCallSites?: string[] };

/**
 * The explicit audited list (D-241 (3)), paths relative to client/src. Each kind
 * is checked, never trusted: behavior-only carries no literal className/style;
 * goal-styled uses no arbitrary colour literal and imports no kit, ui or kit
 * stylesheet; dual-tone is admitted only while every reached call site of the
 * named components passes tone="goal".
 */
const AUDITED: AuditEntry[] = [
  { file: "components/location/LocationPicker.tsx", kind: "goal-styled", reason: "LOC-typeahead editable combobox uses existing Goal controls and tokens only" },
  { file: "components/location/useLocationSuggestions.ts", kind: "behavior-only", reason: "LOC-typeahead bounded public lookup, React Query cancellation and debounce without presentation" },
  { file: "components/BetaNotice.tsx", kind: "dual-tone", goalCallSites: ["BetaBadge", "BetaNoticeLine"], reason: "beta badge and notice line; the goal tone uses goal tokens only, the kit tone serves the legacy shell" },
  { file: "components/referrer-home/ReferrerSampleRows.tsx", kind: "goal-styled", reason: "referrer-home sample rows drawn with goal tokens only" },
  { file: "components/refer/ReferralRequestCard.tsx", kind: "goal-styled", reason: "REFER-door-arrival (22 Dec 2026): the referrer door's arrival card, drawn with GoalButton and goal tokens only and mounted only by the moved ReferDoor page" },
  { file: "components/referrer-home/ReferrerRewardBadge.tsx", kind: "goal-styled", reason: "REFERRER-rewards (23 Dec 2026): the referrer's own reward badge and status, drawn with goal tokens only and rendered from the impact summary the home already loaded, so it adds no request" },
  { file: "components/CookieConsent.tsx", kind: "goal-styled", reason: "cookie consent banner styled with goal tokens only" },
  { file: "components/nav/PublicNav.tsx", kind: "goal-styled", reason: "SCORECARD-nav-shell (21 Dec 2026): the one public navigation - brand, the public link row, Pricing and Plans in the phone row and the rest in a Menu disclosure - drawn with goal tokens only and fetch-free (plain anchors, no useAuth, no useQuery, no router state), so a prerendered reading page cannot start a session from its chrome" },
  { file: "components/AccountMenu.tsx", kind: "goal-styled", reason: "the signed-in account menu (Settings, Language, Sign out) drawn with goal tokens only; AppShell already renders it inside GoalShell, and GoalAppShell needs it so people can sign out (P0-goal-shell-sign-out, D-412 (6))" },
  { file: "components/NotificationBell.tsx", kind: "goal-styled", reason: "the account menu's unread-alerts bell, goal tokens only; reached through AccountMenu (P0-goal-shell-sign-out, D-412 (6))" },
  { file: "contexts/ThemeContext.tsx", kind: "behavior-only", reason: "D-048-dark-mode per-device theme provider (sw-theme storage, exact dark-ready route containment); no DOM, className or style literals" },
  { file: "_core/auth.tsx", kind: "behavior-only", reason: "auth hooks; SignInButton is an unstyled wrapper that passes className through" },
  { file: "components/app-states/QuietBoundary.tsx", kind: "behavior-only", reason: "BUG-4817: reports lazy nudge and work-email step-up failures and returns only the caller's children, fallback or null; no markup or styling of its own" },
  { file: "components/DeferredMount.tsx", kind: "behavior-only", reason: "PERF-phone-budget-2500-next (26 Dec 2026): optional shell chrome mounts after the route's first paint; a timer and Suspense only, no markup, className or style literal, reached through GoalShell, GoalAppShell and ShellClaimOffer" },
  { file: "components/auth/DeviceAutoPrompt.tsx", kind: "behavior-only", reason: "D-510 browser-owned saved-account prompt coordinator; renders no UI and no className, reached through _core/auth.tsx" },
  { file: "components/auth/devicePromptStorage.ts", kind: "behavior-only", reason: "D-510 one-attempt-per-visit and 14-day quiet storage keys; no UI, reached through the prompt coordinator" },
  { file: "components/plans/billingApi.ts", kind: "behavior-only", reason: "billing API calls, no UI" },
  { file: "pages/explore/AliasCaption.tsx", kind: "goal-styled", reason: "D-1026 alias caption split out of UniversalSearchResults (PERF-phone-budget-2500-next, 435ba0ceb) so the explore typeahead can show it without pulling the results components and the job-posting place tables into the route graph; one paragraph in goal tokens (text-g-meta text-g-ink-2), no kit or ui import and no colour literal, rendered by the goal discovery answer as well as /explore" },
  { file: "components/plans/format.ts", kind: "behavior-only", reason: "price and date formatting, no UI" },
  { file: "components/plans/planCatalog.ts", kind: "behavior-only", reason: "plan catalogue data, no UI" },
  { file: "components/plans/plansCatalogApi.ts", kind: "behavior-only", reason: "existing Zod-validated catalog query and availability errors, no JSX or className; reused read-only by goal premium (D-048-p3-premium)" },
  { file: "components/plans/BillingHistory.tsx", kind: "goal-styled", reason: "FIRSTVISIT-pricing-consistency (D-219) per-request ledger history: GoalNum and goal tokens only, no kit/ui imports; mounted by the goal /billing page from GET /api/credits/ledger" },
  { file: "components/profile/workItems.ts", kind: "behavior-only", reason: "work-showcase contract (types, WORK_KINDS, workKindLabel, WORK_VISIBILITY_LABELS), no JSX and no className; the goal /profile and /work pages read it read-only (D-048-p3-profile)" },
  { file: "components/profile/profileVisibility.ts", kind: "behavior-only", reason: "the visibility value and its parser extracted from the kit card so the goal pages read the same rules without reaching kit styling; no JSX and no className (D-048-p3-profile, D-319 (4))" },
  { file: "components/referrer-home/referrerData.ts", kind: "behavior-only", reason: "referrer-home data loading, no UI" },
  { file: "components/referrer-home/referrerApi.ts", kind: "behavior-only", reason: "PERF-phone-budget-2500-next (25 Dec 2026, b1328b62c): the referrer REST helpers split out of the referrer-home modules so the shell, inbox, queue and requests graphs stop pulling the referrer-home schemas; no JSX, no className, no kit or ui import, and the goal billing, inbox and trust cards read it for the access and prefetch calls they already made" },
  { file: "components/referrer-home/GoalReferralLinkPanel.tsx", kind: "goal-styled", reason: "D-089.ui referral-link panel, new and goal-native (components/goal primitives, goal tokens only), mounted by the goal /referrer-home aside only while REQUEST_INBOX_LINK_ENABLED is on (D-414 (2))" },
  { file: "components/referrer-home/ReferrerDmKit.tsx", kind: "goal-styled", reason: "DM-KIT-contracts-ui referrer DM snippet & scannable QR code panel, goal tokens only, mounted by GoalReferrerHome only while REFERRER_DM_KIT_ENABLED is on (D-476)" },
  { file: "components/referrer-home/ColleagueInviteCard.tsx", kind: "goal-styled", reason: "FLYWHEEL-colleague-invite company-link card (COLLEAGUE_INVITE_ENABLED = true, shared/colleagueInvite.ts:6; FLYWHEEL-colleague-invite-release row 0251 is done); Goal primitives/tokens only, no reward, contact or private request payload" },
  { file: "components/home/BestBets.tsx", kind: "goal-styled", reason: "MATCH-best-bets best bets component (BEST_BETS_ENABLED = true, shared/bestBets.ts:11; MATCH-best-bets-release row 0874 is done); GoalButton, GoalSkeletonRows and goal tokens only, no kit/ui imports" },
  { file: "components/referrer-home/OpenCandidates.tsx", kind: "goal-styled", reason: "OPEN-referrer-cards (D-425/D-471) anonymous card list (OPEN_TO_REFERRALS_ENABLED = true, shared/openToReferrals.ts:9; OPEN-release row 0297 is done); Goal primitives/tokens only, no kit/ui imports; mounted by the goal /referrer-home while OPEN_TO_REFERRALS_ENABLED is on" },
  { file: "components/referrer-home/OpenCandidateInterest.tsx", kind: "goal-styled", reason: "OPEN-referrer-cards (D-425/D-471) role-tied interest step (OPEN_TO_REFERRALS_ENABLED = true, shared/openToReferrals.ts:9; OPEN-release row 0297 is done); Goal primitives and goal tokens only, no kit/ui imports, one idempotent send" },
  { file: "components/referrer/ReferralPacket.tsx", kind: "goal-styled", reason: "D-456 REFER-packet accepted-view component, mounted by the moved goal conversation; goal tokens and GoalButton only, no kit/ui imports" },
  { file: "components/referrer/InsiderPrepNoteCard.tsx", kind: "goal-styled", reason: "PREP-ui-release (D-476) optional three-bullet interview prep note, mounted by the moved referrer conversation; goal tokens and Goal primitives only, no kit/ui imports" },
  { file: "components/referrer-review/PortalKit.tsx", kind: "goal-styled", reason: "REFER-portal-kit (D-556) copy-all block and honest email line inside the accepted referral packet; GoalButton and goal tokens only, no kit/ui imports, reads only the access-gated packet" },
  { file: "components/trust/NoShowConsequence.tsx", kind: "goal-styled", reason: "D-1141 no-show consequence line: one paragraph of goal tokens, no kit/ui import and no control of its own, mounted by the ask screen and the three accept surfaces" },
  { file: "components/referrer-review/VouchEvidence.tsx", kind: "goal-styled", reason: "VOUCH-ui (D-572) shared referrer evidence section: Goal primitives and goal tokens only, no kit/ui imports; hidden while VOUCH_EVIDENCE_ENABLED is off" },
  { file: "components/referrer-review/reviewReadFailure.ts", kind: "behavior-only", reason: "REFER-review-evidence-net (2 Jan 2027): one plain-words translation for a dropped connection shared by FitPacket, VouchEvidence and Handoff - no JSX, no className, no styling literal and no kit/ui import; reached by the moved conversation and email-review pages through VouchEvidence" },
  { file: "components/ask/EvidenceChoices.tsx", kind: "goal-styled", reason: "VOUCH-ui (D-572) send-step verified employer choices and AI consent: goal tokens only, no kit/ui imports; hidden while VOUCH_EVIDENCE_ENABLED is off" },
  { file: "components/thread/introCallDraft.ts", kind: "goal-styled", reason: "VOUCH-ui (D-572) Suggest a 15-min call draft button built with createElement, goal tokens only, no kit/ui imports; hidden while VOUCH_EVIDENCE_ENABLED is off" },
  { file: "pages/conversation/ChatMoneyGuard.tsx", kind: "goal-styled", reason: "D-490 B4-5 chat money-request notice and sender reminder, mounted by the moved goal conversations and messages page; GoalButton and goal tokens only, no kit/ui imports; CHAT_MONEY_GUARD_ENABLED = true, shared/chatMoneyGuard.ts:3" },
  { file: "components/referrer/VouchChoice.tsx", kind: "goal-styled", reason: "REFER-honest-vouch (D-511) acceptance question: two native radios with goal tokens only, no kit/ui imports; mounted by the moved goal conversation and email-review pages" },
  { file: "components/refer/ReferrerFears.tsx", kind: "goal-styled", reason: "REFER-fears-signin (D-511) work-email step: the two true lines and the five employer-rules marks with goal tokens and native details only, no kit/ui imports; mounted by the moved goal referrer sign-in forms" },
  { file: "components/opportunities/PostRulesGate.tsx", kind: "goal-styled", reason: "RULES-ask (D-517) seeker rules gate: ticks, answers, cost line and Request commit with goal tokens only, no kit/ui imports; mounted by the moved goal /wall and the company door" },
  { file: "components/opportunities/PostRulesReview.tsx", kind: "goal-styled", reason: "RULES-referrer-posts (D-517) poster rules review and rule-named decline choices: GoalNum and goal tokens only, no kit/ui imports; mounted by the moved queue and the moved referrer conversation (D-886)" },
  { file: "components/requests/PreAcceptQuestionPanel.tsx", kind: "goal-styled", reason: "CLARIFY-ui (D-475) pre-accept anonymous 1-question / 1-reply panel: goal tokens only, no kit/ui imports; mounted by the moved queue and both moved conversations (PRE_ACCEPT_QUESTION_ENABLED = true, shared/preAcceptQuestion.ts:7; CLARIFY-release row 0903 is done)" },
  { file: "components/outcomes/OutcomePanel.tsx", kind: "goal-styled", reason: "OUTCOME-ui (D-426) independent private outcome panel: goal tokens and Goal primitives only, no kit/ui imports; mounted by both moved conversations (REFERRAL_OUTCOMES_ENABLED = true, shared/referralOutcomes.ts:4; OUTCOME-tracking done); never a primary black commit" },
  { file: "components/outcome-capture/OutcomeCapturePrompt.tsx", kind: "goal-styled", reason: "OUTCOME-capture-wire (D-558, D-985) timed one-tap outcome prompt: goal tokens only, no kit/ui imports; mounted by both moved conversations after acceptance" },
  { file: "components/referral/ReferralCallPanel.tsx", kind: "goal-styled", reason: "NO-SHOW-call-ui (D-1141, D-1318) call panel: GoalButton, GoalTextInput and goal tokens only, no kit/ui imports; mounted by both moved conversations after acceptance while the no-show ladder is on" },
  { file: "components/outcomes/CompanyOutcomesLine.tsx", kind: "goal-styled", reason: "OUTCOME-ui (D-426) optional company-page self-reported outcome counts line: GoalNum and goal tokens only, no kit/ui imports; mounted by the moved ExploreCompany (REFERRAL_OUTCOMES_ENABLED = true, shared/referralOutcomes.ts:4)" },
  { file: "components/outcomes/outcomesApi.ts", kind: "behavior-only", reason: "OUTCOME-ui (D-426) strict outcome REST calls and shared-contract parsing, no JSX or className" },
  { file: "components/outcomes/outcomeCopy.ts", kind: "behavior-only", reason: "OUTCOME-ui (D-426) outcome value labels and truthful copy constants, no JSX or className" },
  { file: "components/requests/AtsProofBadge.tsx", kind: "goal-styled", reason: "ATS-CONFIRM-backend-ui (D-179, D-475) truthful ATS receipt provenance badge and optional seeker .eml upload: goal tokens only, no kit/ui imports; mounted by the moved conversations only after reported submission (ATS_RECEIPT_PROOF_ENABLED = true, shared/atsReferralProof.ts:7; ATS-CONFIRM-release row 0911 is done)" },
  { file: "components/referrer-review/AtsSubmitCard.tsx", kind: "goal-styled", reason: "ATS-EMPLOYER-ui (D-179, D-553) referrer send card: GoalButton and goal tokens only, no kit/ui imports; mounted by the moved referrer conversation after acceptance (ATS_EMPLOYER_SUBMIT_ENABLED = true, shared/atsEmployerSubmit.ts:11; ATS-EMPLOYER-release row 1036 is done)" },
  { file: "components/requests/AtsSubmitStatus.tsx", kind: "goal-styled", reason: "ATS-EMPLOYER-ui (D-179, D-553) seeker consent and status block: GoalButton and goal tokens only, no kit/ui imports; mounted by the moved seeker conversation after acceptance (ATS_EMPLOYER_SUBMIT_ENABLED = true, shared/atsEmployerSubmit.ts:11; ATS-EMPLOYER-release row 1036 is done)" },
  { file: "components/referrer-home/referralLinkApi.ts", kind: "behavior-only", reason: "D-089.ui referral-link REST calls through referrerData's shared fetch helpers and the shared/requestInboxLink contract, no JSX and no className" },
  { file: "components/employer/employerData.ts", kind: "behavior-only", reason: "employer REST contracts (zod schemas), fetchers and stats helpers, no UI; imported read-only by the goal employer pages (D-048-p3-employer, D-276)" },
  { file: "components/employer/employerPlans.ts", kind: "behavior-only", reason: "employer plan catalogue types and price-formatting helper, no UI; imported read-only by the goal /for-companies page (D-048-p3-for-companies, D-296)" },
  { file: "components/verify/verifyApi.ts", kind: "behavior-only", reason: "work-email verify API calls, no UI" },
  { file: "components/settings/settingsApi.ts", kind: "behavior-only", reason: "settings API fetchers, schemas and error constants, no UI" },
  { file: "components/settings/settingsQueries.ts", kind: "behavior-only", reason: "work-email access query hook, no UI" },
  { file: "components/settings/settingsSections.ts", kind: "behavior-only", reason: "settings section constants, type and parsing helper, no UI" },
  { file: "components/developers/consoleMeta.ts", kind: "behavior-only", reason: "developer console app kinds, scopes and status metadata constants, no UI" },
  { file: "components/developers/consoleRoute.ts", kind: "behavior-only", reason: "developer console view and URL search query parser and serializer, no UI" },
  { file: "components/developers/mcpTools.ts", kind: "behavior-only", reason: "documented MCP tools list, endpoint constant and description pairs, no UI" },
  { file: "components/admin/UnlistedDemandView.tsx", kind: "goal-styled", reason: "D-086 admission queue, read-only, goal tokens only; rendered by the goal /admin overview below its waiting counts (D-328)" },
  { file: "components/admin/DiscoveredCompaniesView.tsx", kind: "goal-styled", reason: "D-423 read-only discovered-company additions list, goal tokens/primitives only; mounted by the goal admin overview only while DISCOVERED_REQUEST_ENABLED is on" },
  { file: "components/admin/GroupPlanReview.tsx", kind: "goal-styled", reason: "GROUP-recovery (D-413 §6.7) admin-only Group Plan recovery review queue: Goal primitives and goal tokens only, no kit/ui imports; mounted by the moved goal /admin/payments page and hidden while its routes are unmounted" },
  { file: "components/admin/adminApi.ts", kind: "behavior-only", reason: "admin REST contracts (zod schemas) and fetchers, no UI; imported read-only by the goal admin pages (D-048-p3-admin, D-284)" },
  { file: "components/admin/reviewCases.ts", kind: "behavior-only", reason: "review-queue case kinds, decisions and status helpers over adminApi types, no UI; imported read-only by the goal admin review page (D-048-p3-admin, D-284)" },
  { file: "components/admin/paymentReviewCopy.ts", kind: "behavior-only", reason: "payment-review copy and formatting helpers (dates, amounts, decision labels), no UI; imported read-only by the goal money pages (D-048-p3-admin-money, packet §3)" },
  { file: "components/thread/threadModel.ts", kind: "behavior-only", reason: "pure thread stage/copy helpers (STAGES, stageOf, credit and pending copy strings), 87 lines, no JSX and no className; imported read-only by the goal conversation page (D-048-p3-conversation)" },
  { file: "components/inbox/inboxThreads.ts", kind: "behavior-only", reason: "inbox data loading and threading model (zod contracts, fetchers, split logic), no UI; the goal inbox imports it read-only for the packet-mandated shared data contract carrying the pre-acceptance privacy invariants (D-048-p3-inbox)" },
  { file: "pages/explore/UniversalSearchResults.tsx", kind: "goal-styled", reason: "SEARCH-universal results (careers-site jobs, presence label, the title as the posting link and Ask for a referral, D-562), goal tokens and GoalButton only; /explore renders it and goal /jobs reuses it when no posted role matches a search (FIX-jobs-catalog-search, issue 1706)" },
  { file: "pages/explore/SearchJobList.tsx", kind: "goal-styled", reason: "SEARCH-universal job rows (D-394/D-562), goal tokens and GoalButton only; shared by UniversalSearchResults and the paged search results (D-639)" },
  { file: "pages/explore/SearchJobsPaged.tsx", kind: "goal-styled", reason: "D-639 numbered pages and Next for a full first page of job-title search results; Goal primitives and goal tokens only; mounted by UniversalSearchResults" },
  { file: "pages/explore/SaveSearchAlertButton.tsx", kind: "goal-styled", reason: "ALERTS-ui \"Alert me to new matching jobs\" offer on job-title results (moved Explore, /jobs); GoalButton and goal tokens only, no kit/ui; renders nothing while ALERTS_DIGEST_ENABLED is off" },
  { file: "components/alerts/savedJobAlertsApi.ts", kind: "behavior-only", reason: "ALERTS-ui saved job-search REST calls parsed with the shared/seekerJobAlerts contract, no JSX and no className" },
  { file: "components/alerts/notifications.ts", kind: "behavior-only", reason: "ALERTS-centre notification contract (zod schemas, category labels and the relative-time formatter) over GET /api/notifications; no JSX and no className, imported read-only by the moved goal pages" },
  { file: "components/alerts/lastSeen.ts", kind: "behavior-only", reason: "ALERTS-centre per-account since-last-look marker (localStorage read and write, never sent to the server, nothing written for a signed-out visitor); no JSX and no className, reached from the goal shell and the alerts screen" },
  { file: "pages/explore/CareersPageLink.tsx", kind: "goal-styled", reason: "SEARCH-careers-site-detect official-careers link on goal company and jobs pages; goal-token link styling only, no kit/ui imports" },
  { file: "pages/jobs/JobDescription.tsx", kind: "goal-styled", reason: "SEARCH-full-description (D-465 (6)): the posting's own text under the summary on the /jobs detail panel, new and goal-native (goal tokens and GoalButton only), behind JOB_FULL_DESCRIPTION_ENABLED (on since SEARCH-full-description-release)" },
  // REFER-door (D-508 (2), D-511): the referrer's door's four parts, new and goal-native
  // (goal components and tokens only, no kit or ui), mounted by pages/ReferDoor.tsx alone.
  { file: "components/refer/PolicyCheck.tsx", kind: "goal-styled", reason: "REFER-door policy question with Yes/Not sure/No, GoalFilterChip and GoalButton only; No withholds the one commit and is told to pass (docs/TRUST.md)" },
  { file: "components/refer/RequestArt.tsx", kind: "goal-styled", reason: "REFER-door drawn request with Accept/Pass, GoalFilterChip and goal tokens only, no invented person, employer or job" },
  { file: "components/refer/MeritArt.tsx", kind: "goal-styled", reason: "REFER-door merit beside spray as two drawn pictures, goal tokens only" },
  { file: "components/refer/ReferDoorBand.tsx", kind: "goal-styled", reason: "REFER-door band: the five shared/employerRulesCopy.ts points word for word behind native details marks, goal tokens only" },
  { file: "pages/jobs/JobsResultsDetail.tsx", kind: "goal-styled", reason: "SEARCH-jobs-results-page (D-432 (4)): the /jobs results list, detail panel and filters, new and goal-native (goal tokens and goal components only), behind JOBS_RESULTS_V2" },
  { file: "pages/jobs/JobsResultsFacts.tsx", kind: "goal-styled", reason: "SEARCH-jobs-results-page (D-432 (4)): the /jobs results list, detail panel and filters, new and goal-native (goal tokens and goal components only), behind JOBS_RESULTS_V2" },
  { file: "pages/jobs/JobsResultsFilters.tsx", kind: "goal-styled", reason: "SEARCH-jobs-results-page (D-432 (4)): the /jobs results list, detail panel and filters, new and goal-native (goal tokens and goal components only), behind JOBS_RESULTS_V2" },
  { file: "pages/jobs/JobsFiltersSheet.tsx", kind: "goal-styled", reason: "PERF-jobs-filters-sheet (29 Dec 2026): the phone filter sheet split out of JobsResultsFilters so its Radix dialog loads on tap rather than with the catalogue, while the catalogue keeps a plain Filters button; GoalButton and goal tokens only, no kit or ui import and no colour literal, mounted only by the audited JobsResultsFilters" },
  { file: "pages/jobs/JobsResultsList.tsx", kind: "goal-styled", reason: "SEARCH-jobs-results-page (D-432 (4)): the /jobs results list, detail panel and filters, new and goal-native (goal tokens and goal components only), behind JOBS_RESULTS_V2" },
  { file: "pages/jobs/JobsResultsPagination.tsx", kind: "goal-styled", reason: "JOBS-numbered-pages (D-612): numbered /jobs page links and Previous/Next, new and goal-native (GoalButton and goal tokens only), mounted only by JobsResultsPage" },
  { file: "pages/explore/CompanyPresence.tsx", kind: "goal-styled", reason: "JOBS-page-referrer-invite (D-439, D-064): the existing honest presence line, no-referrer explainer and share prompt use GoalShareButton and goal tokens only, no kit/ui imports; mounted by the moved /jobs detail panel for a company with no referrer" },
  { file: "components/refer/ReferrerVerifyLink.tsx", kind: "goal-styled", reason: "JOBS-page-referrer-invite (D-439, D-064): the existing referrer-aware employee invitation uses GoalWorkEmailStepUp and goal tokens only, no kit/ui imports; mounted by the moved /jobs detail panel" },
  { file: "components/requests/OpenToReferralsPrompt.tsx", kind: "goal-styled", reason: "OPEN-seeker-optin (D-425, D-471): the opt-in prompt, editor, ceiling preview and revocation, new and goal-native (Goal primitives and goal tokens only), mounted by the moved composer sent state and the goal settings PrivacySection (OPEN_TO_REFERRALS_ENABLED = true, shared/openToReferrals.ts:9; OPEN-release row 0297 is done)" },
  { file: "components/requests/OpenToReferralsCountries.ts", kind: "behavior-only", reason: "OPEN-seeker-optin ISO country codes and display names, no JSX and no className; read by the goal-styled opt-in editor" },
  { file: "components/requests/OpenToReferralsModel.ts", kind: "behavior-only", reason: "OPEN-seeker-optin preview completeness and selection body helpers over the shared contract, no JSX and no className" },
  // REFERRER-why-bonus (D-055, D-099, D-374): the employer bonus fact and private tracker, reached only by the moved goal /referrer-home and /referrer-setup pages.
  { file: "components/bonus/referrerBonus.tsx", kind: "goal-styled", reason: "REFERRER-why-bonus employer bonus fact and private referrer tracker using GoalButton, GoalNum, useOnlineStatus and goal tokens only, no kit/ui imports; mounted by the moved GoalReferrerSetup and GoalReferrerHome while VITE_BONUS_PAGES is on" },
  // MOBILE-install-everyone (D-488): the phone install bar's shared sheet and menu hook,
  // reached through GoalMoreMenu's phone "Add to home screen" item.
  { file: "components/install/InstallPrompt.tsx", kind: "goal-styled", reason: "MOBILE-install-everyone (D-488) shared install sheet: GoalSheet, GoalButton and goal tokens only, no kit/ui imports; reached through GoalMoreMenu" },
  { file: "components/install/InstallMenuOffer.ts", kind: "behavior-only", reason: "MOBILE-install-everyone (D-488) phone menu availability and activation hook, no JSX or className" },
  { file: "components/install/installSupport.ts", kind: "behavior-only", reason: "MOBILE-install-everyone (D-488) phone and browser checks, beforeinstallprompt capture and fail-closed install memory, no JSX or className" },
  { file: "components/install/installCopy.ts", kind: "behavior-only", reason: "I18N-install-locale (28 Dec 2026): the install bar and sheet copy for en, es and pt-BR, keyed through the same route-locale hook the consent banner reads; string maps and one hook, no JSX, className or style literal, reached through the audited InstallBar and InstallPrompt" },
  // PUSH-web (D-427/D-435/D-489): the goal Settings device row and success-moment offer,
  // mounted only by the moved goal NotificationsSection (goal settings) and main.tsx.
  { file: "components/push/WebPushControls.tsx", kind: "goal-styled", reason: "PUSH-web (D-427/D-435/D-489) Settings device push row, quiet hours and success-moment offer; goal tokens and settingsParts only, no kit/ui imports; mounted only by the moved goal NotificationsSection" },
  // GIVING-card (D-557): the opt-in public giving card, owner settings, public fetch and LinkedIn
  // line; goal primitives and goal tokens only, no kit/ui imports; mounted by the moved link,
  // profile, conversation and referrer-impact pages.
  { file: "components/giving-card/index.ts", kind: "behavior-only", reason: "GIVING-card barrel exports only, no JSX or className" },
  { file: "components/giving-card/GivingCard.tsx", kind: "goal-styled", reason: "GIVING-card public card: goal tokens only, every count labelled verified or reported, never ranked" },
  { file: "components/giving-card/GivingCardPublic.tsx", kind: "goal-styled", reason: "GIVING-card read-only public fetch and beside-name wrapper: GoalButton and goal tokens only, no kit/ui imports" },
  { file: "components/giving-card/GivingCardSettings.tsx", kind: "goal-styled", reason: "GIVING-card owner opt-in controls and preview: Goal primitives and goal tokens only, no kit/ui imports" },
  { file: "components/giving-card/GivingCardShareLine.tsx", kind: "goal-styled", reason: "GIVING-card LinkedIn share line and copy action: GoalButton and goal tokens only, no kit/ui imports" },
  // WALL-refer-from-careers (D-568): the referrer's "Roles you refer for" panel on the goal setup and home.
  { file: "components/wall-picks/WallCareersPicksPanel.tsx", kind: "goal-styled", reason: "WALL-refer-from-careers (D-568) verified employer catalog job ticks and untick controls; Goal primitives and goal tokens only, no kit/ui imports; mounted by the goal referrer setup and home" },
  { file: "components/wall-picks/WallPolicyGate.tsx", kind: "goal-styled", reason: "WALL-refer-from-careers (D-568) /refer employer-policy step before the first tick; GoalFilterChip and goal tokens only, no kit/ui imports" },
  { file: "components/wall-picks/WallCareerJobRow.tsx", kind: "goal-styled", reason: "WALL-refer-from-careers (D-568) one catalog job row with its native tick checkbox; goal tokens only, no kit/ui imports" },
  { file: "components/wall-picks/wallPicksApi.ts", kind: "behavior-only", reason: "WALL-refer-from-careers (D-568) strict REST calls parsed with shared/wallCareersPicks, no JSX or className" },
  // D-057-referrer-continuity.ui: private record and continuity controls behind the two on switches (REFERRER_CONTINUITY_ENABLED and REFERRER_EMPLOYMENT_CHANGE_ENABLED "true" in wrangler.jsonc:131-132).
  { file: "components/continuity/PrivateReferrerHistory.tsx", kind: "goal-styled", reason: "D-057 private aggregate history: GoalButton and goal tokens only, no kit/ui imports" },
  { file: "components/continuity/PersonalLoginSheet.tsx", kind: "goal-styled", reason: "D-057 personal-login sheet: Goal primitives and goal tokens only, no kit/ui imports" },
  { file: "components/continuity/EmploymentSheet.tsx", kind: "goal-styled", reason: "D-057 employment/gap sheet: Goal primitives and goal tokens only, no kit/ui imports" },
  { file: "components/continuity/ReferrerContinuityPanel.tsx", kind: "goal-styled", reason: "D-057 settings continuity block: GoalButton and goal tokens only, no kit/ui imports" },
  { file: "components/continuity/LinkPersonalPassword.tsx", kind: "goal-styled", reason: "D-057 purpose-bound password setter: Goal primitives and goal tokens only, no kit/ui imports" },
  // D-057-referrer-continuity.find: Find/discovery personal-login nudge behind the on switch (REFERRER_CONTINUITY_ENABLED "true" in wrangler.jsonc:131).
  { file: "components/continuity/ReferrerFindNudge.tsx", kind: "goal-styled", reason: "D-057-referrer-continuity.find Find/discovery personal-login nudge: GoalButton, useOnlineStatus and goal tokens only, no kit/ui imports; mounted by GoalAppShell and DiscoveryFrame" },
  // RSEARCH-seeker-ui (D-460/D-475): the seeker's find-me opt-in, exclusions and interests list,
  // new and goal-native, mounted only by the moved goal settings PrivacySection while the switch is on (REFERRER_SEARCH_ENABLED = true, shared/clientRouteFlags.ts:11).
  { file: "components/offers/referrerSearchApi.ts", kind: "behavior-only", reason: "RSEARCH-seeker-ui strict REST calls parsed with shared/referrerSearch, no JSX or className" },
  { file: "components/offers/referrerSearchModel.ts", kind: "behavior-only", reason: "RSEARCH-seeker-ui pure profile draft and snapshot model, no JSX or className" },
  { file: "components/offers/FindMeOptIn.tsx", kind: "goal-styled", reason: "RSEARCH-seeker-ui seeker opt-in, approved snapshot and exclusions: Goal primitives and goal tokens only, no kit/ui imports; mounted by FindMeToggle in goal settings" },
  { file: "components/offers/FindMeInterests.tsx", kind: "goal-styled", reason: "RSEARCH-seeker-ui anonymous interests list with quote and resume choice: Goal primitives and goal tokens only, no kit/ui imports; mounted by FindMeToggle in goal settings" },
  // WALL-front (D-568 (3)(d), D-569): the public wall's filters and live referral drives.
  { file: "components/wall-front/wallFront.ts", kind: "behavior-only", reason: "WALL-front (D-568) public wall contracts, filters, JSON-LD and read helpers, no JSX or className" },
  { file: "components/wall-front/WallFilterBar.tsx", kind: "goal-styled", reason: "WALL-front (D-568) company, role and location filters; GoalField, GoalTextInput and GoalButton with goal tokens only, no kit/ui imports; mounted only by the moved goal /wall" },
  { file: "components/wall-front/WallDrivesSection.tsx", kind: "goal-styled", reason: "WALL-front (D-568/D-569) live referral drive cards linking to /drive/:driveSlug; GoalButton, GoalVerifiedMark and goal tokens only, no kit/ui imports; mounted only by the moved goal /wall" },
  // PERF-phone-budget-2500 (issue 2239): the install switch and the boot-time beforeinstallprompt
  // capture, reached through the audited install prompt and installSupport; no presentation of their own.
  { file: "components/install/installFlags.ts", kind: "behavior-only", reason: "PERF-phone-budget-2500 MOBILE_INSTALL_PROMPT constant, no JSX or className; reached through the install prompt" },
  { file: "components/install/installCapture.ts", kind: "behavior-only", reason: "PERF-phone-budget-2500 beforeinstallprompt capture attached at boot, no JSX or className; reached through installSupport" },
  // PERF-phone-budget-2500-next (667120a45): optional shell chrome mounts a moment after first paint so its
  // chunks do not take bandwidth from the route graph; renders only the caller's children, no presentation.
];

type Read = (file: string) => string | null;
const readDisk: Read = file => (existsSync(file) && statSync(file).isFile() ? readFileSync(file, "utf8") : null);
const overlay = (files: Record<string, string>): Read => file => (file in files ? files[file] : readDisk(file));

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) { if (entry !== "node_modules") yield* walk(path); }
    else if (/\.tsx?$/.test(entry)) yield path;
  }
}

/** The original specifier scan, kept for the original kit/ui/kit.css assertion. */
function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  for (const match of source.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) specs.push(match[1]);
  return specs;
}

/** Runtime import edges: static imports, side-effect imports, re-exports and dynamic import(); type-only imports are not edges. */
function runtimeSpecifiers(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const specs: string[] = [];
  for (const m of code.matchAll(/(?:^|[;\n}])\s*import\s+(type\s+)?[\w*{}\s,$]*?\s*from\s*["']([^"']+)["']/g)) if (!m[1]) specs.push(m[2]);
  for (const m of code.matchAll(/(?:^|[;\n}])\s*import\s*["']([^"']+)["']/g)) specs.push(m[1]);
  for (const m of code.matchAll(/(?:^|[;\n}])\s*export\s+(type\s+)?(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s*from\s*["']([^"']+)["']/g)) if (!m[1]) specs.push(m[2]);
  for (const m of code.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) specs.push(m[1]);
  return specs;
}

function resolveSpecifier(spec: string, fromFile: string, read: Read = readDisk): string | null {
  let base: string | null = null;
  if (spec.startsWith("@/")) base = join(CLIENT_SRC, spec.slice(2));
  else if (spec.startsWith("@shared/")) base = join(SHARED_DIR, spec.slice(8));
  else if (spec.startsWith(".")) base = resolve(dirname(fromFile), spec);
  else return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (read(candidate) !== null) return candidate;
  }
  return null;
}

const rel = (file: string) => relative(CLIENT_SRC, file).split(sep).join("/");
const inGoal = (file: string) => GOAL_DIRS.some(dir => file.startsWith(dir));
const needsAudit = (file: string) => !inGoal(file) && ((file.endsWith(".tsx") && file.startsWith(CLIENT_SRC + sep)) || file.startsWith(COMPONENTS_DIR + sep));

const LITERAL_STYLING = /className\s*=\s*(?:["'`]|\{\s*["'`]|\{\s*(?:cn|clsx|cx)\()|style\s*=\s*\{\{/;
/** Legacy kit oklch token utilities (`--primary`, `--border`, `--muted-foreground`, …) — never goal tokens. */
const LEGACY_TOKEN_CLASS = /\b(?:bg|text|border|ring|fill|stroke|from|to|via|decoration|outline|divide|placeholder|caret|accent)-(?:primary|secondary|accent|muted(?:-foreground)?|border|ring|background|foreground|card|popover|destructive|input)\b/;
const COLOUR_LITERAL = /\[#[0-9a-fA-F]{3,8}\]/;

/** A list entry's own mechanical check (D-241 (3)); returns the reason it fails, or null. */
function kindFailure(entry: AuditEntry, source: string | null, reached: Map<string, string>): string | null {
  if (source === null) return "listed file does not exist";
  if (importSpecifiers(source).some(spec => BANNED.test(spec))) return "imports kit, ui or the kit stylesheet";
  if (entry.kind === "behavior-only" && LITERAL_STYLING.test(source)) return "behavior-only module carries a literal className or style";
  if (entry.kind === "goal-styled" && COLOUR_LITERAL.test(source)) return "goal-styled module uses an arbitrary colour literal";
  // F1 (D-319 (3)/(6)): `goal-styled` means goal tokens only. The mechanical colour check alone let a kit card through
  // because its legacy oklch token classes (`border-primary`, `bg-primary/5`, `text-muted-foreground`) carry no hex
  // literal, which would state something untrue to get a green.
  if (entry.kind === "goal-styled" && LEGACY_TOKEN_CLASS.test(source)) return "goal-styled module uses legacy kit token classes, not goal tokens";
  if (entry.kind === "dual-tone") {
    if (!entry.goalCallSites?.length) return "dual-tone entry names no components";
    for (const [file, text] of reached) {
      for (const name of entry.goalCallSites) {
        for (const call of text.matchAll(new RegExp(`<${name}\\b([^>]*)>`, "g"))) {
          if (!/\btone=["']goal["']/.test(call[1])) return `${rel(file)} renders <${name}> without tone="goal"`;
        }
      }
    }
  }
  return null;
}

/** Walk one goal page's runtime graph and list every boundary offence. */
function goalPageOffenders(page: string, read: Read = readDisk): string[] {
  const reached = new Map<string, string>();
  const offenders: string[] = [];
  const queue = [page];
  while (queue.length) {
    const file = queue.shift()!;
    if (reached.has(file)) continue;
    const source = read(file);
    if (source === null) continue;
    reached.set(file, source);
    if (file.endsWith(".css")) continue;
    for (const spec of runtimeSpecifiers(source)) {
      const resolved = resolveSpecifier(spec, file, read);
      if (BANNED.test(resolved ?? spec)) { offenders.push(`${rel(file)} -> ${spec}`); continue; }
      if (resolved && (resolved.startsWith(CLIENT_SRC + sep) || resolved.startsWith(SHARED_DIR + sep))) queue.push(resolved);
    }
  }
  for (const file of reached.keys()) {
    if (file === page) continue;
    const name = rel(file);
    const entry = AUDITED.find(item => item.file === name);
    if (file.endsWith(".css")) { if (!entry) offenders.push(`${rel(page)} reaches unaudited stylesheet ${name}`); continue; }
    if (!needsAudit(file)) continue;
    if (!entry) { offenders.push(`${rel(page)} reaches ${name}, which is neither goal code nor on the audited list`); continue; }
    const failure = kindFailure(entry, reached.get(file)!, reached);
    if (failure) offenders.push(`${name} (${entry.kind}): ${failure}`);
  }
  return offenders;
}

function goalPages(): string[] {
  const pages: string[] = [];
  for (const file of walk(PAGES_DIR)) {
    if (/\.test\.tsx?$/.test(file)) continue;
    if (/export\s+const\s+GOAL_PAGE\b/.test(readFileSync(file, "utf8"))) pages.push(file);
  }
  return pages.sort();
}

describe("moved-page import boundary", () => {
  it("no page exporting GOAL_PAGE (or its direct components) imports the kit", () => {
    const movedPages = goalPages();
    const offenders: string[] = [];
    for (const page of movedPages) {
      const sources = new Map<string, string>([[page, readFileSync(page, "utf8")]]);
      // Runtime edges only: a type-only import renders nothing, so it can neither
      // pull the kit into a goal page nor make its module a direct component.
      // The D-241 walker below already treats `import type` as a non-edge.
      for (const spec of runtimeSpecifiers(sources.get(page)!)) {
        const resolved = resolveSpecifier(spec, page);
        if (resolved && resolved.startsWith(COMPONENTS_DIR) && !sources.has(resolved)) {
          sources.set(resolved, readFileSync(resolved, "utf8"));
        }
      }
      for (const [file, source] of sources) {
        for (const spec of runtimeSpecifiers(source)) {
          const resolved = resolveSpecifier(spec, file);
          const probe = resolved ?? spec;
          if (BANNED.test(probe)) offenders.push(`${relative(CLIENT_SRC, file)} -> ${spec}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  // D-241 (3): the same ban over each page's whole runtime graph, plus the audited list.
  it("finds the goal pages", () => {
    expect(goalPages().length).toBeGreaterThan(0);
  });

  it.each(goalPages().map(page => [rel(page), page]))("%s reaches no kit, ui, kit stylesheet or unaudited module through any import path", (_name, page) => {
    expect(goalPageOffenders(page)).toEqual([]);
  });

  it("every audited entry exists, is not goal code, and passes its kind's check on its own", () => {
    const failures = AUDITED.flatMap(entry => {
      const file = join(CLIENT_SRC, entry.file);
      const source = readDisk(file);
      const failure = inGoal(file) ? "goal code needs no entry" : kindFailure(entry, source, new Map(source === null ? [] : [[file, source]]));
      return failure ? [`${entry.file}: ${failure}`] : [];
    });
    expect(failures).toEqual([]);
    expect(new Set(AUDITED.map(entry => entry.file)).size).toBe(AUDITED.length);
    expect(AUDITED.every(entry => entry.reason.trim().length > 0)).toBe(true);
  });
});

// D-241 (4): negative controls on fixture graphs this test builds in memory
// (over the real tree, never by editing a real component). Each must fail.
describe("moved-page import boundary: negative controls", () => {
  const at = (path: string) => join(CLIENT_SRC, path);
  const PAGE = at("pages/goal/__probe__/ProbePage.tsx");
  const page = (imports: string) => `${imports}\nexport const GOAL_PAGE = { goalLine: "Probe." } as const;\nexport default function ProbePage() { return null; }\n`;
  const offendersFor = (files: Record<string, string>) => goalPageOffenders(PAGE, overlay(files));

  it("probe 1: a ui import inside a page-local relative module fails", () => {
    const offenders = offendersFor({
      [PAGE]: page(`import { Frame } from "./Frame";`),
      [at("pages/goal/__probe__/Frame.tsx")]: `import { Button } from "@/components/ui/button";\nexport function Frame() { return null; }\n`,
    });
    expect(offenders).toContain("pages/goal/__probe__/Frame.tsx -> @/components/ui/button");
  });

  it("probe 2: a relative ../components/kit import inside a page-local module fails", () => {
    const offenders = offendersFor({
      [PAGE]: page(`import { Frame } from "./Frame";`),
      [at("pages/goal/__probe__/Frame.tsx")]: `import { Button } from "../../../components/kit/button";\nexport function Frame() { return null; }\n`,
    });
    expect(offenders).toContain("pages/goal/__probe__/Frame.tsx -> ../../../components/kit/button");
  });

  it("probe 3: a transitive ui import (page -> share -> component -> ui) fails", () => {
    const offenders = offendersFor({
      [PAGE]: page(`import { Share } from "@/components/__probe__/Share";`),
      [at("components/__probe__/Share.tsx")]: `import { Inner } from "./Inner";\nexport function Share() { return null; }\n`,
      [at("components/__probe__/Inner.tsx")]: `import { Button } from "@/components/ui/button";\nexport function Inner() { return null; }\n`,
    });
    expect(offenders).toContain("components/__probe__/Inner.tsx -> @/components/ui/button");
  });

  it("probe 4: a root-alias kit import two levels down fails", () => {
    const offenders = offendersFor({
      [PAGE]: page(`import { Share } from "@/components/__probe__/Share";`),
      [at("components/__probe__/Share.tsx")]: `import { Mid } from "@/components/__probe__/Mid";\nexport function Share() { return null; }\n`,
      [at("components/__probe__/Mid.tsx")]: `import { Button } from "@/components/kit/button";\nexport function Mid() { return null; }\n`,
    });
    expect(offenders).toContain("components/__probe__/Mid.tsx -> @/components/kit/button");
  });

  it("probe 5: a barrel re-export of a module importing the kit fails (export * and export { } from)", () => {
    for (const reexport of [`export * from "./Mod";`, `export { Mod } from "./Mod";`]) {
      const offenders = offendersFor({
        [PAGE]: page(`import { Mod } from "@/components/__probe__";`),
        [at("components/__probe__/index.ts")]: `${reexport}\n`,
        [at("components/__probe__/Mod.tsx")]: `import { Button } from "@/components/kit/button";\nexport function Mod() { return null; }\n`,
      });
      expect(offenders).toContain("components/__probe__/Mod.tsx -> @/components/kit/button");
    }
  });

  it("a dynamic import() of a ui module fails", () => {
    const offenders = offendersFor({ [PAGE]: page(`const Lazy = () => import("@/components/ui/button");`) });
    expect(offenders).toContain("pages/goal/__probe__/ProbePage.tsx -> @/components/ui/button");
  });

  it("the legacy share OneTapShareActions fails when a goal page reaches it (directly or through ZeroActivityShareCard)", () => {
    expect(AUDITED.some(entry => /OneTapShareActions|ZeroActivityShareCard/.test(entry.file))).toBe(false);
    for (const spec of ["@/components/OneTapShareActions", "@/components/ZeroActivityShareCard"]) {
      const offenders = offendersFor({ [PAGE]: page(`import { X } from "${spec}";`) });
      expect(offenders.some(line => line.includes("components/OneTapShareActions.tsx"))).toBe(true);
    }
  });

  it("the kit SettingsNav fails when a goal page reaches it", () => {
    expect(AUDITED.some(entry => /SettingsNav/.test(entry.file))).toBe(false);
    const offenders = offendersFor({ [PAGE]: page(`import { SettingsNav } from "@/components/settings/SettingsNav";`) });
    expect(offenders.some(line => line.includes("components/settings/SettingsNav.tsx"))).toBe(true);
  });

  it("an unaudited legacy-styled component fails even with no kit import, and a listed module failing its kind fails", () => {
    const legacy = offendersFor({
      [PAGE]: page(`import { Old } from "@/components/__probe__/Old";`),
      [at("components/__probe__/Old.tsx")]: `export function Old() { return <div className="border-[#e5e5e5]" />; }\n`,
    });
    expect(legacy.some(line => line.includes("components/__probe__/Old.tsx"))).toBe(true);
    const mislabelled = offendersFor({
      [PAGE]: page(`import { verify } from "@/components/verify/verifyApi";`),
      [at("components/verify/verifyApi.ts")]: `export const verify = () => null;\nexport const Bad = () => <p style={{ color: "red" }} />;\n`,
    });
    expect(mislabelled.some(line => line.startsWith("components/verify/verifyApi.ts (behavior-only)"))).toBe(true);
  });

  it("a dual-tone module reached through a kit-tone call site fails", () => {
    const offenders = offendersFor({ [PAGE]: page(`import { BetaNoticeLine } from "@/components/BetaNotice";\nexport const Line = () => <BetaNoticeLine tone="kit" />;`) });
    expect(offenders.some(line => line.startsWith("components/BetaNotice.tsx (dual-tone)"))).toBe(true);
  });

  it("type-only imports are not runtime edges", () => {
    const offenders = offendersFor({ [PAGE]: page(`import type { ButtonProps } from "@/components/ui/button";\nexport type { Row } from "@/components/OneTapShareActions";`) });
    expect(offenders).toEqual([]);
  });
});
