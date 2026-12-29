// @vitest-environment jsdom
// Receiver proof for "Preserve the job link from start through the ask form":
// the /start hand-off (referral draft + company confirmation binding written by
// Onboarding.begin, routed via /request) must fill the real ask form's link
// field. Lowest precedence, confirmation-bound, one-hour freshness, and stale
// or mismatched hand-offs are cleaned up instead of applied.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_PREFILL_KEY } from "@/lib/askPrefill";
import { clearPrivateReferralBrowserData } from "@/lib/logoutPrivacy";
import { resetJobLinkPreviewForTests } from "./explore/jobLinkPrefill";
import { UNREADABLE_JOB_LINK_HINT } from "./explore/findModel";
import Ask from "./Ask";
import GoalStart from "./goal/start/GoalStart";

vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => null }));

const { go, authState, signIn } = vi.hoisted(() => ({
  go: vi.fn(),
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
  useSearch: () => "",
  useRoute: () => [true, {}],
}));
vi.mock("./explore/signInHandoff", async importOriginal => ({
  ...await importOriginal<typeof import("./explore/signInHandoff")>(),
  goToSeekerSignIn: signIn,
}));

const LINK = "https://careers.wipro.com/jobs/1234567-product-designer";
const DRAFT_KEY = "skipwait-pwa-referral-draft";
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

function stubFetch(withPreview = false) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    if (path === "/api/companies") return json(200, { companies: [], openCount: 0 });
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, { goal: "", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "", resume: { id: 77, fileName: "ada-resume.pdf" } });
    if (path === "/api/ask-drafts" && (init?.method ?? "GET") === "GET") return json(200, { draft: null });
    if (withPreview && path === "/api/job-link/preview") return json(200, { canonicalUrl: LINK, status: "fresh", employerConfidence: "verified", companyDomain: "wipro.com", companyName: "Wipro", roleTitle: "Product designer", fetched: true });
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function writeHandoff(updatedAt: number, canonicalUrl: string | null = LINK) {
  localStorage.setItem(DRAFT_KEY, JSON.stringify({ name: "Ada", targetUrl: LINK, updatedAt }));
  localStorage.setItem("bridge-target-url", LINK);
  if (canonicalUrl !== null) localStorage.setItem("bridge-company-confirmation", JSON.stringify({ canonicalUrl, confirmedDomain: "wipro.com" }));
}

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Ask /></QueryClientProvider>);
const linkInput = () => screen.getByLabelText("Job link") as HTMLInputElement;

beforeEach(() => {
  authState.isLoaded = true;
  authState.isSignedIn = true;
  signIn.mockReset();
  resetJobLinkPreviewForTests();
  window.history.pushState({}, "", "/ask");
  stubFetch();
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("the /start hand-off into the real ask form", () => {
  it("fills the job link the seeker began with", async () => {
    writeHandoff(Date.now());
    renderPage();
    await waitFor(() => expect(linkInput().value).toBe(LINK));
  });

  it("shows the link a fresh /start Continue confirmed, not an older saved prefill's job or reasons (D-1146)", async () => {
    localStorage.setItem(ASK_PREFILL_KEY, JSON.stringify({ companySlug: null, targetRoleUrl: "https://jobs.ashbyhq.com/airwallex/089c7a41-f382-4312-a24c-b98121cc132d", note: "I led the payments launch at my last company.", savedAt: Date.now() - 60_000 }));
    window.history.replaceState({}, "", "/start");
    const startView = render(<GoalStart />);
    fireEvent.change(screen.getByLabelText("Target Role URL"), { target: { value: LINK } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    startView.unmount();
    window.history.replaceState({}, "", "/ask");
    renderPage();
    await waitFor(() => expect(linkInput().value).toBe(LINK));
    expect((screen.getByPlaceholderText(/One result/) as HTMLTextAreaElement).value).toBe("");
  });

  it("keeps the session prefill ahead of the start draft", async () => {
    writeHandoff(Date.now());
    sessionStorage.setItem(ASK_PREFILL_KEY, JSON.stringify({ companySlug: null, targetRoleUrl: "https://jobs.infosys.com/role/42", note: "", savedAt: Date.now() }));
    renderPage();
    await waitFor(() => expect(linkInput().value).toBe("https://jobs.infosys.com/role/42"));
  });

  it("never applies a stale draft and cleans the hand-off up", async () => {
    writeHandoff(Date.now() - 2 * 60 * 60 * 1000);
    renderPage();
    await waitFor(() => expect(linkInput()).toBeTruthy());
    expect(linkInput().value).toBe("");
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(localStorage.getItem("bridge-target-url")).toBeNull();
    expect(localStorage.getItem("bridge-company-confirmation")).toBeNull();
  });

  it("never applies a hand-off that crossed a sign-out boundary (account binding)", async () => {
    writeHandoff(Date.now());
    await clearPrivateReferralBrowserData();
    renderPage();
    await waitFor(() => expect(linkInput()).toBeTruthy());
    expect(linkInput().value).toBe("");
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(localStorage.getItem("bridge-target-url")).toBeNull();
    expect(localStorage.getItem("bridge-company-confirmation")).toBeNull();
  });

  it("never applies a draft whose confirmation binding names another link", async () => {
    writeHandoff(Date.now(), "https://evil.example/role/9");
    renderPage();
    await waitFor(() => expect(linkInput()).toBeTruthy());
    expect(linkInput().value).toBe("");
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });
});

describe("extension links into the real ask composer", () => {
  const enter = (url: string) => window.history.replaceState({}, "", `/ask?jobUrl=${encodeURIComponent(url)}`);

  it("resolves the supplied role without pasting and never previews credentials", async () => {
    enter("https://user:secret@careers.wipro.com/jobs/1234567-product-designer#apply");
    const fetchMock = stubFetch(true);
    const page = renderPage();
    await waitFor(() => expect(linkInput().value).toBe(LINK));
    expect(await screen.findByText(/From the posting: Product designer at Wipro/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith("/api/job-link/preview", expect.objectContaining({ body: JSON.stringify({ url: LINK, source: "direct", step: "ask_link_valid" }) }));
    fireEvent.change(linkInput(), { target: { value: "https://careers.wipro.com/jobs/edited" } });
    page.rerender(<QueryClientProvider client={new QueryClient()}><Ask /></QueryClientProvider>);
    expect(linkInput().value).toBe("https://careers.wipro.com/jobs/edited");
  });

  it("blocks Send for an extension link on an unreadable host and keeps the reasons for choosing a company (D-781)", async () => {
    authState.isSignedIn = false;
    enter("https://www.linkedin.com/jobs/view/1234567890/");
    stubFetch();
    renderPage();
    await waitFor(() => expect(linkInput().value).toBe("https://linkedin.com/jobs/view/1234567890"));
    expect(screen.getByTestId("ask-send-guidance").textContent).toBe(UNREADABLE_JOB_LINK_HINT);
    expect(screen.getByRole("button", { name: "Sign in and send" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByText(/Select the company listed on the job/)).toBeNull();
    fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a redesign that reduced checkout failures for customers." } });
    fireEvent.click(screen.getByRole("button", { name: "Choose a company and role" }));
    expect(go).toHaveBeenCalledWith("/explore");
    expect(signIn).not.toHaveBeenCalled();
    expect(JSON.parse(sessionStorage.getItem(ASK_PREFILL_KEY) ?? "null")).toMatchObject({
      companySlug: null,
      targetRoleUrl: "",
      note: "Led a redesign that reduced checkout failures for customers.",
    });
  });

  it("preserves a saved session prefill over the incoming extension URL", async () => {
    enter(LINK);
    const saved = "https://jobs.infosys.com/role/42";
    sessionStorage.setItem(ASK_PREFILL_KEY, JSON.stringify({ companySlug: null, targetRoleUrl: saved, note: "", savedAt: Date.now() }));
    renderPage();
    await waitFor(() => expect(linkInput().value).toBe(saved));
  });

  it.each(["https://127.0.0.1/private", "javascript:alert(1)", "https://skipwait.me/ask"])("keeps unsafe handoffs out of the field: %s", url => {
    enter(url);
    renderPage();
    expect(linkInput().value).toBe("");
  });

  it("keeps the link and reasons through the existing seeker sign-in handoff", async () => {
    authState.isSignedIn = false;
    enter("https://user:secret@careers.wipro.com/jobs/1234567-product-designer");
    stubFetch(true);
    const page = renderPage();
    await waitFor(() => expect(linkInput().value).toBe(LINK));
    fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a redesign that reduced checkout failures for customers." } });
    fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by forty product teams." } });
    fireEvent.change(screen.getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow from research through production." } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in and send" }));
    await waitFor(() => expect(signIn).toHaveBeenCalledWith("/ask"));
    expect(JSON.parse(sessionStorage.getItem(ASK_PREFILL_KEY) || "null")).toMatchObject({ targetRoleUrl: LINK, note: expect.stringContaining("Led a redesign") });
    page.unmount();
    window.history.replaceState({}, "", "/ask");
    authState.isSignedIn = true;
    renderPage();
    await waitFor(() => expect(linkInput().value).toBe(LINK));
    expect((screen.getByPlaceholderText(/One result/) as HTMLTextAreaElement).value).toContain("Led a redesign");
  });
});
