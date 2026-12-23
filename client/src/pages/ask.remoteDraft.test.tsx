// @vitest-environment jsdom
// ASK-draft-role-match (D-1162): choosing a new job keeps that role's form when an older account
// draft loads. The screen shows the chosen job's company, link and reasons from the first paint to
// after both the directory and the account-draft reads settle; the old draft fills only untouched
// fields and only for its own normalized role.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_PREFILL_KEY, saveAskPrefill } from "@/lib/askPrefill";
import { resetJobLinkPreviewForTests } from "./explore/jobLinkPrefill";
import { jobsResultsAskHref, prepareJobsResultsReferral } from "./jobs/jobsResultsClient";
import Ask from "./Ask";

vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => null }));

const { go } = vi.hoisted(() => ({ go: vi.fn() }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "user-7", getToken: async () => "test-token" }),
  useUser: () => ({ user: { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => [window.location.pathname, go],
  useSearch: () => window.location.search,
  useRoute: () => [true, {}],
}));

const WIPRO_LINK = "https://careers.wipro.com/jobs/1234567-product-designer";
const WIPRO_LINK_B = "https://careers.wipro.com/jobs/7654321-data-analyst";
const TCS_LINK = "https://careers.tcs.com/jobs/777-senior-engineer";
const HOSTED_LINK = "https://boards.greenhouse.io/tcs/jobs/4242";

const DIRECTORY = [
  { slug: "wipro", name: "Wipro", initials: "WI", industry: "Technology", location: "Global", functions: ["Design"], blurb: "Wipro.", domains: ["wipro.com"], referrerPresence: "present" },
  { slug: "tcs", name: "TCS", initials: "TC", industry: "Technology", location: "Global", functions: ["Engineering"], blurb: "TCS.", domains: ["tcs.com"], referrerPresence: "present" },
];

const DESIGN_REASONS = [
  "I designed the checkout flow that lifted conversion 12% at my last company.",
  "I ran the design system for a payments team of 40 engineers.",
  "I shipped three A/B tested improvements to onboarding.",
];

const DRAFT = {
  companySlug: "wipro",
  targetRoleUrl: WIPRO_LINK,
  note: DESIGN_REASONS.join("\n"),
  updatedAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
};

const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

type Stub = { draft?: typeof DRAFT | null; holdDraft?: () => Promise<void>; preview?: Promise<void> | null };

function stubFetch(options: Stub = {}) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    if (path === "/api/companies") return json(200, { companies: DIRECTORY, openCount: 2 });
    if (path.startsWith("/api/companies/")) {
      const slug = path.split("/")[3] ?? "";
      const company = DIRECTORY.find(item => item.slug === slug);
      return company ? json(200, { company }) : json(404, { error: "not found" });
    }
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, { goal: "", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "", resume: { id: 77, fileName: "ada-resume.pdf" } });
    if (path === "/api/ask-drafts" && (init?.method ?? "GET") === "GET") {
      if (options.holdDraft) await options.holdDraft();
      return json(200, { draft: options.draft === undefined ? DRAFT : options.draft });
    }
    if (path === "/api/job-link/preview") {
      if (options.preview) await options.preview;
      return json(200, { canonicalUrl: HOSTED_LINK, status: "fresh", employerConfidence: "verified", companyDomain: "tcs.com", companyName: "TCS", roleTitle: "Senior engineer", fetched: true });
    }
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Ask /></QueryClientProvider>);
const linkInput = () => screen.getByLabelText("Job link") as HTMLInputElement;
const reasonValues = () => screen.getAllByTestId("goal-reason-input").map(node => (within(node).getByRole("textbox") as HTMLTextAreaElement).value);
const audience = (name: string) => screen.queryByText(`Only verified ${name} employees can see it`);

/** The composer handoff /jobs writes when the seeker picks a role (companySlug null, validated link, empty note). */
function pickJob(link: string) {
  prepareJobsResultsReferral(link);
  window.history.replaceState({}, "", jobsResultsAskHref(link));
}

beforeEach(() => {
  go.mockReset();
  resetJobLinkPreviewForTests();
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/ask");
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("ASK-draft-role-match (D-1162): a chosen role keeps its form when an older account draft loads", () => {
  it("keeps the picked TCS role when the account draft answers late", async () => {
    const hold = Promise.withResolvers<void>();
    stubFetch({ holdDraft: () => hold.promise });
    pickJob(TCS_LINK);
    renderPage();
    await waitFor(() => expect(linkInput().value).toBe(TCS_LINK));
    await waitFor(() => expect(audience("TCS")).toBeTruthy());
    expect(reasonValues()).toEqual(["", "", ""]);
    hold.resolve();
    // Let both account-draft reads and the directory read settle before checking the form.
    await waitFor(() => expect(screen.queryByTestId("ask-auth-pending")).toBeNull());
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(linkInput().value).toBe(TCS_LINK);
    expect(audience("TCS")).toBeTruthy();
    expect(audience("Wipro")).toBeNull();
    expect(reasonValues()).toEqual(["", "", ""]);
  });

  it("keeps the picked TCS role when the account draft answers at once", async () => {
    stubFetch();
    pickJob(TCS_LINK);
    renderPage();
    await waitFor(() => expect(linkInput().value).toBe(TCS_LINK));
    await waitFor(() => expect(audience("TCS")).toBeTruthy());
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(audience("Wipro")).toBeNull();
    expect(reasonValues()).toEqual(["", "", ""]);
  });

  it("keeps a chosen role that shares the company but is not the draft's role", async () => {
    stubFetch();
    pickJob(WIPRO_LINK_B);
    renderPage();
    await waitFor(() => expect(linkInput().value).toBe(WIPRO_LINK_B));
    await waitFor(() => expect(audience("Wipro")).toBeTruthy());
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(linkInput().value).toBe(WIPRO_LINK_B);
    expect(reasonValues()).toEqual(["", "", ""]);
  });

  it("restores the account draft on plain /ask", async () => {
    stubFetch();
    renderPage();
    await waitFor(() => expect(linkInput().value).toBe(WIPRO_LINK));
    await waitFor(() => expect(audience("Wipro")).toBeTruthy());
    expect(reasonValues()).toEqual(DESIGN_REASONS);
  });

  it("keeps a fresh pick fresh when there is no account draft", async () => {
    stubFetch({ draft: null });
    pickJob(TCS_LINK);
    renderPage();
    await waitFor(() => expect(linkInput().value).toBe(TCS_LINK));
    await waitFor(() => expect(audience("TCS")).toBeTruthy());
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(reasonValues()).toEqual(["", "", ""]);
  });

  it("fills untouched reasons from the draft when the chosen role is the same normalized role", async () => {
    stubFetch({ draft: { ...DRAFT, targetRoleUrl: "https://Careers.Wipro.com/jobs/1234567-product-designer#apply" } });
    pickJob(WIPRO_LINK);
    renderPage();
    await waitFor(() => expect(linkInput().value).toBe(WIPRO_LINK));
    await waitFor(() => expect(reasonValues()).toEqual(DESIGN_REASONS));
    expect(audience("Wipro")).toBeTruthy();
  });

  it("keeps the seeker's own words, including a deliberately cleared reason, across a late draft read", async () => {
    const hold = Promise.withResolvers<void>();
    stubFetch({ holdDraft: () => hold.promise, draft: { ...DRAFT, targetRoleUrl: WIPRO_LINK } });
    pickJob(WIPRO_LINK);
    renderPage();
    await waitFor(() => expect(linkInput().value).toBe(WIPRO_LINK));
    const first = within(screen.getAllByTestId("goal-reason-input")[0]!).getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(first, { target: { value: "My own first reason." } });
    fireEvent.change(first, { target: { value: "" } });
    hold.resolve();
    await waitFor(() => expect(screen.queryByTestId("ask-auth-pending")).toBeNull());
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(reasonValues()).toEqual(["", "", ""]);
  });

  it("keeps the draft's words when the seeker typed nothing", async () => {
    stubFetch({ draft: { ...DRAFT, targetRoleUrl: WIPRO_LINK } });
    pickJob(WIPRO_LINK);
    renderPage();
    await waitFor(() => expect(reasonValues()).toEqual(DESIGN_REASONS));
  });

  it("leaves a pending hosted-link preview unresolved instead of borrowing the draft's company", async () => {
    const preview = Promise.withResolvers<void>();
    stubFetch({ preview: preview.promise });
    pickJob(HOSTED_LINK);
    renderPage();
    await waitFor(() => expect(linkInput().value).toBe(HOSTED_LINK));
    await new Promise(resolve => setTimeout(resolve, 40));
    // The old Wipro draft must not name the company while the hosted link is unresolved.
    expect(audience("Wipro")).toBeNull();
    expect(reasonValues()).toEqual(["", "", ""]);
    preview.resolve();
    await waitFor(() => expect(audience("TCS")).toBeTruthy());
    expect(audience("Wipro")).toBeNull();
    expect(reasonValues()).toEqual(["", "", ""]);
  });

  it("keeps the chosen link when a stored prefill carries no company", async () => {
    stubFetch();
    saveAskPrefill({ companySlug: null, targetRoleUrl: TCS_LINK, note: "" });
    window.history.replaceState({}, "", "/ask");
    renderPage();
    await waitFor(() => expect(linkInput().value).toBe(TCS_LINK));
    await waitFor(() => expect(audience("TCS")).toBeTruthy());
    expect(audience("Wipro")).toBeNull();
    expect(reasonValues()).toEqual(["", "", ""]);
    expect(window.localStorage.getItem(ASK_PREFILL_KEY)).toContain(TCS_LINK);
  });
});
