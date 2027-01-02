import React, { Suspense } from "react";
// SENTRY-dec3: every lazy page reloads once on its own when its file is gone after a deploy.
import { lazyWithReload as lazy } from "@/lib/lazyWithReload";
import { useAuth } from "@/_core/auth";
import { useEffect } from "react";
import { Redirect, Route, Switch, useLocation, useSearch } from "wouter";
import { standDownHeroIslandOffRoute } from "@/lib/heroIsland";
import { isMixpanelActive } from "@/lib/mixpanel";
import { trackLandingView, rememberJourneyCampaign } from "@/lib/journeyEvents";
import ErrorBoundary, { ErrorFallbackSwitch } from "./components/ErrorBoundary";
import { captureClientError } from "./lib/sentry";
import { ThemeProvider } from "./contexts/ThemeContext";
import { SmokeProvider } from "./contexts/SmokeContext";
import { markSecureSessionVerified } from "./lib/pwaContinuity";
import { PLAN_FAMILY_V2_CLIENT } from "@/lib/planFamilyFlag";
import { WARM_PATH_FINDER_ENABLED, REFERRAL_CIRCLES_ENABLED, REFERRAL_DRIVES_ENABLED, REFERRER_SEARCH_ENABLED } from "@shared/clientRouteFlags";
import { OfflineNotice, PwaUpdatePrompt, SlowConnectionNotice } from "./components/PwaStatus";
import CookieConsent from "./components/CookieConsent";
import { FirstSessionReferrerPrompt } from "./components/requests/FirstSessionReferrerPrompt";
import { FindLoginPrompt } from "./components/continuity/FindLoginPrompt";
import { useLanguageSync } from "@/lib/useLanguageSync";
import { useSignupAttributionSync } from "@/lib/useSignupAttributionSync";
import { ErrorScreen, LoadingScreen, needsReload } from "./components/app-states/SystemStates";
import { DeferredMount } from "./components/DeferredMount";
import { useDocumentLanguage } from "@/lib/documentLanguage";
// PERF-phone-budget-2500 (issue 2239): the signed-in shell, the toaster, the company SEO fallback and
// the job-path redirect are not needed for the first paint of the public routes; loading them on
// demand keeps them (and their schema modules) out of the entry bundle.
const AppShell = lazy(() => import("./components/AppShell").then(module => ({ default: module.AppShell })));
const AppToaster = lazy(() => import("./components/AppToaster").then(module => ({ default: module.AppToaster })));
const CompanySeoRouteLoading = lazy(() => import("./pages/explore/CompanySeoLoading").then(module => ({ default: module.CompanySeoRouteLoading })));
const JobPathRedirect = lazy(() => import("./pages/JobPathRedirect"));
// PERF-phone-budget-2500-next: /request is the only reader of the fast-link parser, which imports the
// shared company schema (and Zod classic); lazy-loading it keeps those bytes off every other route's entry.
const RequestRedirect = lazy(() => import("./lib/requestRedirect").then(module => ({ default: module.RequestRedirect })));
const Home = lazy(() => import("./pages/Home"));
const LocalizedLanding = lazy(() => import("./pages/LocalizedLanding"));
const CompanyClaim = lazy(() => import("./pages/CompanyClaim"));
const Verify = lazy(() => import("./pages/Verify"));
const Ask = lazy(() => import("./pages/Ask"));
const ShareTarget = lazy(() => import("./pages/ShareTarget"));
const Skippy = lazy(() => import("./pages/Skippy"));
const Explore = lazy(() => import("./pages/Explore"));
const ExploreCompany = lazy(() => import("./pages/ExploreCompany"));
const ExploreDiscoveredCompany = lazy(() => import("./pages/ExploreDiscoveredCompany"));
const Alerts = lazy(() => import("./pages/Alerts"));
const ProfileSetup = lazy(() => import("./pages/ProfileSetup"));
const Profile = lazy(() => import("./pages/Profile"));
const Work = lazy(() => import("./pages/Work"));
const PublicProfile = lazy(() => import("./pages/PublicProfile"));
// PERF-phone-budget-2500-next: one route boundary that loads the shell and page together and renders them
// synchronously, instead of two nested lazy boundaries (AppShell's chunk, then the page's chunk) that
// committed a fallback in between and cost the route an extra render round on a slow phone.
const ReferrerHome = lazy(() => Promise.all([import("./components/AppShell"), import("./pages/ReferrerHome")]).then(([{ AppShell }, { default: Page }]) => ({ default: function ReferrerHomeRoute() { return <AppShell><Page /></AppShell>; } })));
const Invite = lazy(() => import("./pages/Invite"));
const ReferrerSetup = lazy(() => import("./pages/ReferrerSetup"));
const Safety = lazy(() => import("./pages/Safety"));
const Help = lazy(() => import("./pages/Help"));
const Landed = lazy(() => import("./pages/Landed"));
const SignIn = lazy(() => import("./pages/SignIn"));
const ReviewerSignIn = lazy(() => import("./pages/ReviewerSignIn"));
const Report = lazy(() => import("./pages/Report"));
const SuggestCompany = lazy(() => import("./pages/SuggestCompany"));
const ForCompanies = lazy(() => import("./pages/ForCompanies"));
const AdminReview = lazy(() => import("./pages/AdminReview"));
const AppStates = lazy(() => import("./pages/AppStates"));
const Emails = lazy(() => import("./pages/Emails"));
const Developers = lazy(() => import("./pages/Developers"));
const Onboarding = lazy(() => import("./pages/Onboarding"));
const Referrer = lazy(() => import("./pages/Referrer"));
const ReferrerImpact = lazy(() => import("./pages/ReferrerImpact"));
// RSEARCH-release (D-460/D-526): candidate search for verified referrers; 404 while the source switch is off.
const FindCandidates = lazy(() => import("./pages/goal/referrer/FindCandidates"));
const WallLink = lazy(() => import("./pages/goal/wall-link/GoalWallLink"));
const WallReferrerLinkPublic = lazy(() => import("./pages/goal/wall-link/GoalWallReferrerLinkPublic"));
const ReferDoor = lazy(() => import("./pages/ReferDoor"));
const Premium = lazy(() => import("./pages/Premium"));
const Billing = lazy(() => import("./pages/Billing"));
const Messages = lazy(() => import("./pages/Messages"));
const Plans = lazy(() => import("./pages/Plans"));
const PlansV2 = lazy(() => import("./pages/PlansV2Connected"));
const NotFound = lazy(() => import("./pages/NotFound"));
const Offline = lazy(() => import("./pages/Offline"));
const OpportunityWall = lazy(() => import("./pages/OpportunityWall"));
const PostOpportunity = lazy(() => import("./pages/PostOpportunity"));
const AdminActivity = lazy(() => import("./pages/AdminActivity"));
const AdminOverview = lazy(() => import("./pages/AdminOverview"));
const Settings = lazy(() => import("./pages/Settings"));
const ShareHub = lazy(() => import("./pages/ShareHub"));
// WARM-ui (D-475): the in-browser LinkedIn matcher; the app's 404 until WARM_PATH_FINDER_ENABLED.
const GoalWarmPaths = lazy(() => import("./pages/goal/warm-paths/GoalWarmPaths"));
const GoalRadar = lazy(() => import("./pages/goal/radar/GoalRadar"));
// REFERRAL-proof-link (D-556, D-558, D-569): participant proof-link management and the public token page.
const GoalReferralProof = lazy(() => import("./pages/goal/referral-proof/GoalReferralProof"));
const GoalReferralProofPublic = lazy(() => import("./pages/goal/referral-proof/GoalReferralProofPublic"));
// VERIFIED-history (D-553): the person's private verified work history and its public share page.
const GoalVerifiedHistory = lazy(() => import("./pages/goal/verified-history/GoalVerifiedHistory"));
const GoalVerifiedHistoryPublic = lazy(() => import("./pages/goal/verified-history/GoalVerifiedHistoryPublic"));
// CIRCLE-ui (D-476): Trusted Referral Circles; the app's 404 until REFERRAL_CIRCLES_ENABLED.
const GoalCircles = lazy(() => import("./pages/goal/circles/GoalCircles"));
// GROUP-candidate-ui (D-413 §6.10, D-475): the candidate's paid-seat claim and permissions; the API answers
// 404 while GROUP_PLAN_ENABLED is off, so the pages render no data and no public promise.
const GoalGroupClaim = lazy(() => import("./pages/goal/groups/candidate/GoalGroupClaim"));
const GoalGroupPermissions = lazy(() => import("./pages/goal/groups/candidate/GoalGroupPermissions"));
// GROUP-buyer-ui (§6.10, D-413): the buyer flow; hidden while VITE_GROUP_PLAN is off.
const GoalGroups = lazy(() => import("./pages/goal/groups/buyer/GoalGroups"));
// DRIVE-ui (D-177, D-476): shareable team referral drives; REFERRAL_DRIVES_ENABLED is true (shared/clientRouteFlags.ts).
const GoalReferralDrive = lazy(() => import("./pages/goal/drives/GoalReferralDrive"));
const GoalCreateDrive = lazy(() => import("./pages/goal/drives/GoalCreateDrive"));
const TrustPrivacy = lazy(() => import("./pages/TrustPrivacy"));
const AccountDeletion = lazy(() => import("./pages/AccountDeletion"));
const Terms = lazy(() => import("./pages/Terms"));
const RefundPolicy = lazy(() => import("./pages/RefundPolicy"));
const ShippingPolicy = lazy(() => import("./pages/ShippingPolicy"));
const CancellationPolicy = lazy(() => import("./pages/CancellationPolicy"));
const About = lazy(() => import("./pages/About"));
// MOBILE-landing-choice (D-414 rule 5). Routed always (the edge serves it, seoRouteCoverage), but linked,
// prerendered and in the sitemap only while MOBILE_LANDING_V2 is on.
const GoalHowItWorks = lazy(() => import("./pages/goal/how-it-works/GoalHowItWorks"));
const Contact = lazy(() => import("./pages/Contact"));
const Pricing = lazy(() => import("./pages/Pricing"));
const SupportRoute = lazy(() => import("./pages/Support").then(module => ({ default: module.SupportRoute })));
const Status = lazy(() => import("./pages/Status"));
const Guidelines = lazy(() => import("./pages/Guidelines"));
// One component for all three guides: it reads its own path, so adding a guide
// is a new Route here and a new entry in @shared/publicRoutes.ts.
const GuidePage = lazy(() => import("./pages/GuidePage"));
const AdminPrivacyRequests = lazy(() => import("./pages/AdminPrivacyRequests"));
const FastTrackLink = lazy(() => import("./pages/FastTrackLink"));
const VanityFastTrackLink = lazy(() => import("./pages/VanityFastTrackLink"));
const ShareCard = lazy(() => import("./pages/ShareCard"));
const EmailReviewAction = lazy(() => import("./pages/EmailReviewAction"));
const AskInviteLink = lazy(() => import("./pages/AskInviteLink"));
const RequestShare = lazy(() => import("./pages/RequestShare"));
// AUDIT-appeal-path (D-490 B9): the single-use appeal link from an enforcement notice.
const Appeal = lazy(() => import("./pages/Appeal"));
const MyRequests = lazy(() => import("./pages/MyRequests"));
const MyCompanyInbox = lazy(() => import("./pages/MyCompanyInbox"));
const ReferralConversation = lazy(() => import("./pages/ReferralConversation"));
// PERF-phone-budget-2500-next: same single route boundary as /referrer-home (see above).
const UnifiedInbox = lazy(() => Promise.all([import("./components/AppShell"), import("./pages/UnifiedInbox")]).then(([{ AppShell }, { default: Page }]) => ({ default: function InboxRoute() { return <AppShell><Page /></AppShell>; } })));
const AdminFlowHealth = lazy(() => import("./pages/AdminFlowHealth"));
const AdminTokenRecovery = lazy(() => import("./pages/AdminTokenRecovery"));
const AdminPaymentsReview = lazy(() => import("./pages/AdminPaymentsReview"));
const AdminCatalogSync = lazy(() => import("./pages/AdminCatalogSync"));
// COMPANY-directory-create-path (D-573): the guarded admin import for companies with no readable board.
const AdminCompanyImport = lazy(() => import("./pages/AdminCompanyImport"));
const AdminApprovalQueue = lazy(() => import("./pages/AdminApprovalQueue"));
const AdminApprovalRecord = lazy(() => import("./pages/AdminApprovalRecord"));
const AdminUsers = lazy(() => import("./pages/AdminUsers"));
// ADMIN-support-view (D-393): one person's whole state on one admin page.
const AdminSupport = lazy(() => import("./pages/goal/admin/GoalAdminSupport"));
// FEEDBACK-admin-ui (D-472): private Give Feedback inbox, hidden while GIVE_FEEDBACK_ENABLED is false.
const AdminFeedback = lazy(() => import("./pages/goal/admin/GoalAdminFeedback"));
// OPEN-metrics (D-425, D-531): private Open to referrals pilot metrics, dark while OPEN_TO_REFERRALS_ENABLED is false.
const AdminOpenReferrals = lazy(() => import("./pages/goal/admin/GoalAdminOpenReferrals"));
const EmployerDashboard = lazy(() => import("./pages/EmployerDashboard"));
const TalentDiscovery = lazy(() => import("./pages/TalentDiscovery"));
const EmployerBilling = lazy(() => import("./pages/EmployerBilling"));
const EmployerOpportunities = lazy(() => import("./pages/EmployerOpportunities"));
const AdminPartners = lazy(() => import("./pages/AdminPartners"));
const AdminBonuses = lazy(() => import("./pages/AdminBonuses"));
const AdminSchema = lazy(() => import("./pages/AdminSchema"));
const JobExplorer = lazy(() => import("./pages/JobExplorer"));
const ComponentShowcase = lazy(() => import("./pages/ComponentShowcase"));
const AdminSmoke = lazy(() => import("./pages/AdminSmoke"));
const AdminSkippie = lazy(() => import("./pages/AdminSkippie"));
const AdminMoneyCheck = lazy(() => import("./pages/AdminMoneyCheck"));
const Assistants = lazy(() => import("./pages/Assistants"));
const SeekerAgents = lazy(() => import("./pages/SeekerAgents"));
const Approve = lazy(() => import("./pages/Approve"));
const ConnectAssistant = lazy(() => import("./pages/ConnectAssistant"));
const DeveloperConsole = lazy(() => import("./pages/DeveloperConsole"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const ThreadListAlias = lazy(() => import("./pages/ThreadAlias").then(module => ({ default: module.ThreadListAlias })));
const ThreadDetailAlias = lazy(() => import("./pages/ThreadAlias").then(module => ({ default: module.ThreadDetailAlias })));
class RouteErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { captureClientError(error, { boundary: "RouteErrorBoundary", route: window.location.pathname }); }
  retry = () => { if (needsReload(this.state.error)) window.location.reload(); else this.setState({ error: null }); };
  render() {
    // Same kit error screen as the app-wide ErrorBoundary; the raw message stays in Sentry.
    if (this.state.error) return <ErrorFallbackSwitch screen="route-error" onRetry={this.retry} legacy={<ErrorScreen screen="route-error" onRetry={this.retry} />} />;
    return this.props.children;
  }
}

function Router() {
  const [path] = useLocation();
  const search = useSearch();
  // I18N-lang-copy (owner, 1 Jan 2027): the document language is written here, where the route is known, so a
  // client-side move from /es to an English route (and back) re-resolves it. It used to be mounted once above the
  // router with only the language code in its dependencies, so it could not see the route change.
  useDocumentLanguage(path);
  // ANALYTICS-signup-attribution-campaign-memory (D-1535): remember the landing URL's closed campaign
  // labels before sign-in even without analytics consent; nothing is sent to Mixpanel before consent.
  useEffect(() => { rememberJourneyCampaign(search); }, [path, search]);
  // D-715: every later page counts too, not just the landing. Guarded so nothing fires before consent
  // and nothing fires after a withdrawal; the route is normalised to a closed allow-list inside.
  useEffect(() => { if (isMixpanelActive()) trackLandingView(path); }, [path]);
  // PERF-hero-static-island: the island is the landing's. A client-side navigation away from its canonical
  // path removes it, so an app screen never carries the website header; it can only ever remove off that path,
  // so the landing keeps its island however many times this runs.
  useEffect(() => { standDownHeroIslandOffRoute(path); }, [path]);
  // PERF-phone-budget-2500 (issue 2239): the company SEO skeleton is only for the company routes; every
  // other route shows the plain loading screen, so its chunk graph never loads on / or /explore.
  const companyRoute = /^\/(?:explore\/[^/]+|companies\/[^/]+)/.test(path);
  const routeFallback = companyRoute
    ? <Suspense fallback={<LoadingScreen />}><CompanySeoRouteLoading fallback={<LoadingScreen />} /></Suspense>
    : <LoadingScreen />;
  return (
    <RouteErrorBoundary>
      <Suspense fallback={routeFallback}>
        <Switch>
          <Route path="/" component={Home} />
          {/* I18N-es-pt-landing (waves B + C): the locale landing renders Home's landing with the twin copy. Signed-in visitors keep the account router, as on /. */}
          <Route path="/es"><LocalizedLanding locale="es" /></Route>
          <Route path="/pt-br"><LocalizedLanding locale="pt-BR" /></Route>
          <Route path="/fast/:linkCode" component={FastTrackLink} />
          <Route path="/refer/:companySlug/:vanityAlias" component={VanityFastTrackLink} />
          <Route path="/share-card/:token" component={ShareCard} />
          <Route path="/email-review/:linkToken" component={EmailReviewAction} />
          <Route path="/r/:token" component={AskInviteLink} />
          <Route path="/request-share/:token" component={RequestShare} />
          <Route path="/appeal/:token" component={Appeal} />
          <Route path="/start" component={Onboarding} />
          <Route path="/request" component={RequestRedirect} />
          <Route path="/requests" component={MyRequests} />
          <Route path="/verify">
            <AppShell><Verify /></AppShell>
          </Route>
          <Route path="/ask" component={Ask} />
          <Route path="/share-target" component={ShareTarget} />
          <Route path="/explore" component={Explore} />
          <Route path="/explore/:slug" component={ExploreCompany} />
          <Route path="/companies/:domain" component={ExploreDiscoveredCompany} />
          <Route path="/alerts">
            <AppShell><Alerts /></AppShell>
          </Route>
          <Route path="/notifications"><Redirect to="/alerts" /></Route>
          <Route path="/onboarding">
            <AppShell><ProfileSetup /></AppShell>
          </Route>
          <Route path="/profile">
            <AppShell><Profile /></AppShell>
          </Route>
          <Route path="/work">
            <AppShell><Work /></AppShell>
          </Route>
          <Route path="/p/:handle" component={PublicProfile} />
          <Route path="/referrer-home" component={ReferrerHome} />
          <Route path="/referrer/find-candidates">
            {REFERRER_SEARCH_ENABLED ? <AppShell><FindCandidates /></AppShell> : <NotFound />}
          </Route>
          <Route path="/invite">
            <AppShell><Invite /></AppShell>
          </Route>
          <Route path="/referrer-setup">
            <AppShell><ReferrerSetup /></AppShell>
          </Route>
          <Route path="/referrer/wall-link" component={WallLink} />
          <Route path="/refer" component={ReferDoor} />
          <Route path="/safety">
            <AppShell><Safety /></AppShell>
          </Route>
          <Route path="/help">
            <AppShell><Help /></AppShell>
          </Route>
          <Route path="/landed">
            <AppShell><Landed /></AppShell>
          </Route>
          <Route path="/sign-in" component={SignIn} />
          <Route path="/reviewer-sign-in" component={ReviewerSignIn} />
          <Route path="/report">
            <AppShell><Report /></AppShell>
          </Route>
          <Route path="/suggest-company">
            <AppShell><SuggestCompany /></AppShell>
          </Route>
          <Route path="/company/claim" component={CompanyClaim} />
          <Route path="/company/dashboard/:slug" component={CompanyClaim} />
          <Route path="/for-companies" component={ForCompanies} />
          <Route path="/admin-review" component={AdminReview} />
          <Route path="/app-states" component={AppStates} />
          <Route path="/emails" component={Emails} />
          <Route path="/developers" component={Developers} />
          <Route path="/assistants">
            <AppShell><Assistants /></AppShell>
          </Route>
          <Route path="/skippy" component={Skippy} />
          <Route path="/agents">
            <AppShell><SeekerAgents /></AppShell>
          </Route>
          <Route path="/approve">
            <AppShell><Approve /></AppShell>
          </Route>
          <Route path="/connect-assistant" component={ConnectAssistant} />
          <Route path="/developer-console" component={DeveloperConsole} />
          <Route path="/forgot-password" component={ForgotPassword} />
          <Route path="/reset-password" component={ResetPassword} />
          <Route path="/wallet">
            <Redirect to="/plans" />
          </Route>
          <Route path="/thread" component={ThreadListAlias} />
          <Route path="/thread/:requestId" component={ThreadDetailAlias} />
          <Route path="/conversation/:requestId">
            <ReferralConversation framed />
          </Route>
          <Route path="/messages" component={Messages} />
          <Route path="/share" component={ShareHub} />
          <Route path="/radar">
            <AppShell><GoalRadar /></AppShell>
          </Route>
          <Route path="/referral-proof">
            <AppShell><GoalReferralProof /></AppShell>
          </Route>
          <Route path="/verified-history">
            <AppShell><GoalVerifiedHistory /></AppShell>
          </Route>
          <Route path="/warm-paths">
            {WARM_PATH_FINDER_ENABLED ? <AppShell><GoalWarmPaths /></AppShell> : <NotFound />}
          </Route>
          <Route path="/circles/join/:code">
            {REFERRAL_CIRCLES_ENABLED ? <AppShell><GoalCircles /></AppShell> : <NotFound />}
          </Route>
          <Route path="/circles">
            {REFERRAL_CIRCLES_ENABLED ? <AppShell><GoalCircles /></AppShell> : <NotFound />}
          </Route>
          {/* RELEASE-group-plan-off (owner, 23 Dec 2026): every group surface follows the one switch. A claim
              link is the worst thing to leave reachable while the plan is dark - it is the URL a person may hold
              from before or be sent, and it promises a seat waiting to be claimed. Dark means not found, not a
              page that cannot claim. */}
          <Route path="/groups/claim">
            {import.meta.env.VITE_GROUP_PLAN === "true" ? <GoalGroupClaim /> : <NotFound />}
          </Route>
          <Route path="/groups/claim/:token">
            {import.meta.env.VITE_GROUP_PLAN === "true" ? <GoalGroupClaim /> : <NotFound />}
          </Route>
          <Route path="/groups/permissions">
            {import.meta.env.VITE_GROUP_PLAN === "true" ? <GoalGroupPermissions /> : <NotFound />}
          </Route>
          <Route path="/groups">
            {import.meta.env.VITE_GROUP_PLAN === "true" ? <AppShell><GoalGroups /></AppShell> : <NotFound />}
          </Route>
          <Route path="/drive/:driveSlug">
            {REFERRAL_DRIVES_ENABLED ? <AppShell><GoalReferralDrive /></AppShell> : <NotFound />}
          </Route>
          <Route path="/drives/new">
            {REFERRAL_DRIVES_ENABLED ? <AppShell><GoalCreateDrive /></AppShell> : <NotFound />}
          </Route>
          <Route path="/inbox" component={UnifiedInbox} />
          <Route path="/queue" component={MyCompanyInbox} />
          <Route path="/settings">
            <AppShell><Settings /></AppShell>
          </Route>
          <Route path="/referrer">
            <AppShell><Referrer /></AppShell>
          </Route>
          <Route path="/referrer/impact">
            <AppShell><ReferrerImpact /></AppShell>
          </Route>
          <Route path="/premium" component={Premium} />
          <Route path="/plans">
            <AppShell>{PLAN_FAMILY_V2_CLIENT ? <PlansV2 /> : <Plans />}</AppShell>
          </Route>
          <Route path="/billing">
            <AppShell><Billing /></AppShell>
          </Route>
          <Route path="/privacy" component={TrustPrivacy} />
          <Route path="/account-deletion" component={AccountDeletion} />
          <Route path="/terms" component={Terms} />
          <Route path="/refunds" component={RefundPolicy} />
          <Route path="/shipping" component={ShippingPolicy} />
          <Route path="/cancellations" component={CancellationPolicy} />
          <Route path="/about" component={About} />
          <Route path="/how-it-works" component={GoalHowItWorks} />
          <Route path="/proof/:token" component={GoalReferralProofPublic} />
          <Route path="/history/:token" component={GoalVerifiedHistoryPublic} />
          <Route path="/contact" component={Contact} />
          <Route path="/pricing" component={Pricing} />
          <Route path="/support" component={SupportRoute} />
          <Route path="/status" component={Status} />
          <Route path="/guidelines" component={Guidelines} />
          <Route path="/what-is-skipwait" component={GuidePage} />
          <Route path="/for-employees" component={GuidePage} />
          <Route path="/how-to-apply-for-jobs" component={GuidePage} />
          <Route path="/job-applying-platforms" component={GuidePage} />
          <Route path="/skipwait-vs-job-boards" component={GuidePage} />
          <Route path="/job-referral-platforms" component={GuidePage} />
          <Route path="/choosing-a-job-referral-platform" component={GuidePage} />
          <Route path="/how-employees-refer-candidates" component={GuidePage} />
          <Route path="/referral-request-message-template" component={GuidePage} />
          <Route path="/how-to-ask-for-a-referral" component={GuidePage} />
          <Route path="/how-to-get-a-referral-without-knowing-anyone" component={GuidePage} />
          <Route path="/linkedin-referral-message-examples" component={GuidePage} />
          <Route path="/referral-vs-cold-application" component={GuidePage} />
          <Route path="/referral-refund-rules" component={GuidePage} />
          <Route path="/job-referral-platform-india" component={GuidePage} />
          <Route path="/hi/job-referral-kaise-maange" component={GuidePage} />
          <Route path="/hi/job-referral-platform" component={GuidePage} />
          <Route path="/es/como-pedir-un-referido" component={GuidePage} />
          <Route path="/es/elegir-plataforma-de-referidos" component={GuidePage} />
          <Route path="/pt-br/como-pedir-uma-indicacao" component={GuidePage} />
          <Route path="/pt-br/como-escolher-plataforma-de-indicacoes" component={GuidePage} />
          <Route path="/offline" component={Offline} />
          <Route path="/wall" component={OpportunityWall} />
          <Route path="/w/:token" component={WallReferrerLinkPublic} />
          <Route path="/jobs" component={JobExplorer} />
          <Route path="/jobs/:jobPath" component={JobPathRedirect} />
          <Route path="/employer" component={EmployerDashboard} />
          <Route path="/employer/talent" component={TalentDiscovery} />
          <Route path="/employer/billing" component={EmployerBilling} />
          <Route path="/employer/opportunities" component={EmployerOpportunities} />
          <Route path="/admin" component={AdminOverview} />
          <Route path="/admin/partners" component={AdminPartners} />
          <Route path="/admin/bonuses" component={AdminBonuses} />
          <Route path="/post-opportunity" component={PostOpportunity} />
          <Route path="/admin/activity" component={AdminActivity} />
          <Route path="/admin/approvals" component={AdminApprovalQueue} />
          <Route path="/admin/approvals/:kind/:id" component={AdminApprovalRecord} />
          <Route path="/admin/payments" component={AdminPaymentsReview} />
          <Route path="/admin/catalog-sync" component={AdminCatalogSync} />
          <Route path="/admin/companies-import" component={AdminCompanyImport} />
          <Route path="/admin/privacy-requests" component={AdminPrivacyRequests} />
          <Route path="/admin/flow-health" component={AdminFlowHealth} />
          <Route path="/admin/token-recovery" component={AdminTokenRecovery} />
          <Route path="/admin/users" component={AdminUsers} />
          <Route path="/admin/users/:id/support" component={AdminSupport} />
          <Route path="/admin/schema" component={AdminSchema} />
          <Route path="/admin/smoke" component={AdminSmoke} />
          <Route path="/admin/money-check" component={AdminMoneyCheck} />
          <Route path="/admin/skippie" component={AdminSkippie} />
          <Route path="/admin/feedback" component={AdminFeedback} />
          <Route path="/admin/open-referrals" component={AdminOpenReferrals} />
          {import.meta.env.DEV ? <Route path="/components" component={ComponentShowcase} /> : null}
          <Route component={NotFound} />
        </Switch>
      </Suspense>
    </RouteErrorBoundary>
  );
}
function PwaSessionContinuity(){const {isLoaded,isSignedIn}=useAuth();useEffect(()=>{if(isLoaded&&isSignedIn)markSecureSessionVerified()},[isLoaded,isSignedIn]);return null}const personalInviteStorageKey="skipwait:personal-invite-code";
function PersonalInviteAttribution(){const {isLoaded,isSignedIn}=useAuth();useEffect(()=>{if(typeof window==="undefined")return;const inviteCode=new URLSearchParams(window.location.search).get("invite")?.trim()??"";if(/^r\d+-[a-f0-9]{8}$/i.test(inviteCode))sessionStorage.setItem(personalInviteStorageKey,inviteCode)},[]);useEffect(()=>{if(!isLoaded||!isSignedIn)return;const inviteCode=sessionStorage.getItem(personalInviteStorageKey);if(!inviteCode)return;void fetch("/api/personal-invites/claim",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"include",body:JSON.stringify({inviteCode})}).finally(()=>sessionStorage.removeItem(personalInviteStorageKey))},[isLoaded,isSignedIn]);return null}
// CONSENT-shell-mount (owner, 25 Dec 2026): the cookie notice was mounted per page, in five of 264 pages, so the
// routes a visitor lands on showed it and a secondary route did not - /referrer-home had none at all. It is mounted
// once here, above every route, and no page mounts it: a shell mount beside a leftover page mount is two notices,
// which is worse than none, so cookieConsentMount.test.ts fails if a second mount appears anywhere.
export default function App(){useLanguageSync();useSignupAttributionSync();return <ErrorBoundary><ThemeProvider defaultTheme="light" switchable><SmokeProvider><PwaSessionContinuity/><PersonalInviteAttribution/><FirstSessionReferrerPrompt/><FindLoginPrompt/><OfflineNotice/><SlowConnectionNotice/><PwaUpdatePrompt/><Router/><CookieConsent/><DeferredMount ms={800}><AppToaster/></DeferredMount></SmokeProvider></ThemeProvider></ErrorBoundary>}
