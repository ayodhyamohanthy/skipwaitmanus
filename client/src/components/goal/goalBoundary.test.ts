// Phase-2/3 boundary: live files may not import components/goal until their
// surface migrates. Goal-native surfaces are allowlisted here as they land
// (Landing, D-120; sign-in), phase-3 waves add each moved surface to
// MOVED_SURFACES (W0 is the shell), and the token block sits exactly once,
// appended after the previous last rule of index.css (§6b).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const CLIENT_SRC = join(__dirname, "..", "..");
const ALLOWLIST = /components[\\/]goal[\\/]|pages[\\/]goal[\\/]|pages[\\/]ComponentShowcase\.tsx$|pages[\\/]GoalLanding\.tsx$|pages[\\/]GoalLandingV9\.tsx$|pages[\\/]GoalSignIn\.tsx$|test[\\/]goalShellHarness\.tsx$|test[\\/]goalPageContract\.ts$|\.test\.tsx?$/;

// Phase-3 waves that have landed, one entry per moved surface.
const MOVED_SURFACES = new Set(["components/AppShell.tsx", "pages/MyRequests.tsx", "pages/AskInviteLink.tsx", "components/requests/AskInviteSheet.tsx", "pages/Explore.tsx", "pages/explore/AskDrawer.tsx", "pages/explore/CompanyJobs.tsx", "pages/explore/ReasonsCoach.tsx", "pages/MyCompanyInbox.tsx", "pages/ExploreCompany.tsx", "pages/explore/useAskComposer.tsx", "pages/Ask.tsx", "pages/conversation/SeekerConversation.tsx", "pages/conversation/ReferrerConversation.tsx", "components/requests/askView.ts", "components/ask/PinnedWorkPicker.tsx", "components/demand/CompanyDemandLine.tsx", "components/demand/CompanyDemandList.tsx", "components/AccountMenu.tsx"]); // W0: the app shell; W1: My asks, referral queue, then Find a referral (page + drawer); task 13: the pinned-work picker, new and goal-native (rendered only by the migrated composer and its drawer) // W0: the app shell; W1: My asks, then Find a referral (page + drawer) // D-326: the demand line and list, new and goal-native (rendered only by D-086.mount on the already-moved Explore pages) // D-333 / D-093.menu: the moved account menu now imports the goal language picker.
// PITCH-ui (D-476, D-477): new goal-native pitch builder, mounted only by the moved AskDrawer and Ask pages; PITCH_BUILDER_ENABLED = true (shared/pitchBuilder.ts:4).
MOVED_SURFACES.add("components/ask/PitchBuilder.tsx");
// PREP-ui-release (D-476): the optional three-bullet interview prep note, new and goal-native, mounted only by the moved referrer conversation.
MOVED_SURFACES.add("components/referrer/InsiderPrepNoteCard.tsx");
// D-193: new goal-native consent control, mounted only by the moved MyRequests page.
MOVED_SURFACES.add("components/requests/ReconfirmRequest.tsx");
// D-332: retained request states use goal primitives, mounted only by the moved GoalLanded page.
MOVED_SURFACES.add("components/requests/RequestStates.tsx");
// D-332: the privacy policy's account-controls link uses GoalButton; legal text and destination are unchanged.
MOVED_SURFACES.add("pages/TrustPrivacy.tsx");
// D-332: retained checkout recovery uses Goal primitives under D-048-K-kit-plans-legacy.
MOVED_SURFACES.add("components/plans/PendingCheckoutReturn.tsx");
// D-332/D-580: the retired legacy /plans body and its parts use Goal primitives under D-048-K-kit-plans-legacy.
MOVED_SURFACES.add("pages/Plans.tsx");
MOVED_SURFACES.add("components/plans/PlanCards.tsx");
MOVED_SURFACES.add("components/plans/PlansCredits.tsx");
MOVED_SURFACES.add("components/plans/PlansKitSections.tsx");
MOVED_SURFACES.add("components/plans/PlansReference.tsx");
MOVED_SURFACES.add("components/SeekerSignIn.tsx");
MOVED_SURFACES.add("components/seeker-sign-in/PasswordForm.tsx");
MOVED_SURFACES.add("components/seeker-sign-in/CheckEmailStep.tsx");
// P0 (Nov 24): the job-link line draws a mismatch with the crimson GoalFieldError; it is rendered only by the moved
// AskDrawer and Ask pages.
MOVED_SURFACES.add("pages/explore/JobLinkFromPosting.tsx");
// D-099 slice A (D-374): the report form is new and goal-native, rendered only by the moved ExploreCompany fact line.
MOVED_SURFACES.add("components/bonus/ReportBonusFigure.tsx");
MOVED_SURFACES.add("pages/explore/CompanyBonusLine.tsx");
// REFERRER-why-bonus (D-055, D-099, D-374): the employer bonus fact and private referrer tracker, new and
// goal-native, mounted only by the moved goal /referrer-setup and /referrer-home while VITE_BONUS_PAGES is on.
MOVED_SURFACES.add("components/bonus/referrerBonus.tsx");
// D-394 (SEARCH-universal): the one-box results (a resolved posting and careers-site jobs), new and goal-native,
// rendered only by the already-moved Explore page.
MOVED_SURFACES.add("pages/explore/UniversalSearchResults.tsx");
// D-639: the search results' paged job list and its row list, new and goal-native, mounted only by the moved Explore page.
MOVED_SURFACES.add("pages/explore/SearchJobList.tsx");
MOVED_SURFACES.add("pages/explore/SearchJobsPaged.tsx");
// MOBILE-both-prompt (D-414): the "Where do you work now?" sheet, new and goal-native, mounted only by the moved
// composer (useAskComposer) in its sent state on the moved AskDrawer and Ask pages; switch BOTH_ROLES_PROMPT on (D-538).
MOVED_SURFACES.add("components/requests/BothRolesSheet.tsx");
// SEEKER-wait-ui (D-438): the answer-time context paragraph, new and goal-native, mounted only by the moved AskDrawer,
// Ask and MyRequests pages; COMPANY_RESPONSE_TIME_ENABLED = true (shared/companyResponseTime.ts:5).
MOVED_SURFACES.add("components/requests/CompanyResponseTime.tsx");
// D-089.ui (D-414 (2)): the referral-link panel, new and goal-native, mounted only by the goal /referrer-home aside
// while REQUEST_INBOX_LINK_ENABLED is on.
MOVED_SURFACES.add("components/referrer-home/GoalReferralLinkPanel.tsx");
MOVED_SURFACES.add("components/referrer-home/ColleagueInviteCard.tsx");
// JOBS-index-seed-boards / company import (D-607 lane): the admin import page is new and goal-native, mounted only
// by the admin route, and it reads the plan from the import API rather than any kit surface.
MOVED_SURFACES.add("pages/AdminCompanyImport.tsx");
// OPEN-referrer-cards (D-425/D-471): the anonymous cards and role-tied interest step, new and goal-native,
// mounted only by the goal /referrer-home while OPEN_TO_REFERRALS_ENABLED is on (shared/openToReferrals.ts:9 = true).
MOVED_SURFACES.add("components/referrer-home/OpenCandidates.tsx");
MOVED_SURFACES.add("components/referrer-home/OpenCandidateInterest.tsx");
// MOBILE-device-native (D-435 (3)): the Android share target, new and goal-native (behind MOBILE_DEVICE_NATIVE).
MOVED_SURFACES.add("pages/ShareTarget.tsx");
// MOBILE-install (D-435 (2)): the one-time install sheet, new and goal-native (behind MOBILE_INSTALL_PROMPT).
MOVED_SURFACES.add("components/install/InstallPrompt.tsx");
// ALERTS-ui (D-455, D-475): saved job searches on /alerts and the "Alert me" offer on job-title results, new and goal-native,
// mounted only by the goal /alerts page and the moved Explore and /jobs results; ALERTS_DIGEST_ENABLED = true (shared/seekerJobAlerts.ts:7).
MOVED_SURFACES.add("components/alerts/SavedJobAlerts.tsx");
MOVED_SURFACES.add("pages/explore/SaveSearchAlertButton.tsx");
// SEARCH-worldwide-company-jobs (D-423/D-424): a worldwide company's careers-board jobs with filters, new and
// goal-native, rendered only by the already-moved Explore page while DISCOVERED_JOBS_ENABLED is on.
MOVED_SURFACES.add("pages/explore/DiscoveredCompanyJobs.tsx");
// SEEKER-meanwhile (D-456): new goal-native suggestions, mounted only by the already-moved CompanyJobs;
// MEANWHILE_ENABLED on since D-538 (rollback: false).
MOVED_SURFACES.add("pages/explore/MeanwhileCompanies.tsx");
// SEARCH-jobs-results-page (D-432 (4)): the /jobs results page and its parts, new and goal-native (behind JOBS_RESULTS_V2).
MOVED_SURFACES.add("pages/jobs/JobsResultsPage.tsx");
MOVED_SURFACES.add("pages/jobs/JobsResultsDetail.tsx");
// SEARCH-full-description (D-465 (6)): the description block, new and goal-native, mounted only by JobsResultsDetail;
// JOB_FULL_DESCRIPTION_ENABLED is on (shared/jobDescription.ts:6).
MOVED_SURFACES.add("pages/jobs/JobDescription.tsx");
MOVED_SURFACES.add("pages/jobs/JobsResultsFacts.tsx");
MOVED_SURFACES.add("pages/jobs/JobsResultsFilters.tsx");
// PERF-jobs-filters-sheet (29 Dec 2026): the phone filter sheet, split out of JobsResultsFilters so its Radix dialog
// loads when the sheet is tapped instead of with the catalogue; GoalButton and goal tokens only, mounted only by the
// moved JobsResultsFilters behind its own dynamic import.
MOVED_SURFACES.add("pages/jobs/JobsFiltersSheet.tsx");
MOVED_SURFACES.add("pages/jobs/JobsResultsList.tsx");
// JOBS-numbered-pages (D-612): numbered /jobs page links, new and goal-native (GoalButton and goal tokens only),
// mounted only by the moved JobsResultsPage.
MOVED_SURFACES.add("pages/jobs/JobsResultsPagination.tsx");
// D-423: new goal-native additions list, mounted only by the goal admin overview while admission is on.
MOVED_SURFACES.add("components/admin/DiscoveredCompaniesView.tsx");
// GROUP-recovery (D-413 §6.7): admin-only Group Plan recovery review panel, goal primitives and tokens only,
// mounted only by the moved goal /admin/payments page while its recovery routes are unmounted.
MOVED_SURFACES.add("components/admin/GroupPlanReview.tsx");
// D-456 REFER-packet: new goal-styled component mounted only by the moved referrer conversation.
MOVED_SURFACES.add("components/referrer/ReferralPacket.tsx");
// LOC-typeahead (D-464): new Goal-native combobox shared by moved Explore and jobs views.
MOVED_SURFACES.add("components/location/LocationPicker.tsx");
// D-514: "Use my location", goal-native, mounted only by the moved Explore location box.
MOVED_SURFACES.add("components/location/NearMeButton.tsx");
// REFER-door (D-508 (2), D-511): the referrer's door and its four parts, new and goal-native
// (GoalStaticFrame, GoalButton, GoalFilterChip and goal tokens only), mounted by nothing else.
MOVED_SURFACES.add("pages/ReferDoor.tsx");
MOVED_SURFACES.add("components/refer/PolicyCheck.tsx");
MOVED_SURFACES.add("components/refer/RequestArt.tsx");
MOVED_SURFACES.add("components/refer/MeritArt.tsx");
MOVED_SURFACES.add("components/refer/ReferDoorBand.tsx");
// D-490 B4-5: the chat money-request notice and sender reminder, new and goal-native, mounted only by the
// moved seeker/referrer conversations and the goal messages page; CHAT_MONEY_GUARD_ENABLED is on (shared/chatMoneyGuard.ts:3).
MOVED_SURFACES.add("pages/conversation/ChatMoneyGuard.tsx");
// RULES-decide (D-517): the poster's rule review and named-rule decline, new and goal-native (GoalNum and goal tokens only),
// mounted only by the moved MyCompanyInbox queue.
MOVED_SURFACES.add("components/opportunities/PostRulesReview.tsx");
// AUDIT-appeal-path (D-490 B9): the single-use notice appeal page, new and goal-native (GoalButton, GoalNextStep,
// GoalStatus and goal tokens only), opened without a session by the token in the enforcement notice.
MOVED_SURFACES.add("pages/Appeal.tsx");
// OPEN-seeker-optin (D-425, D-471): anonymous ceiling preview and explicit opt-in, new and goal-native,
// mounted only by the moved composer sent state and the goal settings PrivacySection;
// OPEN_TO_REFERRALS_ENABLED is on (shared/openToReferrals.ts:9).
MOVED_SURFACES.add("components/requests/OpenToReferralsPrompt.tsx");
// SEO-company-web: new goal-native company SEO doors and loading fallback, mounted by the lazy company routes.
MOVED_SURFACES.add("pages/ExploreDiscoveredCompany.tsx");
MOVED_SURFACES.add("pages/explore/CompanySeoDirectory.tsx");
MOVED_SURFACES.add("pages/explore/CompanySeoLoading.tsx");
// MATCH-best-bets (D-456, D-475): new goal-native best bets component (GoalButton, GoalSkeletonRows and
// goal tokens only), mounted by the moved /explore and /jobs pages; BEST_BETS_ENABLED is on (shared/bestBets.ts:11).
MOVED_SURFACES.add("components/home/BestBets.tsx");
// SHARE-ui (D-507): new goal-native share sheet and public share landing (GoalButton and goal tokens only),
// behind REQUEST_SHARING_ENABLED (on: shared/requestSharing.ts:4); the landing opens without a session by the token in the share URL.
MOVED_SURFACES.add("components/requests/RequestShareSheet.tsx");
MOVED_SURFACES.add("pages/RequestShare.tsx");
// REFER-coverage-invite-sender (D-1004): new goal-native company-coverage invitation sheet (GoalButton,
// GoalIconButton and goal tokens only), mounted only by the moved MyRequests page.
MOVED_SURFACES.add("components/requests/CoverageInviteSheet.tsx");
// OUTCOME-ui (D-426): the private independent outcome panel and the company-page count line, new and
// goal-native, mounted only by the moved conversations and ExploreCompany while REFERRAL_OUTCOMES_ENABLED is on
// (shared/referralOutcomes.ts:4).
MOVED_SURFACES.add("components/outcomes/OutcomePanel.tsx");
MOVED_SURFACES.add("components/outcomes/CompanyOutcomesLine.tsx");
// NO-SHOW-call-ui (D-1141, D-1318): new goal-native call panel (GoalButton, GoalTextInput and goal
// tokens only), mounted only by the moved conversations after acceptance while the no-show ladder is on.
MOVED_SURFACES.add("components/referral/ReferralCallPanel.tsx");
// FIRSTVISIT-pricing-consistency (D-219, D-370 (6)): the per-request ledger history, new and goal-native
// (GoalNum and goal tokens only), mounted only by the goal /billing page.
MOVED_SURFACES.add("components/plans/BillingHistory.tsx");
// FIRSTVISIT-packet-contact (§2.8, D-019(e)): seeker contact details, new and goal-native, mounted only by the
// moved Ask page and AskDrawer; REFERRAL_PACKET_ENABLED is on (shared/referralPacket.ts:7).
MOVED_SURFACES.add("components/ask/AskContactFields.tsx");
// RECORD-referrer-home (D-552): the private record sections, new and goal-native, mounted only by the moved
// GoalReferrerImpact page.
MOVED_SURFACES.add("components/referrer-record/ReferrerRecordSections.tsx");
// FIT-packet (D-553): the review card's verified/claimed facts and deterministic field match, new and goal-native,
// mounted only by the claimed review card.
MOVED_SURFACES.add("components/referrer-review/FitPacket.tsx");
// D-332 / D-048-K-kit-claimed-review: the privacy-pinned claimed-request review and recorded decision use Goal
// primitives and goal tokens only, mounted only by the moved GoalReferrer page.
MOVED_SURFACES.add("components/referrer/ClaimedReview.tsx");
// VOUCH-ui (D-572): the shared referrer evidence section, new and goal-native, mounted only by the
// claimed review card and the moved referral queue detail behind VOUCH_EVIDENCE_ENABLED.
MOVED_SURFACES.add("components/referrer-review/VouchEvidence.tsx");
// GIVING-card (D-557): the opt-in public giving card, owner settings and share line, new and
// goal-native (Goal primitives and goal tokens only), mounted by the moved link, profile,
// conversation and referrer-impact pages.
MOVED_SURFACES.add("components/giving-card/GivingCardPublic.tsx");
MOVED_SURFACES.add("components/giving-card/GivingCardSettings.tsx");
MOVED_SURFACES.add("components/giving-card/GivingCardShareLine.tsx");
// REFER-portal-kit (D-556): the accepted packet's copy-all block and honest email line, new and goal-native,
// mounted only by the referral packet in the moved referrer conversation.
MOVED_SURFACES.add("components/referrer-review/PortalKit.tsx");
// REFER-handoff (D-556, D-577): the one-line hand-off panel, new and goal-native (goal tokens only),
// mounted only by the claimed review card while REFER_HANDOFF_ENABLED is on.
MOVED_SURFACES.add("components/referrer-review/Handoff.tsx");
// PITCH-card (D-556): the seeker's referral-ready pitch card editor and its fields, new and goal-native,
// mounted only by the moved Ask page and AskDrawer beside the pitch builder.
MOVED_SURFACES.add("components/pitch-card/PitchCardPanel.tsx");
MOVED_SURFACES.add("components/pitch-card/PitchCardFields.tsx");
// WALL-refer-from-careers (D-568): new goal-native "Roles you refer for" panel, mounted only by the moved
// GoalReferrerHome and GoalReferrerSetup pages.
MOVED_SURFACES.add("components/wall-picks/WallCareersPicksPanel.tsx");
MOVED_SURFACES.add("components/wall-picks/WallPolicyGate.tsx");
MOVED_SURFACES.add("components/wall-picks/WallCareerJobRow.tsx");
// D-057-referrer-continuity.ui: the private record, personal-login sheet, employment sheet, account panel
// and purpose-bound password setter, new and goal-native (Goal primitives and goal tokens only), mounted
// only by the moved AccountSection, GoalReferrerImpact and GoalResetPassword pages; both switched on ("true" in wrangler.jsonc:131-132).
MOVED_SURFACES.add("components/continuity/PrivateReferrerHistory.tsx");
MOVED_SURFACES.add("components/continuity/PersonalLoginSheet.tsx");
MOVED_SURFACES.add("components/continuity/EmploymentSheet.tsx");
MOVED_SURFACES.add("components/continuity/ReferrerContinuityPanel.tsx");
MOVED_SURFACES.add("components/continuity/LinkPersonalPassword.tsx");
// REFER-conversation-stepup (D-923): the route entry renders GoalWorkEmailStepUp inside GoalAppShell
// when the conversation read is refused with work_email_code_required.
MOVED_SURFACES.add("pages/ReferralConversation.tsx");
// SHARE-card-link (D-1250): the seeker "Share the win?" card now uses goal primitives (GoalButton and
// useOnlineStatus) and goal tokens only, mounted only by the moved seeker conversation page.
MOVED_SURFACES.add("components/thread/ShareWinCard.tsx");
// D-057-referrer-continuity.find: the Find/discovery personal-login nudge, new and goal-native
// (GoalButton/useOnlineStatus and goal tokens only), mounted only by GoalAppShell and DiscoveryFrame;
// REFERRER_CONTINUITY_ENABLED is "true" (wrangler.jsonc:131).
MOVED_SURFACES.add("components/continuity/ReferrerFindNudge.tsx");
// RSEARCH-seeker-ui (D-460/D-475): new goal-native find-me opt-in and interests list, mounted only by
// FindMeToggle in the moved goal settings PrivacySection.
MOVED_SURFACES.add("components/offers/FindMeOptIn.tsx");
MOVED_SURFACES.add("components/offers/FindMeInterests.tsx");
// WALL-front (D-568 (3)(d), D-569): the public wall's filters and live referral drive cards,
// new and goal-native, mounted only by the moved goal /wall.
MOVED_SURFACES.add("components/wall-front/WallFilterBar.tsx");
MOVED_SURFACES.add("components/wall-front/WallDrivesSection.tsx");
// D-048-K-kit-saved-alerts (D-580): the released /alerts Saved tab rebuilt on Goal primitives, mounted only by
// the moved GoalAlerts page.
MOVED_SURFACES.add("components/alerts/SavedAlerts.tsx");
// COMPANY-presence-empty-source (D-818): the shared presence line, explainer and share prompt, new and
// goal-native (GoalShareButton and goal tokens only), mounted only by the moved CompanyJobs and
// CompanySeoSourceState.
MOVED_SURFACES.add("pages/explore/CompanyPresence.tsx");
// REFER-company-verify-link (D-940): the shared company-page and demand-line verify link, new and
// goal-native (GoalWorkEmailStepUp and goal tokens only), mounted only by the moved company pages
// and demand lines.
MOVED_SURFACES.add("components/refer/ReferrerVerifyLink.tsx");
// REFER-door-arrival (owner, 22 Dec 2026): the arrival card on the referrer door, new and goal-native
// (GoalButton and goal tokens only), mounted only by the moved ReferDoor page.
MOVED_SURFACES.add("components/refer/ReferralRequestCard.tsx");
// AUTH-session-read-transient-503 (#7693): the app-wide "We could not check your sign-in just now" status pill is the goal
// wrapper GoalNotice, the same pill as the offline and slow-connection notices; the auth provider renders no other goal UI.
MOVED_SURFACES.add("_core/auth.tsx");

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) { if (entry !== "node_modules") yield* walk(path); }
    else if (/\.(ts|tsx)$/.test(entry)) yield path;
  }
}

describe("goal boundary", () => {
  it("only moved surfaces import components/goal", () => {
    const offenders: string[] = [];
    for (const file of walk(CLIENT_SRC)) {
      const rel = relative(CLIENT_SRC, file);
      if (ALLOWLIST.test(rel) || MOVED_SURFACES.has(rel)) continue;
      if (/components\/goal|@\/components\/goal/.test(readFileSync(file, "utf8"))) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it("no goal page or goal primitive file imports kit (reverse check)", () => {
    let files: string[] = [];
    for (const dir of ["pages/goal", "components/goal"]) {
      try { files.push(...Array.from(walk(join(CLIENT_SRC, ...dir.split("/"))))); } catch { /* dir absent on this base */ }
    }
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      if (/components\/kit|styles\/kit\.css/.test(source)) offenders.push(relative(CLIENT_SRC, file));
    }
    expect(offenders).toEqual([]);
  });

  it("index.css carries the phase-2 marker once and no removed kit stylesheet import", () => {
    const css = readFileSync(join(CLIENT_SRC, "index.css"), "utf8");
    const marker = "D-048 phase 2 · goal-UI tokens";
    expect(css.split(marker).length - 1).toBe(1);
    expect(css).not.toMatch(/@import\s+"\.\/styles\/kit\.css"/);
  });
});
