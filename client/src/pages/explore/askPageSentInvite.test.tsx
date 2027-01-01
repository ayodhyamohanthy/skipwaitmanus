// @vitest-environment jsdom
// D-429 (3) / packet B1, the /ask surface: after a send that left the request waiting for coverage,
// the page offers the private invite link; a request that reached employees gets no offer.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import Ask from "../Ask";

const { authState } = vi.hoisted(() => ({ authState: { isLoaded: true, isSignedIn: true } }));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: authState.isLoaded, isSignedIn: authState.isSignedIn, userId: authState.isSignedIn ? "user-7" : null, getToken: async () => (authState.isSignedIn ? "test-token" : null) }),
  useUser: () => ({ user: authState.isSignedIn ? { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } : null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/ask", vi.fn()],
  useSearch: () => "",
  useRoute: () => [true, {}],
}));
vi.mock("@/lib/flags", () => ({ get BYOR_LINK() { return true; } }));

const company = (slug: string): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true };
};
const directory: CompanyDirectoryResponse = { companies: LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)), openCount: LAUNCH_COMPANY_SEED.length };
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
const setup = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const CREATED = { requestId: 501, companyDomain: "wipro.com", coverageStatus: "visible", fastTrack: false, slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } };

function stub(coverageStatus: "visible" | "waiting_for_company_coverage", coverageInviteCode?: string) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/companies") return json(200, directory);
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, setup);
    if (path === "/api/ask-drafts" && method === "GET") return json(200, { draft: null });
    if (path === "/api/ask-drafts" && method === "DELETE") return json(200, { ok: true });
    if (path === "/api/company-referrals" && method === "POST") return json(201, { ...CREATED, coverageStatus, ...(coverageInviteCode === undefined ? {} : { coverageInviteCode }) });
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Ask /></QueryClientProvider>);
const fillLink = () => {
  const input = screen.getByLabelText("Job link");
  fireEvent.change(input, { target: { value: "https://careers.wipro.com/jobs/1234567-product-designer" } });
  fireEvent.blur(input);
};
const fillReasons = () => {
  fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
  fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by 40 teams." } });
  fireEvent.change(screen.getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});

describe("/ask sent state invite offer (D-429 (3))", () => {
  it("offers the private link while the request waits for coverage", async () => {
    stub("waiting_for_company_coverage");
    renderPage();
    fillLink();
    fillReasons();
    await screen.findByTestId("goal-verified-mark");
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    expect(await screen.findByText("Know someone at this company? Send them your private link.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Invite someone you know" })).toBeTruthy();
  });

  it("shows no offer once the request reached employees", async () => {
    stub("visible");
    renderPage();
    fillLink();
    fillReasons();
    await screen.findByTestId("goal-verified-mark");
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    expect(await screen.findByText(/It reached verified wipro\.com employees\./)).toBeTruthy();
    expect(screen.queryByText(/Send them your private link/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Invite someone you know" })).toBeNull();
  });

  it("offers the company-coverage invitation beside the private link when the waiting response carries its code", async () => {
    stub("waiting_for_company_coverage", "cov code/501");
    renderPage();
    fillLink();
    fillReasons();
    await screen.findByTestId("goal-verified-mark");
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    expect(await screen.findByText("Know someone at this company? Send them your private link.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Invite someone you know" })).toBeTruthy();
    expect(screen.getByText(/A company invitation reaches any verified employee at Wipro/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Invite a colleague at Wipro" }));
    const dialog = await screen.findByRole("dialog");
    const link = screen.getByRole("textbox", { name: "Company invitation link" }) as HTMLInputElement;
    expect(link.value).toBe(`${window.location.origin}/referrer?company=wipro.com&source=coverage&invite=${encodeURIComponent("cov code/501")}`);
    expect(dialog.textContent).toContain("3 extra referral requests");
    expect(dialog.textContent).toContain("90 days");
    expect(dialog.textContent).toContain("never paid to refer");
  });

  it("shows no company-coverage action when the waiting response carries no code", async () => {
    stub("waiting_for_company_coverage");
    renderPage();
    fillLink();
    fillReasons();
    await screen.findByTestId("goal-verified-mark");
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    expect(await screen.findByText("Know someone at this company? Send them your private link.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Invite a colleague/ })).toBeNull();
    expect(screen.queryByText(/A company invitation reaches/)).toBeNull();
  });

  it("shows neither invite action once the request reached employees even if a code were present", async () => {
    stub("visible", "cov code/501");
    renderPage();
    fillLink();
    fillReasons();
    await screen.findByTestId("goal-verified-mark");
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    expect(await screen.findByText(/It reached verified wipro\.com employees\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Invite someone you know" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Invite a colleague/ })).toBeNull();
  });
});
