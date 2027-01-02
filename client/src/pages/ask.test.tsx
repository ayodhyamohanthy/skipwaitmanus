// @vitest-environment jsdom
// The ask composer page (design/goal-ui/w2/ask-*.png): the W1 drawer anatomy
// at full width on the goal shell. Flags off: "Uses 1 of your N credits" with
// the refund rules beside one black Send ask. The send contract (idempotency,
// composed note, attachment, company slug, posted-role id) never changes.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
// SEEKER-wait-ui (D-438): the answer-time switch is on (COMPANY_RESPONSE_TIME_ENABLED = true, shared/companyResponseTime.ts:5); these suites toggle it per test.
const waitTime = vi.hoisted(() => ({ on: false }));
vi.mock("@shared/companyResponseTime", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/companyResponseTime")>();
  return { ...actual, get COMPANY_RESPONSE_TIME_ENABLED() { return waitTime.on; } };
});
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import { ASK_PREFILL_KEY } from "@/lib/askPrefill";
import Ask from "./Ask";
import { CHECKING_JOB_LINK_HINT, UNLISTED_COMPANY_HINT, UNREADABLE_JOB_LINK_HINT } from "./explore/findModel";
import { resetJobLinkPreviewForTests } from "./explore/jobLinkPrefill";
import { GOAL_NEXT_STEP_LABEL, GOAL_NEXT_STEP_HEADING_ID } from "@/components/goal/GoalNextStep";
import { MONEY_SENTENCE } from "@shared/moneyCopy";
import { computeOpportunityRulesVersion } from "@shared/opportunityAskRules";
import { companyReferralDemandMessage } from "@shared/companyReferralDemand";


const { go, searchState, authState, signIn } = vi.hoisted(() => ({
  go: vi.fn(),
  searchState: { value: "" },
  authState: { isLoaded: true, isSignedIn: true },
  signIn: vi.fn(),
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: authState.isLoaded, isSignedIn: authState.isSignedIn, userId: authState.isSignedIn ? "user-7" : null, getToken: async () => (authState.isSignedIn ? "test-token" : null) }),
  useUser: () => ({ user: authState.isSignedIn ? { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } : null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/ask", go],
  useSearch: () => searchState.value,
  useRoute: () => [true, {}],
}));
vi.mock("./explore/signInHandoff", async importOriginal => ({
  ...await importOriginal<typeof import("./explore/signInHandoff")>(),
  goToSeekerSignIn: signIn,
}));

const company = (slug: string, openToReferrals = true): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals };
};
const directoryOf = (companies: PublicCompany[]): CompanyDirectoryResponse => ({ companies, openCount: companies.filter(item => item.openToReferrals).length });
const ALL_OPEN = directoryOf(LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)));
// START-workday-catalog-preview: a listed company outside the launch seed, reached through a Workday catalog match.
const CISCO: PublicCompany = {
  slug: "cisco", name: "Cisco", initials: "C", industry: "Technology", location: "Global", functions: ["Engineering"],
  blurb: "Fixture company.", domains: ["cisco.com"], openToReferrals: true,
};
const WITH_CISCO = directoryOf([...LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)), CISCO]);
const CISCO_WORKDAY = "https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Armenia/Software-Engineer_2034829/apply";
// START-successfactors-catalog-preview: a listed company outside the launch seed, reached through a SuccessFactors catalog match.
const DELOITTE: PublicCompany = {
  slug: "deloitte", name: "Deloitte", initials: "D", industry: "Professional services", location: "Global", functions: ["Consulting"],
  blurb: "Fixture company.", domains: ["deloitte.com"], openToReferrals: true,
};
const WITH_DELOITTE = directoryOf([...LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)), DELOITTE]);
const DELOITTE_SUCCESSFACTORS = "https://southasiacareers.deloitte.com/job/Kolkata-Manager-SAP-VC-Kolkata-SAP-DSA-Metals%2C-Mining-and-Industrial/62681344/";
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
const setup = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const CREATED = { requestId: 501, companyDomain: "wipro.com", coverageStatus: "visible", fastTrack: false, slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } };

function stub(options: { send?: () => { status: number; body: unknown }; company?: PublicCompany; directory?: CompanyDirectoryResponse | (() => Promise<CompanyDirectoryResponse>); preview?: (url: string) => { status: number; body: unknown } | Promise<{ status: number; body: unknown }>; opportunities?: unknown[] } = {}) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/companies") return json(200, typeof options.directory === "function" ? await options.directory() : options.directory ?? ALL_OPEN);
    if (path.endsWith("/opportunities") && options.opportunities) return json(200, { opportunities: options.opportunities });
    if (path.startsWith("/api/companies/")) return json(200, { company: options.company ?? company("wipro") });
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, setup);
    if (path === "/api/ask-drafts" && method === "GET") return json(200, { draft: null });
    if (path === "/api/ask-drafts" && method === "PUT") return json(200, { draft: { ...(JSON.parse(String(init?.body)) as object), updatedAt: "x" } });
    if (path === "/api/ask-drafts" && method === "DELETE") return json(200, { ok: true });
    if (path === "/api/job-link/preview" && method === "POST") {
      const url = String((JSON.parse(String(init?.body)) as { url?: unknown }).url ?? "");
      const reply = await options.preview?.(url);
      return reply ? json(reply.status, reply.body) : json(404, { error: "not found" });
    }
    if (path === "/api/company-referrals" && method === "POST") { const reply = options.send?.() ?? { status: 200, body: CREATED }; return json(reply.status, reply.body); }
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// Answers only the optional answer-time read; every other request keeps the suite's own stub.
function answerTime(fetchMock: ReturnType<typeof vi.fn>, answer: () => { status: number; body: unknown }) {
  const rest = fetchMock.getMockImplementation() as ((input: string, init?: RequestInit) => Promise<ReturnType<typeof json>>) | undefined;
  fetchMock.mockImplementation(async (input: string, init?: RequestInit) => {
    if (String(input).startsWith("/api/company-response-time")) { const reply = answer(); return json(reply.status, reply.body); }
    if (!rest) throw new Error("the suite's own stub is missing");
    return rest(input, init);
  });
  return () => fetchMock.mock.calls.map(call => String(call[0])).filter(url => url.startsWith("/api/company-response-time"));
}
const ANSWER_SHOWN = { status: 200, body: { version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp: 5 } };
const ANSWER_DOWN = { status: 503, body: { error: "unavailable" } };
const ANSWER_UNAVAILABLE = "Answer-time information is unavailable. Your request details are still here.";
const ANSWER_SPARSE = "There is not enough answer-time data for this company yet. A request may wait until a verified employee can review it.";

const page = () => within(document.querySelector("[data-skipwait-screen='ask']") as HTMLElement);
const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Ask /></QueryClientProvider>);
const fillLink = (value = "https://careers.wipro.com/jobs/1234567-product-designer") => {
  const input = screen.getByLabelText("Job link");
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
  return input;
};
const fillReasons = () => {
  fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
  fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by 40 teams." } });
  fireEvent.change(screen.getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
};
const posts = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url, init]) => String(url) === "/api/company-referrals" && (init as RequestInit | undefined)?.method === "POST");

beforeEach(() => {
  authState.isLoaded = true;
  authState.isSignedIn = true;
  searchState.value = "";
  localStorage.clear();
  sessionStorage.clear();
  resetJobLinkPreviewForTests();
  signIn.mockReset();
  go.mockReset();
  window.history.replaceState(null, "", "/ask");
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); waitTime.on = false; });

describe("Ask composer page (goal, W2)", () => {
  it("renders the goal composer: one black Send ask, the cost line and the refund rules from the first moment, no kit chrome", async () => {
    stub();
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    expect(screen.getByText("Referrers see your job link and reasons. Your name, resume and the contact details you share are visible only to a referrer who accepts.")).toBeTruthy();
    expect(screen.getByLabelText("Job link")).toBeTruthy();
    expect(screen.getByText("ada-resume.pdf")).toBeTruthy();
    expect(screen.getByText("Shared after a referrer accepts")).toBeTruthy();
    expect(screen.getByText("Why me")).toBeTruthy();
    expect(screen.getAllByText(/\/ 140|\/140/).length).toBe(3);
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 1 from your balance when a verified employee can see it"));
    expect(screen.getByText(/The charge is refunded if you withdraw before any verified employee picks it up or passes/)).toBeTruthy();
    expect(screen.getByText(/Once picked up, it stays charged, even if they pass — unless they step back or don’t confirm the referral in time/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send referral request" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeTruthy();
    // No kit composer survives: no strength meter, no function eyebrow, no panels.
    expect(screen.queryByText("Write a great ask.")).toBeNull();
    expect(screen.queryByText("ASK STRENGTH")).toBeNull();
    expect(screen.queryByLabelText("Job function")).toBeNull();
    expect(document.querySelector(".page-content, .page-heading")).toBeNull();
    expect(document.querySelector("[data-skipwait-screen='ask']")).toBeTruthy();
  });

  it("resolves the company from the job link: privacy mark, back link and honest hint follow (D-176)", async () => {
    stub();
    renderPage();
    expect((await screen.findByRole("link", { name: /All companies/ })).getAttribute("href")).toBe("/explore");
    fillLink();
    expect(await screen.findByTestId("goal-verified-mark")).toBeTruthy();
    expect(screen.getByTestId("goal-verified-mark").textContent).toContain("Only verified Wipro employees can see it");
    expect(screen.getByText("Matches Wipro’s careers site")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Wipro/ }).getAttribute("href")).toBe("/explore/wipro");
    expect(screen.getByText("Wipro · Product Designer")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 1 from your balance when a verified employee can see it"));
  });

  // D-781: LinkedIn, Indeed and Workday links are never fetched, so selecting a
  // company cannot make them match; the field and Send say what does work instead.
  it("blocks Send for an unreadable link and says honestly why, with no company-selection instruction", async () => {
    stub();
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    const link = fillLink("https://www.linkedin.com/jobs/view/1234567890/");
    expect(link.getAttribute("aria-invalid")).toBe("true");
    const field = link.closest("[data-testid='goal-field']") as HTMLElement;
    expect(within(field).getByTestId("goal-field-error").textContent).toBe(UNREADABLE_JOB_LINK_HINT);
    expect(screen.getByTestId("ask-send-guidance").textContent).toBe(UNREADABLE_JOB_LINK_HINT);
    expect(screen.getByRole("button", { name: "Send referral request" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByText(/Select the company listed on the job/)).toBeNull();
    expect(screen.queryByText(/You can still send it; we check the company when you send/)).toBeNull();
  });

  // START-workday-catalog-preview (D-1308): a Workday-hosted catalog job answers from the open catalog row,
  // so /ask shows the company and the posting line and Send is available; a link with no catalog match keeps
  // today's unreadable-link refusal.
  it("shows the company and the posting line for a Workday catalog match and keeps Send available", async () => {
    const preview = { canonicalUrl: CISCO_WORKDAY, status: "fresh", employerConfidence: "verified", companyDomain: "cisco.com", companyName: "Cisco", roleTitle: "Software Engineer", fetched: false, catalogListed: true, reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume." };
    const fetchMock = stub({ directory: WITH_CISCO, preview: () => ({ status: 200, body: preview }) });
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    fillLink(CISCO_WORKDAY);
    expect(await screen.findByText("From the posting: Software Engineer at Cisco", {}, { timeout: 3000 })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Get referred at Cisco." })).toBeTruthy();
    expect(screen.queryByText(UNREADABLE_JOB_LINK_HINT)).toBeNull();
    expect(screen.getByLabelText("Job link").getAttribute("aria-invalid")).not.toBe("true");
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/job-link/preview")).toBe(true));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send referral request" }).getAttribute("aria-disabled")).toBeNull());
  });

  // START-successfactors-catalog-preview (D-1328): a SuccessFactors catalog job answers from the open catalog row,
  // so /ask shows the company and the posting line and Send is available.
  it("shows the company and the posting line for a SuccessFactors catalog match and keeps Send available", async () => {
    const preview = { canonicalUrl: DELOITTE_SUCCESSFACTORS, status: "fresh", employerConfidence: "verified", companyDomain: "deloitte.com", companyName: "Deloitte", roleTitle: "Manager | SAP VC | Kolkata | SAP | DSA Metals, Mining and Industrial", fetched: false, catalogListed: true, reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume." };
    const fetchMock = stub({ directory: WITH_DELOITTE, preview: () => ({ status: 200, body: preview }) });
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    fillLink(DELOITTE_SUCCESSFACTORS);
    expect(await screen.findByText("From the posting: Manager | SAP VC | Kolkata | SAP | DSA Metals, Mining and Industrial at Deloitte", {}, { timeout: 3000 })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Get referred at Deloitte." })).toBeTruthy();
    expect(screen.queryByText(UNREADABLE_JOB_LINK_HINT)).toBeNull();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/job-link/preview")).toBe(true));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send referral request" }).getAttribute("aria-disabled")).toBeNull());
  });

  // D-9675 (ASK-jobs-list-known-employer): a jobs-list link on a known employer's own domain shows the
  // jobs-list sentence, not "Matches Stripe's careers site" and not the official-posting label.
  it("shows the jobs-list sentence for a jobs-list link on a known employer's domain (D-9675)", async () => {
    const STRIPE: PublicCompany = { slug: "stripe", name: "Stripe", initials: "S", industry: "Technology", location: "Global", functions: ["Engineering"], blurb: "Fixture company.", domains: ["stripe.com"], openToReferrals: true };
    const jobsList = { canonicalUrl: "https://stripe.com/jobs", status: "fresh", employerConfidence: "ambiguous", fetched: true, reason: "This link is a jobs list, not one job posting.", recoveryAction: "Open the role you want, then paste its link." };
    stub({ directory: directoryOf([...LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)), STRIPE]), preview: () => ({ status: 200, body: jobsList }) });
    renderPage();
    fillLink("https://stripe.com/jobs");
    expect(await screen.findByText("This link is a jobs list, not one job posting. You can still send it; we check the company when you send.", {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.queryByText("Matches Stripe’s careers site")).toBeNull();
    expect(screen.queryByText("From the posting: a role at Stripe")).toBeNull();
    expect(screen.queryByText("01 · Official job posting")).toBeNull();
    expect(screen.getByText("01 · Jobs list")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send referral request" }).getAttribute("aria-disabled")).toBeNull();
  });

  // D-17100 (ASK-link-checking-hint): while the preview is pending, the field says "Checking the link…"
  // (as /start does), never the unlisted sentence that tells the seeker to leave /ask; a settled answer
  // with no company shows the unlisted sentence.
  it("shows Checking the link… while the job-link preview is pending, then the unlisted sentence once it settles with no company (D-17100)", async () => {
    const BOARD_LINK = "https://boards.greenhouse.io/wipro/jobs/42";
    let settlePreview: (reply: { status: number; body: unknown }) => void = () => {};
    const previewReply = new Promise<{ status: number; body: unknown }>(resolve => { settlePreview = resolve; });
    stub({ preview: () => previewReply });
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    fillLink(BOARD_LINK);
    expect(await screen.findByText(CHECKING_JOB_LINK_HINT)).toBeTruthy();
    expect(screen.queryByText(UNLISTED_COMPANY_HINT)).toBeNull();
    await act(async () => {
      settlePreview({ status: 200, body: { canonicalUrl: BOARD_LINK, status: "fresh", employerConfidence: "ambiguous", fetched: false, reason: "We couldn’t place this link." } });
    });
    expect(await screen.findByText(UNLISTED_COMPANY_HINT)).toBeTruthy();
    expect(screen.queryByText(CHECKING_JOB_LINK_HINT)).toBeNull();
  });

  it("shows Checking the link… while the preview is pending, then the posting line once it names the company (D-17100)", async () => {
    const BOARD_LINK = "https://boards.greenhouse.io/wipro/jobs/42";
    let settlePreview: (reply: { status: number; body: unknown }) => void = () => {};
    const previewReply = new Promise<{ status: number; body: unknown }>(resolve => { settlePreview = resolve; });
    stub({ preview: () => previewReply });
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    fillLink(BOARD_LINK);
    expect(await screen.findByText(CHECKING_JOB_LINK_HINT)).toBeTruthy();
    expect(screen.queryByText(UNLISTED_COMPANY_HINT)).toBeNull();
    await act(async () => {
      settlePreview({ status: 200, body: { canonicalUrl: BOARD_LINK, status: "fresh", employerConfidence: "verified", companyDomain: "wipro.com", companyName: "Wipro", roleTitle: "Product Designer", fetched: true } });
    });
    expect(await screen.findByText("From the posting: Product Designer at Wipro")).toBeTruthy();
    expect(screen.queryByText(CHECKING_JOB_LINK_HINT)).toBeNull();
  });

  it("shows Checking the link… on a cold /ask?jobUrl= load while the company directory is pending (D-17100)", async () => {
    const OWN_LINK = "https://careers.wipro.com/jobs/1234567-product-designer";
    localStorage.setItem(ASK_PREFILL_KEY, JSON.stringify({ companySlug: null, targetRoleUrl: OWN_LINK, note: "", savedAt: Date.now() }));
    let settleDirectory: (directory: CompanyDirectoryResponse) => void = () => {};
    const directoryReply = new Promise<CompanyDirectoryResponse>(resolve => { settleDirectory = resolve; });
    stub({ directory: () => directoryReply });
    renderPage();
    expect(await screen.findByText(CHECKING_JOB_LINK_HINT)).toBeTruthy();
    expect(screen.queryByText(UNLISTED_COMPANY_HINT)).toBeNull();
    // The preview settles (404 -> no preview) well inside this wait; the directory is still pending, so the
    // field must still say Checking, not the unlisted sentence.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 550)); });
    expect(screen.getByText(CHECKING_JOB_LINK_HINT)).toBeTruthy();
    expect(screen.queryByText(UNLISTED_COMPANY_HINT)).toBeNull();
    await act(async () => { settleDirectory(ALL_OPEN); });
    expect(await screen.findByText("Matches Wipro’s careers site")).toBeTruthy();
    expect(screen.queryByText(CHECKING_JOB_LINK_HINT)).toBeNull();
  });

  it("still blocks Send for a Workday link with no catalog match", async () => {
    const noMatch = { canonicalUrl: CISCO_WORKDAY, status: "unreachable", employerConfidence: "unreachable", fetched: false, companySuggestion: { name: "Cisco", domain: "cisco.com" }, reason: "We couldn't read this link", recoveryAction: "Choose the company that posted it." };
    const fetchMock = stub({ directory: WITH_CISCO, preview: () => ({ status: 200, body: noMatch }) });
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    const link = fillLink(CISCO_WORKDAY);
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/job-link/preview")).toBe(true));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(link.getAttribute("aria-invalid")).toBe("true");
    const field = link.closest("[data-testid='goal-field']") as HTMLElement;
    expect(within(field).getByTestId("goal-field-error").textContent).toBe(UNREADABLE_JOB_LINK_HINT);
    expect(screen.getByTestId("ask-send-guidance").textContent).toBe(UNREADABLE_JOB_LINK_HINT);
    expect(screen.getByRole("button", { name: "Send referral request" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("keeps typed reasons when choosing a company and role for an unreadable link, before sign-in", async () => {
    authState.isSignedIn = false;
    stub();
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    fillLink("https://www.linkedin.com/jobs/view/1234567890/");
    fillReasons();
    expect(screen.getByTestId("ask-send-guidance").textContent).toBe(UNREADABLE_JOB_LINK_HINT);
    expect(screen.getByRole("button", { name: "Sign in and send" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByText(/Select the company listed on the job/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Choose a company and role" }));
    expect(go).toHaveBeenCalledWith("/explore");
    expect(signIn).not.toHaveBeenCalled();
    const saved = JSON.parse(localStorage.getItem(ASK_PREFILL_KEY) ?? "null") as Record<string, unknown>;
    expect(saved).toMatchObject({
      companySlug: null,
      targetRoleUrl: "",
      note: "Led a checkout redesign that cut drop-off 18%.\nShipped a design system used by 40 teams.\nBuilt the onboarding flow end to end.",
    });
    expect(saved).not.toHaveProperty("discoveredCompany");
    expect(saved).not.toHaveProperty("opportunityId");
  });

  it("says so and stays on /ask when it cannot keep the reasons while choosing a company", async () => {
    authState.isSignedIn = false;
    stub();
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    fillLink("https://www.linkedin.com/jobs/view/1234567890/");
    fillReasons();
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("storage blocked"); });
    try {
      fireEvent.click(screen.getByRole("button", { name: "Choose a company and role" }));
      expect((await screen.findByRole("alert")).textContent).toBe("We could not keep your reasons on this device. Allow tab storage and try again.");
      expect(go).not.toHaveBeenCalled();
    } finally {
      setItem.mockRestore();
    }
  });

  it("keeps composing behind sign-in and hands the draft to sign-in on send", async () => {
    authState.isSignedIn = false;
    stub();
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    expect(screen.getByText("You’ll sign in before it’s sent. We keep your link and reasons.")).toBeTruthy();
    fillLink();
    fillReasons();
    fireEvent.click(screen.getByRole("button", { name: "Sign in and send" }));
    await waitFor(() => expect(signIn).toHaveBeenCalledWith("/ask"));
    const saved = JSON.parse(localStorage.getItem(ASK_PREFILL_KEY) ?? "null");
    expect(saved).toMatchObject({ targetRoleUrl: "https://careers.wipro.com/jobs/1234567-product-designer" });
    expect(posts(vi.mocked(globalThis.fetch as never) as never)).toEqual([]);
  });

  it("shows the signed-out evidence line on /ask instead of an endless loading line", async () => {
    authState.isSignedIn = false;
    stub();
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    const group = screen.getByRole("group", { name: "Evidence for referrers" });
    expect(group.textContent).toContain("Sign in to add verified past employers and share them with a request.");
    expect(group.textContent).not.toContain("Loading your verified employers…");
    expect(group.textContent).not.toContain("No verified past employers yet");
    fillLink();
    fireEvent.click(within(group).getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(signIn).toHaveBeenCalledWith("/ask"));
    const saved = JSON.parse(localStorage.getItem(ASK_PREFILL_KEY) ?? "null");
    expect(saved).toMatchObject({ targetRoleUrl: "https://careers.wipro.com/jobs/1234567-product-designer" });
  });

  it("picks up the sign-in handoff prefill for its company and clears it once sent", async () => {
    const fetchMock = stub();
    localStorage.setItem(ASK_PREFILL_KEY, JSON.stringify({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1234567-product-designer", note: "Led a checkout redesign that cut drop-off 18%.\nShipped a design system used by 40 teams.", savedAt: Date.now() }));
    renderPage();
    await waitFor(() => expect((screen.getByLabelText("Job link") as HTMLInputElement).value).toBe("https://careers.wipro.com/jobs/1234567-product-designer"));
    expect((screen.getByPlaceholderText(/One result/) as HTMLTextAreaElement).value).toBe("Led a checkout redesign that cut drop-off 18%.");
    expect((screen.getByPlaceholderText(/Another result/) as HTMLTextAreaElement).value).toBe("Shipped a design system used by 40 teams.");
    expect(await screen.findByTestId("goal-verified-mark")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(localStorage.getItem(ASK_PREFILL_KEY)).toBeNull();
  });

  it("an ask from a posted role says the poster sees it first and sends the post id", async () => {
    const fetchMock = stub();
    window.history.replaceState(null, "", "/ask?post=91&job=https%3A%2F%2Fcareers.wipro.com%2Fjobs%2F1234567-product-designer");
    renderPage();
    await waitFor(() => expect((screen.getByLabelText("Job link") as HTMLInputElement).value).toBe("https://careers.wipro.com/jobs/1234567-product-designer"));
    expect(screen.getByText("The employee who posted this role sees your referral request first, for 24 hours. After that, other verified referrers at the company can pick it up.")).toBeTruthy();
    fillReasons();
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    await screen.findByRole("status");
    const call = posts(fetchMock as never)[0] as unknown as [string, { body: string }];
    expect(JSON.parse(call[1].body)).toMatchObject({ opportunityId: 91, companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1234567-product-designer" });
  });

  // RULES-post-release-truth (D-517 (4), D-71000): a rules post stays with its poster alone; the composer
  // must not promise a 24-hour colleague release it never makes.
  it("a rules post replaces the first-look release sentence with the poster-decides-alone truth", async () => {
    const rules = [{ kind: "check" as const, text: "Meet every must-have in the job post" }];
    const rulesPost = {
      id: 91, companyDomain: "wipro.com", kind: "hiring_now", roleTitle: "Product Designer",
      targetRoleUrl: "https://careers.wipro.com/jobs/1234567-product-designer", location: null, compensation: null,
      walkInAt: null, walkInEndsAt: null, postedAt: "2026-12-20T00:00:00.000Z", expiresAt: "2027-01-20T00:00:00.000Z",
      poster: { kind: "anonymous" }, rules, rulesVersion: computeOpportunityRulesVersion(rules),
    };
    stub({ opportunities: [rulesPost] });
    window.history.replaceState(null, "", "/ask?post=91&job=https%3A%2F%2Fcareers.wipro.com%2Fjobs%2F1234567-product-designer");
    renderPage();
    const line = "The employee who posted this role sees your referral request and decides it alone, because the post has rules. If they pass, it closes with the line they give and does not open to other verified referrers at the company.";
    await waitFor(() => expect(screen.getByText(line)).toBeTruthy());
    expect(screen.queryByText(/for 24 hours\. After that, other verified referrers at the company can pick it up\./)).toBeNull();
  });

  it("sends the live contract: idempotency key, composed note, setup resume, and the sent state with See my referrals", async () => {
    const fetchMock = stub();
    renderPage();
    fillLink();
    fillReasons();
    await screen.findByTestId("goal-verified-mark");
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    const status = await screen.findByRole("status");
    expect(within(status).getByRole("heading", { name: "Referral request sent to Wipro." })).toBeTruthy();
    expect(within(status).getByTestId("goal-status").textContent).toContain("Waiting");
    expect(within(status).getByText(/It reached verified wipro\.com employees\./)).toBeTruthy();
    expect(within(status).getByRole("link", { name: "See my referrals" }).getAttribute("href")).toBe("/requests");
    expect(within(status).getByRole("link", { name: "Ask another company" }).getAttribute("href")).toBe("/explore");
    const call = posts(fetchMock as never)[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(call[1].headers["Idempotency-Key"]).toMatch(/^[\x21-\x7E]{16,64}$/);
    expect(JSON.parse(call[1].body)).toMatchObject({
      targetRoleUrl: "https://careers.wipro.com/jobs/1234567-product-designer",
      attachmentIds: [77],
      companySlug: "wipro",
      candidateMessage: "Led a checkout redesign that cut drop-off 18%.\nShipped a design system used by 40 teams.\nBuilt the onboarding flow end to end.",
    });
  });

  it("rejects an unsupported resume type before any upload", async () => {
    const fetchMock = stub();
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    const picker = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(picker, { target: { files: [new File(["x"], "resume.txt", { type: "text/plain" })] } });
    expect(screen.getByText(/Use a PDF, Word document, PNG, or JPEG resume/)).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/uploads"))).toBe(false);
  });

  it("saves a draft for the resolved company", async () => {
    const fetchMock = stub();
    renderPage();
    fillLink();
    fillReasons();
    await screen.findByTestId("goal-verified-mark");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByRole("button", { name: "Draft saved" });
    const put = fetchMock.mock.calls.find(([url, init]) => String(url) === "/api/ask-drafts" && (init as RequestInit | undefined)?.method === "PUT");
    expect(JSON.parse(String((put as unknown as [string, { body: string }])[1].body))).toMatchObject({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1234567-product-designer" });
  });
});

// The goal redesign (D-048-p3-live-review-find, D-150/D-167): the ask page
// opens with the goal line, holds its single black commit inside one "Your
// next step" block, states the cost from the shared money copy with the full
// money sentence, and never shows a composer while sign-in is still loading.
describe("Goal redesign of /ask", () => {
  // The contract pieces (GOAL_UI_COVERAGE §1) on the rendered page. §1.7's
  // assertGoalPage h1-count is NOT asserted: the goal shell renders a second
  // h1 of its own (GoalShell.tsx:150, foundation-owned), the recorded blocker
  // that keeps every GoalAppShell page from claiming §1.7.
  const assertGoalPieces = (container: HTMLElement, goalLine: string) => {
    const pageH1s = Array.from(container.querySelectorAll("h1")).filter(h1 => h1.textContent === goalLine);
    expect(pageH1s).toHaveLength(1);
    const regions = Array.from(container.querySelectorAll(`section[aria-labelledby="${GOAL_NEXT_STEP_HEADING_ID}"]`));
    expect(regions).toHaveLength(1);
    const primaries = Array.from(container.querySelectorAll("[data-g-primary]"));
    expect(primaries).toHaveLength(1);
    expect(regions[0].contains(primaries[0])).toBe(true);
  };

  it("meets the goal contract with no company resolved", async () => {
    stub();
    const { container } = renderPage();
    expect(await screen.findByRole("heading", { name: "Get referred." })).toBeTruthy();
    assertGoalPieces(container, "Get referred.");
  });

  it("meets the goal contract with the prefill's company resolved", async () => {
    localStorage.setItem(ASK_PREFILL_KEY, JSON.stringify({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/9", note: "Shipped payments at scale.", savedAt: Date.now() }));
    stub();
    const { container } = renderPage();
    expect(await screen.findByRole("heading", { name: "Get referred at Wipro." })).toBeTruthy();
    assertGoalPieces(container, "Get referred at Wipro.");
  });

  it("renders the composer while sign-in resolves, keeps the way back, and waits only on the commit", async () => {
    authState.isLoaded = false;
    stub();
    renderPage();
    // The job link, the resume and the reasons do not depend on who is signed in (owner, 21 Dec 2026), so the
    // form is usable from the first paint; an empty frame with no way back was the worst version of the wait.
    expect(screen.getByLabelText(/Job link/)).toBeTruthy();
    // What the session decides waits for it, and says what is being checked rather than guessing (packet item 5:
    // no send is offered under an unresolved identity).
    expect(screen.getByTestId("ask-auth-pending").textContent).toContain("Checking sign-in");
    expect(screen.queryByRole("button", { name: /Send/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Sign in and send/ })).toBeNull();
    expect(screen.queryByText(/You’ll sign in before it’s sent/)).toBeNull();
    expect(screen.getByTestId("goal-ask-cost").textContent).toContain("once sign-in is checked");
    expect(screen.getByRole("link", { name: /All companies/ }).getAttribute("href")).toBe("/explore");
  });

  it("states the cost with the full money sentence beside the commit", async () => {
    stub();
    renderPage();
    expect(await screen.findByTestId("goal-ask-cost")).toBeTruthy();
    expect(screen.getByText(MONEY_SENTENCE)).toBeTruthy();
  });

  it("says which resume file is attached before sending, from the profile by default", async () => {
    stub();
    renderPage();
    expect(await screen.findByText("ada-resume.pdf")).toBeTruthy();
    expect(screen.getByText(/Attached resume: ada-resume\.pdf/)).toBeTruthy();
  });

  it("D-477: frames the composer with numbered 01/02/03 sections and Before-you-send guarantee copy", async () => {
    stub();
    renderPage();
    expect(await screen.findByText("01 · Official job posting")).toBeTruthy();
    expect(screen.getByText("02 · Who can review it")).toBeTruthy();
    expect(screen.getByText("03 · Resume (locked until accepted)")).toBeTruthy();
    expect(screen.getByText("04 · Strong-fit note")).toBeTruthy();
    expect(screen.getByText("Before you send:")).toBeTruthy();
  });
});

describe("Ask page answer-time context (D-438, switch off)", () => {
  it("off: no answer-time call and no answer-time words, with or without a resolved company", async () => {
    const fetchMock = stub();
    const reads = answerTime(fetchMock, () => ANSWER_SHOWN);
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    fillLink();
    await screen.findByTestId("goal-verified-mark");
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toMatch(/^Uses 1/));
    expect(screen.queryByTestId("answer-time")).toBeNull();
    expect(reads()).toEqual([]);
  });

  it("on: before a company is known the page shows the neutral line and reads nothing", async () => {
    waitTime.on = true;
    const fetchMock = stub();
    const reads = answerTime(fetchMock, () => ANSWER_SHOWN);
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    expect(screen.getByTestId("answer-time").textContent).toBe(ANSWER_SPARSE);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(reads()).toEqual([]);
  });

  it("on: once the job link resolves the company, its answer time is read once and shown after the cost", async () => {
    waitTime.on = true;
    const fetchMock = stub();
    const reads = answerTime(fetchMock, () => ANSWER_SHOWN);
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    fillLink();
    await waitFor(() => expect(screen.getByTestId("answer-time").getAttribute("data-state")).toBe("shown"));
    const shown = screen.getByTestId("answer-time");
    expect(shown.textContent).toContain("the median first answer at Wipro was 5 hours after a request reached verified employees");
    expect(screen.getByTestId("goal-ask-cost").compareDocumentPosition(shown) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(reads()).toEqual(["/api/company-response-time?companySlug=wipro"]);
    expect(screen.getAllByRole("button", { name: "Send referral request" })).toHaveLength(1);
  });

  it("on: a failed answer-time read leaves the send contract untouched", async () => {
    waitTime.on = true;
    const fetchMock = stub();
    answerTime(fetchMock, () => ANSWER_DOWN);
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    fillLink();
    fillReasons();
    await screen.findByText("ada-resume.pdf");
    expect((await screen.findByTestId("answer-time-unavailable")).textContent).toContain(ANSWER_UNAVAILABLE);
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 1 from your balance when a verified employee can see it"));
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
    const init = posts(fetchMock)[0][1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      targetRoleUrl: "https://careers.wipro.com/jobs/1234567-product-designer",
      attachmentIds: [77],
      candidateMessage: "Led a checkout redesign that cut drop-off 18%.\nShipped a design system used by 40 teams.\nBuilt the onboarding flow end to end.",
      companySlug: "wipro",
    });
    expect(init.headers).toMatchObject({ "Idempotency-Key": expect.stringMatching(/^[0-9a-f-]{36}$/) });
  });
});

describe("Ask composer presence (D-832)", () => {
  it("shows the as-they-join line and explainer when the company has no verified referrer yet", async () => {
    stub({ company: { ...company("wipro"), referrerPresence: "none" } });
    renderPage();
    fillLink();
    expect(await screen.findByTestId("goal-verified-mark")).toBeTruthy();
    expect(screen.getByTestId("goal-verified-mark").textContent).toContain("Only verified Wipro employees can see it");
    expect(await screen.findByText("No one at Wipro can review your request yet, but you can still send it.")).toBeTruthy();
    expect(screen.getByTestId("ask-waiting-explainer").textContent).toBe("Send your request now. It goes to verified Wipro employees as they join SkipWait, and nothing is spent until one can see it.");
  });

  it("keeps the mark only when referrers are present", async () => {
    stub({ company: { ...company("wipro"), referrerPresence: "present" } });
    renderPage();
    fillLink();
    expect(await screen.findByTestId("goal-verified-mark")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Matches Wipro’s careers site")).toBeTruthy());
    expect(screen.queryByText(/goes to Wipro employees as they join/)).toBeNull();
    expect(screen.queryByTestId("ask-waiting-explainer")).toBeNull();
  });

  it("keeps the mark only while the company detail is loading", async () => {
    const fetchMock = stub();
    const rest = fetchMock.getMockImplementation() as (input: string, init?: RequestInit) => Promise<ReturnType<typeof json>>;
    fetchMock.mockImplementation(async (input: string, init?: RequestInit) => {
      if (String(input).startsWith("/api/companies/")) return new Promise<ReturnType<typeof json>>(() => undefined);
      return rest(input, init);
    });
    renderPage();
    fillLink();
    expect(await screen.findByTestId("goal-verified-mark")).toBeTruthy();
    expect(screen.queryByText(/goes to Wipro employees as they join/)).toBeNull();
    expect(screen.queryByTestId("ask-waiting-explainer")).toBeNull();
  });

  it("keeps the mark only when the company detail read fails", async () => {
    const fetchMock = stub();
    const rest = fetchMock.getMockImplementation() as (input: string, init?: RequestInit) => Promise<ReturnType<typeof json>>;
    fetchMock.mockImplementation(async (input: string, init?: RequestInit) => {
      if (String(input).startsWith("/api/companies/")) return json(503, { error: "unavailable" });
      return rest(input, init);
    });
    renderPage();
    fillLink();
    expect(await screen.findByTestId("goal-verified-mark")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Matches Wipro’s careers site")).toBeTruthy());
    expect(screen.queryByText(/goes to Wipro employees as they join/)).toBeNull();
    expect(screen.queryByTestId("ask-waiting-explainer")).toBeNull();
  });
});

describe("Ask composer refer-me-here control (D-1700000)", () => {
  it("mounts the one-tap control when the company has no verified referrer and posts the ask source", async () => {
    const fetchMock = stub({ company: { ...company("wipro"), referrerPresence: "none" } });
    const rest = fetchMock.getMockImplementation() as (input: string, init?: RequestInit) => Promise<ReturnType<typeof json>>;
    fetchMock.mockImplementation(async (input: string, init?: RequestInit) => {
      if (String(input) === "/api/company-referral-demand" && init?.method === "POST") {
        return json(200, { companySlug: "wipro", alreadySaved: false, message: companyReferralDemandMessage("Wipro") });
      }
      return rest(input, init);
    });
    renderPage();
    fillLink();
    expect(await screen.findByTestId("ask-waiting-explainer")).toBeTruthy();
    const button = await screen.findByRole("button", { name: "Refer me here" });
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByTestId("company-refer-me-here-message").textContent).toBe(companyReferralDemandMessage("Wipro")));
    const calls = fetchMock.mock.calls.filter(([url, init]) => String(url) === "/api/company-referral-demand" && (init as RequestInit | undefined)?.method === "POST");
    expect(calls).toHaveLength(1);
    expect(JSON.parse(String((calls[0][1] as RequestInit).body))).toEqual({ companySlug: "wipro", companyName: "Wipro", source: "ask" });
  });

  it("shows no refer-me-here control when the company has a verified referrer", async () => {
    stub({ company: { ...company("wipro"), referrerPresence: "present" } });
    renderPage();
    fillLink();
    await waitFor(() => expect(screen.getByText("Matches Wipro’s careers site")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Refer me here" })).toBeNull();
  });
});

describe("Ask keyboard clearance (issue #5219)", () => {
  it("hides the phone bottom bar while the soft keyboard is open so the Send button is clear", async () => {
    stub();
    const listeners = new Map<string, Set<() => void>>();
    const viewport = {
      height: 692, width: 384, offsetTop: 0,
      addEventListener(type: string, listener: () => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(listener);
      },
      removeEventListener(type: string, listener: () => void) { listeners.get(type)?.delete(listener); },
    };
    const originalInnerHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
    const originalClientHeight = Object.getOwnPropertyDescriptor(document.documentElement, "clientHeight");
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 692 });
    Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 692 });
    try {
      renderPage();
      await waitFor(() => expect(screen.getByRole("button", { name: "Send referral request" })).toBeTruthy());
      expect(document.querySelector("[data-goal-bottom-bar]")).not.toBeNull();
      act(() => {
        viewport.height = 382;
        for (const listener of Array.from(listeners.get("resize") ?? [])) listener();
      });
      expect(document.querySelector("[data-goal-bottom-bar]")).toBeNull();
      expect(screen.getByRole("button", { name: "Send referral request" })).toBeTruthy();
      act(() => {
        viewport.height = 692;
        for (const listener of Array.from(listeners.get("resize") ?? [])) listener();
      });
      expect(document.querySelector("[data-goal-bottom-bar]")).not.toBeNull();
    } finally {
      delete (window as { visualViewport?: unknown }).visualViewport;
      if (originalInnerHeight) Object.defineProperty(window, "innerHeight", originalInnerHeight);
      if (originalClientHeight) Object.defineProperty(document.documentElement, "clientHeight", originalClientHeight);
    }
  });
});

// ASK-own-job-page-link (owner, 2 Jan 2027): a seeker who copies the address of a SkipWait job page
// into Ask used to get "Get referred at skipwait.me" with "Only verified skipwait.me employees can see
// it", plus a green "Matches skipwait.me's careers site" stacked on a red "This posting looks like
// Relling's, not skipwait.me's" in the same field. The address names a catalog posting, so the employer
// is the posting's company (the preview route reads it from the catalog, as D-866 does on the server),
// and the field shows one verdict, not a pass and a fail.
describe("Ask: a pasted SkipWait job page link (ASK-own-job-page-link)", () => {
  const RELLING: PublicCompany = {
    slug: "relling", name: "Relling", initials: "R", industry: "Technology", location: "San Francisco",
    functions: ["Engineering"], blurb: "Fixture company.", domains: ["relling.co"], openToReferrals: true,
  };
  const WITH_RELLING = directoryOf([...LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)), RELLING]);
  const OWN_JOB_PAGE = "https://skipwait.me/jobs/986749-la-account-executive-shipbuilding-maritime";
  const CATALOG_PREVIEW = {
    canonicalUrl: OWN_JOB_PAGE,
    status: "fresh",
    employerConfidence: "verified",
    companyDomain: "relling.co",
    companyName: "Relling",
    roleTitle: "(LA) Account Executive, Shipbuilding & Maritime",
    fetched: false,
    catalogListed: true,
    reason: "This role is listed in our job catalog.",
    recoveryAction: "Continue to your resume.",
  };

  it("addresses the ask to the posting's employer and shows one verdict, not skipwait.me", async () => {
    stub({ directory: WITH_RELLING, preview: () => ({ status: 200, body: CATALOG_PREVIEW }) });
    renderPage();
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred." })).toBeTruthy());
    fillLink(OWN_JOB_PAGE);

    // The employer in the goal line and in the coverage line: the posting's company, not the site.
    await waitFor(() => expect(page().getByRole("heading", { name: "Get referred at Relling." })).toBeTruthy());
    expect(page().getByText("Only verified Relling employees can see it")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Get referred at skipwait.me." })).toBeNull();
    expect(screen.queryByText("Only verified skipwait.me employees can see it")).toBeNull();

    // One verdict under the field: the posting line. No pass and no mismatch stacked beside it.
    await waitFor(() => expect(screen.getByTestId("job-link-from-posting").textContent)
      .toBe("From the posting: (LA) Account Executive, Shipbuilding & Maritime at Relling"));
    expect(screen.queryByText(/Matches skipwait\.me/)).toBeNull();
    expect(screen.queryByText(/looks like/)).toBeNull();
  });
});
