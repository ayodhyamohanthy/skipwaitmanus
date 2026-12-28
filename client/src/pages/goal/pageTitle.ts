// Every goal page names its own browser tab (WCAG 2.4.2, AUDIT-page-identity).
// The public registry (shared/publicRoutes.ts) owns the crawlable pages; the
// signed-in and private screens take their short page name from here, so a
// tab never keeps the landing page's title. The shell only falls back to its
// page name when the page set none (applyShellTitle in lib/pageTitle.ts).
import { useEffect } from "react";
import { applyPageTitle } from "@/lib/pageTitle";

export const GOAL_PAGE_TITLES = {
  adminActivity: "Admin activity",
  adminApprovalQueue: "Approval queue",
  adminApprovalRecord: "Approval record",
  adminBonuses: "Admin bonuses",
  adminCatalogSync: "Catalog sync",
  adminFeedback: "Feedback",
  adminFlowHealth: "Flow health",
  adminMoneyCheck: "Money check",
  adminOpenReferrals: "Open to referrals",
  adminOverview: "Admin overview",
  adminPartners: "Admin partners",
  adminPayments: "Payments review",
  adminPrivacyRequests: "Privacy requests",
  adminReview: "Admin review",
  adminSchema: "Admin schema",
  adminSkippie: "Admin Skippy",
  adminSmoke: "Admin smoke",
  adminSupport: "Admin support",
  adminTokenRecovery: "Token recovery",
  adminUsers: "Admin users",
  alerts: "Alerts",
  agents: "Agent keys",
  appStates: "App states",
  approvals: "Approvals",
  assistants: "Assistants",
  billing: "Billing",
  connectAssistant: "Connect assistant",
  developerConsole: "Developer console",
  developers: "Developers",
  emailPreviews: "Email previews",
  emailReview: "Review a referral",
  findCandidates: "Find candidates",
  forCompanies: "For companies",
  forgotPassword: "Forgot password",
  help: "Help",
  howItWorks: "How it works",
  inbox: "Inbox",
  invite: "Invite",
  landed: "Your new role",
  messages: "Messages",
  notFound: "Page not found",
  offline: "Offline",
  onboarding: "Set up your referral",
  postOpportunity: "Post an opportunity",
  privateLink: "Private referral link",
  profile: "Profile",
  publicProfile: "Public profile",
  radar: "My radar",
  referrerHome: "Referrer home",
  referrerImpact: "Your impact",
  referrerSetup: "Referrer setup",
  report: "Report or block",
  resetPassword: "Reset password",
  reviewerSignIn: "Reviewer sign in",
  safety: "Safety",
  settings: "Settings",
  shareCard: "Shared referral milestone",
  shareHub: "Share SkipWait",
  signIn: "Sign in",
  skippy: "Skippy",
  start: "Start a referral request",
  suggestCompany: "Suggest a company",
  verify: "Verify your work email",
  warmPaths: "Warm paths",
  work: "Your work",
} as const;

export type GoalPageTitleKey = keyof typeof GOAL_PAGE_TITLES;

/** Sets this page's browser title for as long as it is mounted. Call once, at the top of the page component. */
export function useGoalPageTitle(key: GoalPageTitleKey): void {
  useEffect(() => {
    applyPageTitle(GOAL_PAGE_TITLES[key]);
  }, [key]);
}

/** For a frame shared by several pages: sets the title from a literal page name. */
export function useGoalTitle(title: string): void {
  useEffect(() => {
    applyPageTitle(title);
  }, [title]);
}
