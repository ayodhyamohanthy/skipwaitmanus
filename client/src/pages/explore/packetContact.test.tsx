// @vitest-environment jsdom
// FIRSTVISIT-packet-contact (§2.8, D-019(e)): seeker contact fields default to the sign-in email,
// phone/LinkedIn are optional, invalid values block Send, nothing is stored in browser storage,
// the send body carries only shared values, and the accepted referral packet offers copy buttons.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";

const { go, searchState, authState, accessState, packetState } = vi.hoisted(() => ({
  go: vi.fn(), searchState: { value: "" }, authState: { isLoaded: true, isSignedIn: true },
  accessState: { status: "unverified" as "unverified" | "verified" | "signed-out" },
  packetState: { enabled: true },
}));
vi.mock("@shared/referralPacket", async () => ({
  ...await vi.importActual<typeof import("@shared/referralPacket")>("@shared/referralPacket"),
  get REFERRAL_PACKET_ENABLED() { return packetState.enabled; },
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({
    isLoaded: authState.isLoaded, isSignedIn: authState.isSignedIn, userId: authState.isSignedIn ? "user-7" : null,
    user: authState.isSignedIn ? { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } : null,
    getToken: async () => (authState.isSignedIn ? "test-token" : null),
  }),
  useUser: () => ({ user: authState.isSignedIn ? { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } : null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => accessState }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/ask", go], useSearch: () => searchState.value, useRoute: () => [false, null],
}));
vi.mock("@/pages/explore/signInHandoff", async importOriginal => ({
  ...await importOriginal<typeof import("@/pages/explore/signInHandoff")>(),
  goToSeekerSignIn: vi.fn(),
}));
import Ask from "@/pages/Ask";
import { ReferralPacket } from "@/components/referrer/ReferralPacket";
import { buildReferralPacket } from "@shared/referralPacket";

const company = (slug: string): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true };
};
const ALL_OPEN: CompanyDirectoryResponse = { companies: LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)), openCount: LAUNCH_COMPANY_SEED.length };
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
const setup = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const CREATED = { requestId: 501, companyDomain: "wipro.com", coverageStatus: "visible", fastTrack: false, slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } };
const WORK_ITEMS = { items: [] };
const LINK = "https://careers.wipro.com/jobs/1234567-product-designer";
function stub() {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input); const method = init?.method ?? "GET";
    if (path === "/api/companies") return json(200, ALL_OPEN);
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, setup);
    if (path === "/api/work-items") return json(200, WORK_ITEMS);
    if (path === "/api/ask-drafts" && method === "GET") return json(200, { draft: null });
    if (path === "/api/ask-drafts" && method === "PUT") return json(200, { draft: { updatedAt: "x" } });
    if (path === "/api/ask-drafts" && method === "DELETE") return json(200, { ok: true });
    if (path === "/api/company-referrals" && method === "POST") return json(201, CREATED);
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const renderPage = (element: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{element}</QueryClientProvider>);
const posts = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url, init]) => String(url) === "/api/company-referrals" && (init as RequestInit | undefined)?.method === "POST");
const fillReasons = () => {
  fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
  fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by 40 teams." } });
  fireEvent.change(screen.getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
};
const writeText = vi.fn<(value: string) => Promise<void>>();

beforeEach(() => {
  authState.isLoaded = true; authState.isSignedIn = true; accessState.status = "unverified"; searchState.value = "";
  packetState.enabled = true; writeText.mockReset().mockResolvedValue(undefined);
  sessionStorage.clear(); localStorage.clear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
  window.history.replaceState(null, "", "/ask");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("seeker contact fields in the ask composer", () => {
  it("defaults email to the sign-in address, sends chosen contact details and stores none in browser storage", async () => {
    const fetchMock = stub();
    renderPage(<Ask />);
    await waitFor(() => expect(screen.getByLabelText("Job link")).toBeTruthy());
    const email = screen.getByLabelText("Email") as HTMLInputElement;
    expect(email.value).toBe("ada@example.com");
    fireEvent.change(screen.getByLabelText("Phone (optional)"), { target: { value: "+1 415 555 0134" } });
    fireEvent.change(screen.getByLabelText("LinkedIn (optional)"), { target: { value: "https://www.linkedin.com/in/ada" } });
    fireEvent.change(screen.getByLabelText("Job link"), { target: { value: LINK } });
    fireEvent.blur(screen.getByLabelText("Job link"));
    fillReasons();
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
    const body = JSON.parse(String((posts(fetchMock)[0][1] as RequestInit).body)) as Record<string, unknown>;
    expect(body).toMatchObject({ contactEmail: "ada@example.com", contactPhone: "+1 415 555 0134", contactLinkedIn: "https://www.linkedin.com/in/ada" });
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("ada@example.com");
    expect(JSON.stringify({ ...localStorage })).not.toContain("ada@example.com");
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("415 555 0134");
    expect(JSON.stringify({ ...localStorage })).not.toContain("415 555 0134");
  });

  it("blocks Send on an invalid contact field and explains the fix", async () => {
    const fetchMock = stub();
    renderPage(<Ask />);
    await waitFor(() => expect(screen.getByLabelText("Email")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("LinkedIn (optional)"), { target: { value: "https://example.com/in/ada" } });
    expect((await screen.findAllByText("Enter your LinkedIn profile link (linkedin.com/in/…).")).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Job link"), { target: { value: LINK } });
    fireEvent.blur(screen.getByLabelText("Job link"));
    fillReasons();
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(posts(fetchMock)).toHaveLength(0);
  });

  it("hides the fields and sends no contact keys with the packet switch off", async () => {
    packetState.enabled = false;
    const fetchMock = stub();
    renderPage(<Ask />);
    await waitFor(() => expect(screen.getByLabelText("Job link")).toBeTruthy());
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.queryByLabelText("Phone (optional)")).toBeNull();
    expect(screen.queryByLabelText("LinkedIn (optional)")).toBeNull();
    fireEvent.change(screen.getByLabelText("Job link"), { target: { value: LINK } });
    fireEvent.blur(screen.getByLabelText("Job link"));
    fillReasons();
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
    const body = JSON.parse(String((posts(fetchMock)[0][1] as RequestInit).body)) as Record<string, unknown>;
    expect(body).not.toHaveProperty("contactEmail");
    expect(body).not.toHaveProperty("contactPhone");
    expect(body).not.toHaveProperty("contactLinkedIn");
  });
});

describe("accepted referral packet contact fields", () => {
  it("lists only shared contact fields with working copy buttons", async () => {
    const packet = buildReferralPacket({
      id: 601, status: "approved", referrerId: 77, candidateName: "Avery Lee", targetRoleUrl: "https://careers.example.com/jobs/1", pitch: "I build reliable systems.",
      candidateContact: { email: "avery@example.com", phone: "+1 415 555 0134", linkedin: null },
      attachments: [{ id: 9, fileName: "Avery_CV.pdf", url: "/api/documents/9" }],
    }, 77);
    render(<ReferralPacket packet={packet} />);
    expect(screen.getByRole("button", { name: "Copy email" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy phone" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy linkedin" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy email" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("avery@example.com"));
  });
});
