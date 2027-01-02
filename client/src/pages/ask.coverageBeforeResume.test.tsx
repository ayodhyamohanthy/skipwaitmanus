// @vitest-environment jsdom
// ACTIVATION-coverage-before-resume (#99) on the ask composer: the seeker learns whether a verified
// employee can review the request before the form asks for a resume. The resume block used to be
// field 02 with no coverage answer anywhere on the screen; it is now field 03, behind "02 · Who can
// review it". These tests pin the answer, its wording and its position - not the send contract, which
// ask.test.tsx owns.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import { companyCoverageLine, COMPANY_COVERAGE_PATH } from "@shared/companyCoverage";
import { noReferrerYetExplainer } from "@shared/referrerPresenceCopy";
import Ask from "./Ask";

const { go, searchState, authState } = vi.hoisted(() => ({
  go: vi.fn(),
  searchState: { value: "" },
  authState: { isLoaded: true, isSignedIn: true },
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
  goToSeekerSignIn: vi.fn(),
}));

const company = (slug: string): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true };
};
const directory: CompanyDirectoryResponse = { companies: [company("wipro")], openCount: 1 };
const setup = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

/** The directory detail carries no presence (D-832), so the coverage answer comes from the public read. */
function stub(options: { coverage?: { status: number; body: unknown } } = {}) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    if (path === "/api/companies") return json(200, directory);
    if (path.startsWith(COMPANY_COVERAGE_PATH)) return json(options.coverage?.status ?? 404, options.coverage?.body ?? { error: "not found" });
    if (path.startsWith("/api/companies/")) return json(200, { company: company("wipro") });
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, setup);
    if (path === "/api/ask-drafts" && (init?.method ?? "GET") === "GET") return json(200, { draft: null });
    if (path === "/api/job-link/preview" && init?.method === "POST") return json(200, { canonicalUrl: "https://careers.wipro.com/jobs/1234567-product-designer", status: "fresh", employerConfidence: "verified", companyDomain: "wipro.com", companyName: "Wipro", roleTitle: "Product Designer", fetched: false, catalogListed: true, reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume." });
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Ask /></QueryClientProvider>);
const page = () => document.querySelector("[data-skipwait-screen='ask']") as HTMLElement;
const fillLink = () => {
  const input = screen.getByLabelText("Job link");
  fireEvent.change(input, { target: { value: "https://careers.wipro.com/jobs/1234567-product-designer" } });
  fireEvent.blur(input);
};
/** True when `first` is rendered before `second` in the page. */
const comesBefore = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => {
  searchState.value = "";
  authState.isLoaded = true;
  authState.isSignedIn = true;
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState({}, "", "/ask");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("coverage before the resume (#99 on /ask)", () => {
  it("answers that verified employees review here, above the resume block", async () => {
    stub({ coverage: { status: 200, body: { domain: "wipro.com", state: "covered", companyName: "Wipro", companySlug: "wipro" } } });
    renderPage();
    fillLink();
    const answer = await screen.findByTestId("ask-coverage-line");
    await waitFor(() => expect(answer.textContent).toBe(companyCoverageLine("covered")));
    expect(answer.textContent).toBe("Verified employees review requests here.");
    const resume = document.querySelector('[data-ask-send-field="resume"]') as Element;
    expect(resume).toBeTruthy();
    expect(comesBefore(answer, resume)).toBe(true);
    // No waiting copy when somebody can review it.
    expect(screen.queryByTestId("ask-waiting-explainer")).toBeNull();
  });

  it("says nobody can review it yet, still offers to send, and keeps that above the resume block", async () => {
    stub({ coverage: { status: 200, body: { domain: "wipro.com", state: "waiting", companyName: "Wipro", companySlug: "wipro" } } });
    renderPage();
    fillLink();
    const answer = await screen.findByTestId("ask-coverage-line");
    await waitFor(() => expect(answer.textContent).toBe("No one at Wipro can review your request yet, but you can still send it."));
    expect(screen.getByTestId("ask-waiting-explainer").textContent).toBe(noReferrerYetExplainer("Wipro"));
    const resume = document.querySelector('[data-ask-send-field="resume"]') as Element;
    expect(comesBefore(answer, resume)).toBe(true);
  });

  it("asks for the job link first when no company is named, instead of claiming coverage", async () => {
    stub();
    renderPage();
    const answer = await screen.findByText(/Add the job link first/);
    const resume = document.querySelector('[data-ask-send-field="resume"]') as Element;
    expect(resume).toBeTruthy();
    expect(comesBefore(answer, resume)).toBe(true);
    expect(screen.queryByTestId("ask-coverage-line")).toBeNull();
  });

  it("claims nothing when the coverage read fails", async () => {
    stub({ coverage: { status: 503, body: { error: "unavailable" } } });
    renderPage();
    fillLink();
    const answer = await screen.findByTestId("ask-coverage");
    await waitFor(() => expect(answer.textContent).toContain("Your request stays private while it waits, and nothing is spent until an employee can see it."));
    expect(screen.queryByTestId("ask-coverage-line")).toBeNull();
    expect(page().textContent).not.toMatch(/Verified employees review requests here/);
  });
});
