// @vitest-environment jsdom
// D-702 (L1 supply): the listed-company employee link must return a newly verified employee to the
// referrer setup/queue destination, not the public company page where no referrer next step exists.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import { referrerSignInHref, safeReturnTo } from "@/lib/referrerSignIn";
import ExploreCompany from "./ExploreCompany";
import GoalSignIn from "./GoalSignIn";

const hoisted = vi.hoisted(() => ({
  assign: vi.fn(),
  access: { status: "signed-out" } as { status: string; access?: Record<string, unknown> },
  seoDocument: {
    version: 1,
    state: "unavailable",
    identity: { kind: "directory", slug: "wipro", domain: "wipro.com" },
    canonicalPath: "/explore/wipro",
    name: "Wipro",
    officialWebsite: "https://www.wipro.com",
    jobs: [] as unknown[],
    sources: [] as unknown[],
    checkedAt: null as string | null,
    total: null as number | null,
    truncated: false,
    presence: "none",
    indexable: false,
    generatedAt: "2026-12-19T00:00:00.000Z",
    validUntil: "2026-12-19T06:00:00.000Z",
    digest: "a".repeat(64),
  },
}));

vi.mock("@shared/companySeo", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companySeo")>(),
  COMPANY_SEO_ENABLED: true,
}));
vi.mock("@/lib/companySeo", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/companySeo")>(),
  useCompanySeo: () => ({ document: hoisted.seoDocument, redirectPath: null, isPending: false, isError: false, error: null, refetch: vi.fn() }),
  useCompanySeoMetadata: vi.fn(),
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: false, userId: null, getToken: async () => null }),
  useUser: () => ({ user: null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => hoisted.access }));
vi.mock("@/components/ReferrerOtpSignIn", () => ({
  ReferrerOtpSignIn: ({ onSignedIn }: { onSignedIn?: () => void } = {}) => (
    <button type="button" onClick={() => onSignedIn?.()}>Mock verify email</button>
  ),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore/wipro", vi.fn()],
  useSearch: () => "",
  useRoute: () => [true, { slug: "wipro" }],
}));

const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
const company = (): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === "wipro")!;
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true, referrerPresence: "none" };
};
const directory: CompanyDirectoryResponse = { companies: [company()], openCount: 1 };

function renderDoor() {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const target = String(input);
    if (target === "/api/companies") return json(200, directory);
    if (target.startsWith("/api/companies/wipro/opportunities")) return json(200, { opportunities: [] });
    if (target.startsWith("/api/companies/wipro/jobs")) return json(200, { jobs: [], nextCursor: null, facets: { locations: {}, levels: {}, functions: {} }, source: null, syncedAt: null, completeness: "unavailable" });
    if (target.startsWith("/api/companies/wipro/outcomes")) return json(200, { counts: [], asOf: "2026-12-19" });
    if (target.startsWith("/api/companies/wipro/reply-signal")) return json(200, { signal: { state: "insufficient", asOf: "2026-12-19" } });
    if (target === "/api/work-items") return json(200, { items: [] });
    if (target === "/api/ask-drafts") return json(200, { draft: null });
    if (target.startsWith("/api/company-bonuses")) return json(200, { bonuses: [] });
    if (target.startsWith("/api/company-demand")) return json(200, { companies: [] });
    if (target.startsWith("/api/companies/")) return json(200, { company: company() });
    return json(404, { error: "not found" });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><ExploreCompany /></QueryClientProvider>);
}

beforeEach(() => {
  hoisted.assign.mockReset();
  hoisted.access = { status: "signed-out" };
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });

describe("listed-company employee sign-in return (D-702)", () => {
  it("sends the signed-out employee link to the referrer door /refer, not back to the public company page", async () => {
    renderDoor();
    const link = await screen.findByRole("link", { name: "Work at Wipro? Verify your work email" });
    const href = link.getAttribute("href") ?? "";
    expect(href).toBe("/refer");
    expect(href).not.toContain(encodeURIComponent("/explore/wipro"));
    expect(href).not.toContain("/sign-in");
    expect(safeReturnTo(new URLSearchParams(referrerSignInHref().split("?")[1]).get("returnTo"))).toBe("/referrer-setup");
  });

  it("work-email OTP success from that returnTo opens referrer setup", () => {
    vi.stubGlobal("location", { ...window.location, origin: window.location.origin, search: "?intent=referrer&returnTo=%2Freferrer-setup", assign: hoisted.assign });
    render(<GoalSignIn />);
    fireEvent.click(screen.getByRole("button", { name: "Mock verify email" }));
    expect(hoisted.assign).toHaveBeenCalledWith("/referrer-setup");
    expect(hoisted.assign).not.toHaveBeenCalledWith("/explore/wipro");
  });
});

describe("listed-company employee link follows the referrer verdict (D-940)", () => {
  const verified = { verified: true, domain: "wipro.com", workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", codeRequired: false };

  it("sends a signed-in unverified account to the in-portal /verify enrollment", async () => {
    hoisted.access = { status: "unverified", access: { verified: false, domain: "", workEmailDomain: null, companyName: null, companyInitials: null } };
    renderDoor();
    const link = await screen.findByRole("link", { name: "Work at Wipro? Verify your work email" });
    // REFER-verify-company-context (D-1012): the unverified invitation keeps the company it came from.
    expect(link.getAttribute("href")).toBe("/verify?company=wipro.com");
    expect(link.getAttribute("href")).not.toContain("/sign-in");
  });

  it("shows the in-session step-up for a code_required session", async () => {
    hoisted.access = { status: "code_required", access: { ...verified, codeRequired: true } };
    renderDoor();
    expect(await screen.findByText("Confirm you still work at Wipro with a code to your work email.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Work at Wipro? Verify your work email" })).toBeNull();
  });

  it("gives a verified referrer at the company the review queue", async () => {
    hoisted.access = { status: "verified", access: verified };
    renderDoor();
    const link = await screen.findByRole("link", { name: "Review referral requests" });
    expect(link.getAttribute("href")).toBe("/queue");
  });

  it("gives a verified referrer at another company the share-a-role door", async () => {
    hoisted.access = { status: "verified", access: { ...verified, domain: "other.com", workEmailDomain: "other.com" } };
    renderDoor();
    const link = await screen.findByRole("link", { name: "Share a role" });
    expect(link.getAttribute("href")).toBe("/post-opportunity");
  });
});
