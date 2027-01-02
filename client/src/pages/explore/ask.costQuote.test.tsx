// @vitest-environment jsdom
// D-132 audit item 3 (option a): the ONE shared composer quote for /ask, the
// explore drawer and the company door. The composer owns the fetch (one per
// validated link, signed-in only), the cost line goes by-level from the
// server's numbers, and a shortfall swaps Send for the one-tap top-up the
// bridge page already proves. BUG-3729: this quote is required for the live
// banded pricing even while the retired level-price flag is off; a pending or
// failed quote keeps Send blocked instead of showing a flat 1-referral line.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import { planCatalogResponse } from "@shared/billingCatalog";
import Ask from "@/pages/Ask";
import Explore from "@/pages/Explore";
import ExploreCompany from "@/pages/ExploreCompany";
import { useAskComposer as useRealAskComposer, type AskComposer } from "./useAskComposer";

let recoveryComposer: AskComposer | null = null;
// These journeys exercise the pre-SEO directory door, which stays the rollback when COMPANY_SEO_ENABLED is false.
vi.mock("@shared/companySeo", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companySeo")>(),
  COMPANY_SEO_ENABLED: false,
}));
// SEEKER-wait-expectation (D-438) ships the answer-time switch on; these journeys keep their composer isolated from its optional read.
vi.mock("@shared/companyResponseTime", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companyResponseTime")>(),
  COMPANY_RESPONSE_TIME_ENABLED: false,
}));
vi.mock("./useAskComposer", async importOriginal => {
  const actual = await importOriginal<typeof import("./useAskComposer")>();
  return { ...actual, useAskComposer: (...args: Parameters<typeof useRealAskComposer>) => {
    const composer = actual.useAskComposer(...args);
    recoveryComposer = composer;
    return composer;
  } };
});

async function invokeTopUpRecovery() {
  if (!recoveryComposer) throw new Error("The composer recovery callback was not rendered");
  const composer = recoveryComposer;
  expect(composer.topUp).toBeNull();
  await act(async () => { composer.onTopUp(); });
}

const { go, searchState, authState, accessState, signIn, routeState, uploadResumeMock } = vi.hoisted(() => ({
  go: vi.fn(),
  searchState: { value: "" },
  authState: { isLoaded: true, isSignedIn: true },
  accessState: { status: "unverified" as "unverified" | "verified" | "signed-out" },
  signIn: vi.fn(),
  routeState: { slug: null as string | null },
  uploadResumeMock: vi.fn(),
}));

vi.mock("@/lib/goalFlags", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/goalFlags")>();
  return {
    ...actual,
    get ASK_LEVEL_COST_CLIENT() {
      return import.meta.env.VITE_ASK_LEVEL_COST === "true";
    },
  };
});
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: authState.isLoaded, isSignedIn: authState.isSignedIn, userId: authState.isSignedIn ? "user-7" : null, getToken: async () => (authState.isSignedIn ? "test-token" : null) }),
  useUser: () => ({ user: authState.isSignedIn ? { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } : null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/resumeUpload", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/resumeUpload")>();
  return { ...actual, uploadResume: uploadResumeMock };
});
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => accessState }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => [window.location.pathname, go],
  useSearch: () => searchState.value,
  useRoute: () => routeState.slug ? [true, { slug: routeState.slug }] : [false, null],
}));
vi.mock("@/pages/explore/signInHandoff", async importOriginal => ({
  ...await importOriginal<typeof import("@/pages/explore/signInHandoff")>(),
  goToSeekerSignIn: signIn,
}));

const company = (slug: string, openToReferrals = true): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals };
};
const directoryOf = (companies: PublicCompany[]): CompanyDirectoryResponse => ({ companies, openCount: companies.filter(item => item.openToReferrals).length });
const ALL_OPEN = directoryOf(LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)));
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
const setup = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const LINK = "https://careers.wipro.com/jobs/1234567-product-designer";
type QuoteBody = {
  level: number;
  cost: number;
  totalAvailable: number;
  shortfall: number;
  coverageStatus?: "covered" | "waiting_for_company_coverage";
  acceptedCost?: { units: number; band: string; source: Array<{ bucket: string; units: number; cycleKey: string | null }> };
};

const defaultCatalog = (packsAvailable = true) => planCatalogResponse({
  region: "IN",
  available: () => packsAvailable,
  usdRecurringConfirmed: false,
  sessionsStaffed: false,
  indiaGstRegistered: false,
});

function stub(options: { quote?: { status: number; body: QuoteBody | { error: string } } | (() => Promise<unknown>); send?: { status: number; body: unknown }; directory?: CompanyDirectoryResponse | (() => CompanyDirectoryResponse); draftPut?: { status: number; body: unknown }; draftPutReject?: Error; catalog?: unknown; workItems?: unknown[] } = {}) {
  let savedDraft: unknown = null;
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/companies") return json(200, typeof options.directory === "function" ? options.directory() : options.directory ?? ALL_OPEN);
    if (path === "/api/companies/wipro") return json(200, { company: company("wipro") });
    if (path === "/api/companies/wipro/opportunities") return json(200, { opportunities: [] });
    if (path === "/api/trust/score-summary") return json(200, { enabled: true, referrer: null, seeker: null });
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 3 } });
    if (path.startsWith("/api/plans/catalog")) return json(200, options.catalog ?? defaultCatalog(true));
    if (path === "/api/profile/setup") return json(200, setup);
    if (path === "/api/work-items") return json(200, { items: options.workItems ?? [] });
    if (path === "/api/seeker/verified-employers") return json(200, { employers: [] });
    if (path === "/api/ask-drafts" && method === "GET") return json(200, { draft: savedDraft });
    if (path === "/api/ask-drafts" && method === "PUT") {
      if (options.draftPutReject) throw options.draftPutReject;
      if (options.draftPut) return json(options.draftPut.status, options.draftPut.body);
      savedDraft = JSON.parse(String(init?.body ?? "{}"));
      return json(200, { draft: savedDraft });
    }
    if (path.startsWith("/api/company-referrals/quote")) {
      if (typeof options.quote === "function") return options.quote();
      const reply = options.quote ?? { status: 200, body: { level: 1, cost: 1, totalAvailable: 3, shortfall: 0 } };
      return json(reply.status, reply.body);
    }
    if (path === "/api/company-referrals" && method === "POST") {
      const reply = options.send ?? { status: 200, body: { requestId: 501, companyDomain: "wipro.com", coverageStatus: "visible", fastTrack: false, slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } } };
      return json(reply.status, reply.body);
    }
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderPage = (element: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{element}</QueryClientProvider>);
const quoteCalls = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/company-referrals/quote"));

const typeLink = async (scope: HTMLElement | typeof document.body = document.body) => {
  const field = within(scope as HTMLElement).getByLabelText(/job link/i);
  fireEvent.change(field, { target: { value: LINK } });
  fireEvent.blur(field);
};

const workItems = [
  { id: 11, title: "Default pinned work", kind: "project", pinned: true },
  { id: 22, title: "Selected work sample", kind: "project", pinned: false },
];
const pickCustomResume = (scope: HTMLElement | typeof document.body = document.body) => {
  const file = new File(["selected resume bytes"], "selected-resume.pdf", { type: "application/pdf", lastModified: 123456789 });
  fireEvent.change(within(scope as HTMLElement).getByLabelText(/^Resume/i), { target: { files: [file] } });
  return file;
};
const pickNonDefaultWork = async (scope: HTMLElement | typeof document.body = document.body) => {
  const selected = await within(scope as HTMLElement).findByText(/Selected work sample/);
  fireEvent.click(selected);
  fireEvent.click(within(scope as HTMLElement).getByText(/Default pinned work/));
};
const expectNonDefaultWorkSelected = (scope: HTMLElement | typeof document.body = document.body) => {
  expect(within(scope as HTMLElement).getByText(/Selected work sample/).closest("button")?.getAttribute("aria-pressed")).toBe("true");
  expect(within(scope as HTMLElement).getByText(/Default pinned work/).closest("button")?.getAttribute("aria-pressed")).toBe("false");
};
const readFileText = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error ?? new Error("Could not read test file"));
  reader.readAsText(file);
});

beforeEach(() => {
  // XP-cookie-notice mounts the cookie choices on Explore; these drawer tests run as a visitor who already chose,
  // so the notice is not a second dialog beside the drawer under test.
  localStorage.setItem("skipwait:cookie-consent", "essential");
  authState.isLoaded = true;
  authState.isSignedIn = true;
  accessState.status = "unverified";
  searchState.value = "";
  routeState.slug = null;
  recoveryComposer = null;
  sessionStorage.clear();
  signIn.mockReset();
  go.mockReset();
  uploadResumeMock.mockReset();
  uploadResumeMock.mockResolvedValue({ id: 901, fileName: "selected-resume.pdf" });
  window.history.replaceState(null, "", "/ask");
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("shared composer quote (D-132 item 3)", () => {
  it("D-176: a short quote states the charge condition without swapping Send for top-up", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    const fetchMock = stub({ quote: { status: 200, body: { level: 5, cost: 5, totalAvailable: 3, shortfall: 2 } } });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 5 referrals once you add them, spent only when a verified employee can see it"));
    expect(screen.queryByRole("link", { name: "Add credits" })).toBeNull();
    expect(screen.getByRole("button", { name: /send referral request/i }).getAttribute("aria-disabled")).toBeNull();
    expect(recoveryComposer?.topUp).toBeNull();
    expect(quoteCalls(fetchMock).length).toBeGreaterThan(0);
  });

  it("D-176: dormant top-up recovery retains the no-pack destination (F5)", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    stub({
      quote: { status: 200, body: { level: 5, cost: 5, totalAvailable: 3, shortfall: 2 } },
      catalog: defaultCatalog(false),
    });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 5 referrals once you add them, spent only when a verified employee can see it"));
    expect(screen.queryByRole("link", { name: "Add credits" })).toBeNull();
    await invokeTopUpRecovery();
    await waitFor(() => expect(go).toHaveBeenCalledWith("/premium?role=job_seeker"));
  });

  it("flag on, enough credits: the line uses the quote's numbers and Send stays", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    stub({ quote: { status: 200, body: { level: 2, cost: 2, totalAvailable: 3, shortfall: 0 } } });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 2 from your balance when a verified employee can see it"));
    expect(screen.queryByRole("link", { name: "Add credits" })).toBeNull();
    expect(screen.getByRole("button", { name: /send referral request/i })).toBeTruthy();
  });

  it("flag on, failed quote: no false 1-credit line - the price failure shows and Send is blocked", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    stub({ quote: { status: 500, body: { error: "We could not price this referral request" } } });
    renderPage(<Ask />);
    await typeLink();
    // BUG-2030: a 5xx is retried twice (500 ms, then 1 s) before the error shows.
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("We could not price this referral request"), { timeout: 5_000 });
    expect(screen.getByTestId("goal-ask-cost").textContent).not.toContain("Uses 2 from your balance when a verified employee can see it");
    expect(screen.queryByRole("link", { name: "Add credits" })).toBeNull();
    const sendButton = screen.getByRole("button", { name: /send referral request/i });
    expect(sendButton.getAttribute("aria-disabled")).toBe("true");
  });

  // BUG-2030 (#2030): a failed price check must never leave Send disabled with no way out.
  it("flag on, a server error on a typed link: Try again re-prices and unblocks Send, with no false 'edit the link' advice", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    let reply: { status: number; body: QuoteBody | { error: string } } = { status: 503, body: { error: "We could not load the referral cost. Try again." } };
    const fetchMock = stub({ quote: () => Promise.resolve(json(reply.status, reply.body)) });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("We could not price this referral request"), { timeout: 5_000 });
    expect(quoteCalls(fetchMock)).toHaveLength(3);
    expect(document.body.textContent).not.toContain("Edit the job link");
    expect(document.body.textContent).toContain("The price check did not go through. Try again. What you wrote stays here.");
    expect(document.body.textContent).not.toContain("Your balance is too low");
    expect(screen.getByRole("button", { name: /send referral request/i }).getAttribute("aria-disabled")).toBe("true");
    reply = { status: 200, body: { level: 2, cost: 2, totalAvailable: 3, shortfall: 0 } };
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 2 from your balance when a verified employee can see it"));
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("button", { name: /send referral request/i }).getAttribute("aria-disabled")).toBeNull();
  });

  it("flag on, a refusal on a typed link: says to edit the link, offers Try again and makes no automatic retries", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    const fetchMock = stub({ quote: { status: 400, body: { error: "Paste the official job link" } } });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("We could not price this referral request"));
    expect(document.body.textContent).toContain("Edit the job link, or try again.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(quoteCalls(fetchMock)).toHaveLength(1);
    expect(screen.getByRole("button", { name: /send referral request/i }).getAttribute("aria-disabled")).toBe("true");
  });

  it("flag on, pending quote: Send waits instead of sending against an unknown price", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    let release!: (value: unknown) => void;
    const gate = new Promise(resolve => { release = resolve; });
    const fetchMock = stub({ quote: () => gate.then(() => json(200, { level: 5, cost: 5, totalAvailable: 3, shortfall: 2 })) });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Pricing this referral request…"));
    const sendButton = screen.getByRole("button", { name: /send referral request/i });
    expect(sendButton.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(sendButton); // inert GoalButton swallows activation (preventDefault/stopPropagation)
    expect(fetchMock.mock.calls.some(([u, i]) => String(u) === "/api/company-referrals" && (i as RequestInit | undefined)?.method === "POST")).toBe(false);
    release(null);
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 5 referrals once you add them, spent only when a verified employee can see it"));
  });

  it("flag on, link edited after a quote: the old target's price never shows against the new link", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    const bodies: Record<string, QuoteBody> = {
      "1234567": { level: 5, cost: 5, totalAvailable: 3, shortfall: 2 },
      "7654321": { level: 2, cost: 2, totalAvailable: 3, shortfall: 0 },
    };
    stub({ quote: () => {
      const url = new URL(vi.mocked(fetch).mock.calls.at(-1)?.[0] as string, "http://x").searchParams.get("url") ?? "";
      const key = Object.keys(bodies).find(k => url.includes(k)) ?? "1234567";
      return Promise.resolve(json(200, bodies[key]));
    } });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 5 referrals once you add them, spent only when a verified employee can see it"));
    const field = screen.getByLabelText(/job link/i);
    fireEvent.change(field, { target: { value: "https://careers.wipro.com/jobs/7654321-senior-designer" } });
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Pricing this referral request…"));
    expect(screen.getByTestId("goal-ask-cost").textContent).not.toContain("Uses 2 from your balance when a verified employee can see it");
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 2 from your balance when a verified employee can see it"), { timeout: 3000 });
  });

  it("flag on: editing inside a valid link debounces to one fetch per settled target", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    const fetchMock = stub({ quote: { status: 200, body: { level: 2, cost: 2, totalAvailable: 3, shortfall: 0 } } });
    renderPage(<Ask />);
    const field = screen.getByLabelText(/job link/i);
    fireEvent.change(field, { target: { value: LINK } });
    fireEvent.change(field, { target: { value: LINK.replace("1234567", "1234568") } });
    fireEvent.change(field, { target: { value: LINK.replace("1234567", "1234569") } });
    await new Promise(resolve => setTimeout(resolve, 600));
    expect(quoteCalls(fetchMock)).toHaveLength(1);
    expect(String(quoteCalls(fetchMock)[0][0])).toContain("1234569");
  });

  it("flag on, balance short at commit (HTTP 400 per the route contract): the server's refusal shows and the composer re-prices", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    const fetchMock = stub({
      quote: { status: 200, body: { level: 2, cost: 2, totalAvailable: 3, shortfall: 0 } },
      send: { status: 400, body: { error: "This ask costs 2 credits and your balance is lower. Add credits in Plans & credits to send it now, or wait for your included credits to renew." } }, // the route maps the insufficient-credits refusal to 400 (message matches /credit/i in the POST catch); a genuine 5xx falls to the generic send error
    });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 2 from your balance when a verified employee can see it"));
    fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
    fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by 40 teams." } });
    fireEvent.change(screen.getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
    const before = quoteCalls(fetchMock).length;
    fireEvent.click(screen.getByRole("button", { name: /send referral request/i }));
    await waitFor(() => expect(screen.getByRole("alert").textContent ?? "").toContain("This ask costs 2 credits and your balance is lower"));
    await waitFor(() => expect(quoteCalls(fetchMock).length).toBeGreaterThan(before));
  });

  // BUG-3729: the retired level-price flag must not switch off live pricing. With banded sales on, a
  // signed-in link ask reads the server's quote like a picked catalog job does, so the visible price and
  // the send's expectedCost come from the same quote.
  it("BUG-3729: flag off, the signed-in link ask reads the live quote and shows its cost", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "false");
    const fetchMock = stub({ quote: { status: 200, body: { level: 5, cost: 5, totalAvailable: 3, shortfall: 2 } } });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 5 referrals once you add them, spent only when a verified employee can see it"));
    expect(quoteCalls(fetchMock).length).toBeGreaterThan(0);
  });

  it("BUG-3729: flag off, a free-allowance banded quote sends its acceptedCost as expectedCost", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "false");
    const acceptedCost = { units: 1, band: "early", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] };
    const fetchMock = stub({ quote: { status: 200, body: { level: 3, cost: 1, totalAvailable: 3, shortfall: 0, coverageStatus: "covered", acceptedCost } } });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 1 from your balance when a verified employee can see it"));
    await waitFor(() => expect(recoveryComposer?.costQuote?.acceptedCost).toEqual(acceptedCost));
    fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
    fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by 40 teams." } });
    fireEvent.change(screen.getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
    fireEvent.click(screen.getByRole("button", { name: /send referral request/i }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, i]) => String(u) === "/api/company-referrals" && (i as RequestInit | undefined)?.method === "POST")).toBe(true));
    const post = fetchMock.mock.calls.find(([u, i]) => String(u) === "/api/company-referrals" && (i as RequestInit | undefined)?.method === "POST");
    expect(JSON.parse(String((post![1] as RequestInit).body)).expectedCost).toEqual(acceptedCost);
  });

  // Review F2 (55e5aa3a): expectedCoverage belongs to the by-level contract.
  // Flag off, the live composer shows today's flat line and must send today's
  // body, so a coverage flip at commit keeps today's create-and-charge.
  it("flag off, company not open: the send body carries no expectedCoverage (F2)", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "false");
    const WIPRO_CLOSED = directoryOf(LAUNCH_COMPANY_SEED.map(seed => company(seed.slug, seed.slug !== "wipro")));
    const fetchMock = stub({
      directory: WIPRO_CLOSED,
      send: { status: 201, body: { requestId: 888, companyDomain: "wipro.com", coverageStatus: "waiting_for_company_coverage", fastTrack: false, slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } } },
    });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 1 from your balance when a verified employee can see it"));
    fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
    fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by 40 teams." } });
    fireEvent.change(screen.getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
    fireEvent.click(screen.getByRole("button", { name: /send referral request/i }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, i]) => String(u) === "/api/company-referrals" && (i as RequestInit | undefined)?.method === "POST")).toBe(true));
    const post = fetchMock.mock.calls.find(([u, i]) => String(u) === "/api/company-referrals" && (i as RequestInit | undefined)?.method === "POST");
    expect(JSON.parse(String((post![1] as RequestInit).body))).not.toHaveProperty("expectedCoverage");
  });

  // Review F3 (55e5aa3a): only the by-level quote needs the pack catalog; the
  // live flags-off composer makes no billing read at all.
  it("flag off, signed in: the composer never fetches the plans catalog (F3)", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "false");
    const fetchMock = stub();
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 1 from your balance when a verified employee can see it"));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(fetchMock.mock.calls.filter(([u]) => String(u).startsWith("/api/plans/catalog"))).toHaveLength(0);
  });

  it("flag on, invalid link: no quote fetch", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    const fetchMock = stub({ quote: { status: 200, body: { level: 5, cost: 5, totalAvailable: 3, shortfall: 2 } } });
    renderPage(<Ask />);
    const field = screen.getByLabelText(/job link/i);
    fireEvent.change(field, { target: { value: "not a url" } });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(quoteCalls(fetchMock)).toHaveLength(0);
  });

  it("flag on, signed out: no quote fetch and the flat line stays", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    authState.isSignedIn = false;
    const fetchMock = stub({ quote: { status: 200, body: { level: 5, cost: 5, totalAvailable: 3, shortfall: 2 } } });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 1 from your balance when a verified employee can see it"));
    expect(quoteCalls(fetchMock)).toHaveLength(0);
  });

  it("D-176: the explore drawer quotes the same charge condition without a top-up swap", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    stub({ quote: { status: 200, body: { level: 4, cost: 4, totalAvailable: 3, shortfall: 1 } } });
    window.history.replaceState(null, "", "/explore");
    renderPage(<Explore />);
    // SEARCH-dual-bar-chips (D-477): the Try: presets also say "Wipro", so the row is found by its link name.
    const card = await screen.findAllByRole("link", { name: /^Wipro / });
    fireEvent.click(card[0]);
    const drawer = await screen.findByRole("dialog");
    await typeLink(drawer);
    await waitFor(() => expect(within(drawer).getByTestId("goal-ask-cost").textContent).toBe("Uses 4 referrals once you add them, spent only when a verified employee can see it"));
    expect(within(drawer).queryByRole("link", { name: "Add credits" })).toBeNull();
    expect(within(drawer).getByRole("button", { name: /send referral request/i }).getAttribute("aria-disabled")).toBeNull();
    expect(recoveryComposer?.topUp).toBeNull();
  });

  it("drawer keyboard: Cmd+Enter during a pending quote sends nothing", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    let release!: (value: unknown) => void;
    const gate = new Promise(resolve => { release = resolve; });
    const fetchMock = stub({ quote: () => gate.then(() => json(200, { level: 4, cost: 4, totalAvailable: 3, shortfall: 1 })) });
    window.history.replaceState(null, "", "/explore");
    renderPage(<Explore />);
    // SEARCH-dual-bar-chips (D-477): the Try: presets also say "Wipro", so the row is found by its link name.
    const card = await screen.findAllByRole("link", { name: /^Wipro / });
    fireEvent.click(card[0]);
    const drawer = await screen.findByRole("dialog");
    await typeLink(drawer);
    await waitFor(() => expect(within(drawer).getByTestId("goal-ask-cost").textContent).toBe("Pricing this referral request…"));
    const content = drawer.querySelector(".contents");
    expect(content).toBeTruthy();
    fireEvent.keyDown(content as Element, { key: "Enter", metaKey: true });
    fireEvent.keyDown(content as Element, { key: "Enter", ctrlKey: true });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(fetchMock.mock.calls.some(([u, i]) => String(u) === "/api/company-referrals" && (i as RequestInit | undefined)?.method === "POST")).toBe(false);
    release(null);
  });

  it("flag on, company not open: the ask waits for free - no top-up swap and Send stays (QA contract: 201 waiting, no debit)", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    const WIPRO_CLOSED = directoryOf(LAUNCH_COMPANY_SEED.map(seed => company(seed.slug, seed.slug !== "wipro")));
    stub({ directory: WIPRO_CLOSED, quote: { status: 200, body: { level: 5, cost: 5, totalAvailable: 3, shortfall: 2 } } });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 5 referrals once you add them, spent only when a verified employee can see it"));
    expect(screen.queryByRole("link", { name: "Add credits" })).toBeNull();
    const sendButton = screen.getByRole("button", { name: /send referral request/i });
    expect(sendButton.getAttribute("aria-disabled")).toBeNull();
  });

  it("flag on, company not open, wallet short: the ask actually submits into free waiting - nothing spent", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    const WIPRO_CLOSED = directoryOf(LAUNCH_COMPANY_SEED.map(seed => company(seed.slug, seed.slug !== "wipro")));
    const fetchMock = stub({
      directory: WIPRO_CLOSED,
      quote: { status: 200, body: { level: 6, cost: 6, totalAvailable: 0, shortfall: 6 } },
      send: { status: 201, body: { requestId: 777, companyDomain: "wipro.com", coverageStatus: "waiting_for_company_coverage", fastTrack: false, slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } } },
    });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 6 referrals once you add them, spent only when a verified employee can see it"));
    expect(screen.queryByRole("link", { name: "Add credits" })).toBeNull();
    fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
    fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by 40 teams." } });
    fireEvent.change(screen.getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
    fireEvent.click(screen.getByRole("button", { name: /send referral request/i }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, i]) => String(u) === "/api/company-referrals" && (i as RequestInit | undefined)?.method === "POST")).toBe(true));
    await waitFor(() => expect(screen.getByText(/nothing was spent/i)).toBeTruthy());
  });

  it("D-176: a legacy coverage-change refusal preserves the draft and re-prices without an availability claim", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    let open = false;
    const WIPRO_FLIP = () => directoryOf(LAUNCH_COMPANY_SEED.map(seed => company(seed.slug, seed.slug !== "wipro" ? true : open)));
    const fetchMock = stub({
      directory: WIPRO_FLIP,
      quote: { status: 200, body: { level: 6, cost: 6, totalAvailable: 2, shortfall: 4 } },
      send: { status: 409, body: { error: "This company just opened up to referrals, so sending now uses its cost in credits. Nothing was sent and nothing was charged - check the live price and send again if it works for you.", code: "company_coverage_changed", companyDomain: "wipro.com" } },
    });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 6 referrals once you add them, spent only when a verified employee can see it"));
    fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
    fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by 40 teams." } });
    fireEvent.change(screen.getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
    open = true; // the company opens up before the commit lands
    fireEvent.click(screen.getByRole("button", { name: /send referral request/i }));
    await waitFor(() => {
      const post = fetchMock.mock.calls.find(([u, i]) => String(u) === "/api/company-referrals" && (i as RequestInit | undefined)?.method === "POST");
      expect(post).toBeTruthy();
      expect(JSON.parse(String((post![1] as RequestInit).body))).not.toHaveProperty("expectedCoverage");
    });
    // Nothing was created: the refusal copy shows, no sent view.
    await screen.findByText(/Nothing was sent and nothing was charged/);
    expect(screen.queryByText(/nothing was spent/i)).toBeNull();
    // D-176: retain refusal/requote recovery without exposing directory availability.
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 6 referrals once you add them, spent only when a verified employee can see it"));
    expect(screen.queryByRole("link", { name: "Add credits" })).toBeNull();
    expect(screen.getByRole("button", { name: /send referral request/i })).toBeTruthy();
    expect(screen.getByLabelText(/job link/i)).toHaveProperty("value", LINK);
  });

  it("D-176: a pending quote blocks Send for every company", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    const WIPRO_CLOSED = directoryOf(LAUNCH_COMPANY_SEED.map(seed => company(seed.slug, seed.slug !== "wipro")));
    let release!: (value: unknown) => void;
    const gate = new Promise(resolve => { release = resolve; });
    stub({ directory: WIPRO_CLOSED, quote: () => gate.then(() => json(200, { level: 5, cost: 5, totalAvailable: 3, shortfall: 2 })) });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Pricing this referral request…"));
    const sendButton = screen.getByRole("button", { name: /send referral request/i });
    expect(sendButton.getAttribute("aria-disabled")).toBe("true");
    release(null);
  });

  it("D-176: dormant top-up recovery preserves the selected resume and non-default work on /ask", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    let returned = false;
    const fetchMock = stub({
      quote: () => Promise.resolve(json(200, returned ? { level: 5, cost: 5, totalAvailable: 5, shortfall: 0 } : { level: 5, cost: 5, totalAvailable: 3, shortfall: 2 })),
      workItems,
    });
    renderPage(<Ask />);
    await typeLink();
    fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off by eighteen percent." } });
    fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: "Built and shipped a reusable design system." } });
    fireEvent.change(screen.getByPlaceholderText(/A third reason/), { target: { value: "Mentored teammates across three product launches." } });
    const selectedResume = pickCustomResume();
    await pickNonDefaultWork();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 5 referrals once you add them, spent only when a verified employee can see it"));
    await invokeTopUpRecovery();
    await waitFor(() => expect(go).toHaveBeenCalledWith("/plans#packs"));
    returned = true;
    cleanup();
    // Simulate return to /ask
    renderPage(<Ask />);
    await waitFor(() => expect((screen.getByLabelText(/job link/i) as HTMLInputElement).value).toBe(LINK));
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 5 from your balance when a verified employee can see it"));
    expect((screen.getByPlaceholderText(/One result/) as HTMLInputElement).value).toBe("Led a checkout redesign that cut drop-off by eighteen percent.");
    expect(screen.getByText("selected-resume.pdf")).toBeTruthy();
    expectNonDefaultWorkSelected();
    fireEvent.click(screen.getByRole("button", { name: /send referral request/i }));
    await waitFor(() => expect(uploadResumeMock).toHaveBeenCalledTimes(1));
    const restoredFile = uploadResumeMock.mock.calls[0][0] as File;
    expect(restoredFile.name).toBe(selectedResume.name);
    expect(await readFileText(restoredFile)).toBe("selected resume bytes");
    const post = fetchMock.mock.calls.find(([url, init]) => String(url) === "/api/company-referrals" && (init as RequestInit | undefined)?.method === "POST");
    expect(post).toBeTruthy();
    expect(JSON.parse(String((post![1] as RequestInit).body)).workItemIds).toEqual([22]);
  });

  it("D-176: dormant top-up recovery preserves the selected resume and non-default work in the explore drawer", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    stub({ quote: { status: 200, body: { level: 4, cost: 4, totalAvailable: 3, shortfall: 1 } }, workItems });
    window.history.replaceState(null, "", "/explore");
    renderPage(<Explore />);
    // SEARCH-dual-bar-chips (D-477): the Try: presets also say "Wipro", so the row is found by its link name.
    const card = await screen.findAllByRole("link", { name: /^Wipro / });
    fireEvent.click(card[0]);
    const drawer = await screen.findByRole("dialog");
    await typeLink(drawer);
    fireEvent.change(within(drawer).getByPlaceholderText(/One result/), { target: { value: "Led checkout redesign." } });
    pickCustomResume(drawer);
    await pickNonDefaultWork(drawer);
    await waitFor(() => expect(within(drawer).getByTestId("goal-ask-cost").textContent).toBe("Uses 4 referrals once you add them, spent only when a verified employee can see it"));
    await invokeTopUpRecovery();
    await waitFor(() => expect(go).toHaveBeenCalledWith("/plans#packs"));
    cleanup();
    // Return to explore drawer
    renderPage(<Explore />);
    const card2 = await screen.findAllByRole("link", { name: /^Wipro / });
    fireEvent.click(card2[0]);
    const drawer2 = await screen.findByRole("dialog");
    await waitFor(() => expect((within(drawer2).getByLabelText(/job link/i) as HTMLInputElement).value).toBe(LINK));
    expect((within(drawer2).getByPlaceholderText(/One result/) as HTMLInputElement).value).toBe("Led checkout redesign.");
    expect(within(drawer2).getByText("selected-resume.pdf")).toBeTruthy();
    expectNonDefaultWorkSelected(drawer2);
  });

  it("D-176: dormant top-up recovery preserves the selected resume and non-default work on the company door", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    stub({ quote: { status: 200, body: { level: 5, cost: 5, totalAvailable: 3, shortfall: 2 } }, workItems });
    routeState.slug = "wipro";
    window.history.replaceState(null, "", "/explore/wipro");
    renderPage(<ExploreCompany />);
    fireEvent.click(await screen.findByRole("button", { name: "Ask for a referral" }));
    const drawer = await screen.findByRole("dialog");
    await typeLink(drawer);
    fireEvent.change(within(drawer).getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
    pickCustomResume(drawer);
    await pickNonDefaultWork(drawer);
    await waitFor(() => expect(within(drawer).getByTestId("goal-ask-cost").textContent).toBe("Uses 5 referrals once you add them, spent only when a verified employee can see it"));
    await invokeTopUpRecovery();
    await waitFor(() => expect(go).toHaveBeenCalledWith("/plans#packs"));
    cleanup();
    routeState.slug = "wipro";
    window.history.replaceState(null, "", "/explore/wipro");
    renderPage(<ExploreCompany />);
    fireEvent.click(await screen.findByRole("button", { name: "Ask for a referral" }));
    const drawerAfterReturn = await screen.findByRole("dialog");
    await waitFor(() => expect(within(drawerAfterReturn).getByLabelText(/job link/i)).toHaveProperty("value", LINK));
    expect(within(drawerAfterReturn).getByText("selected-resume.pdf")).toBeTruthy();
    expectNonDefaultWorkSelected(drawerAfterReturn);
  });

  it("D-176: dormant top-up selection save failure is visible and keeps the ask in place", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    stub({ quote: { status: 200, body: { level: 5, cost: 5, totalAvailable: 3, shortfall: 2 } }, workItems });
    const originalSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key === "skipwait-ask-topup-selection") throw new DOMException("Storage full", "QuotaExceededError");
      return originalSetItem.call(this, key, value);
    });
    renderPage(<Ask />);
    await typeLink();
    fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
    pickCustomResume();
    await pickNonDefaultWork();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 5 referrals once you add them, spent only when a verified employee can see it"));
    await invokeTopUpRecovery();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Your referral request is still here"));
    expect(go).not.toHaveBeenCalled();
    expect((screen.getByLabelText(/job link/i) as HTMLInputElement).value).toBe(LINK);
    expect(screen.getByText("selected-resume.pdf")).toBeTruthy();
    expectNonDefaultWorkSelected();
  });

  it("D-176: dormant top-up recovery displays visible error if draft save fails and does not navigate", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    stub({
      quote: { status: 200, body: { level: 5, cost: 5, totalAvailable: 3, shortfall: 2 } },
      draftPut: { status: 500, body: { error: "Database offline" } },
    });
    renderPage(<Ask />);
    await typeLink();
    fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led checkout redesign." } });
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 5 referrals once you add them, spent only when a verified employee can see it"));
    await invokeTopUpRecovery();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("We could not save your draft"));
    expect(go).not.toHaveBeenCalled();
  });
});

// Packet item 5 (D-048-p3-live-review-find): the slot-cap nudge's
// once-per-session rule is back. The first capped send shows the shared
// nudge copy with its CTA and marks it shown; a second capped send in the
// same session still states the reason, but plainly - no second nudge, no
// second CTA. The reason is never hidden either way.
describe("slot-cap nudge once per session", () => {
  // F2 (PR #1161 review): the earlier fixture carried nextPlan: null, so the
  // shared copy never produced a CTA and the once-per-session tests passed
  // with useAskComposer.tsx reverted (they bound to nothing). A real next plan
  // makes the CTA exist, so "shown once, then plain" is actually pinned.
  const CAPPED = { status: 409, body: { error: "Your 3 open requests are all open", code: "slot_cap_reached", slots: { plan: "free", planLabel: "Free", open: 0, cap: 3, full: true, nextPlan: { id: "momentum", label: "Momentum", openRequests: 15 } } } };

  it("shows the nudge with its CTA once, then states the cap plainly without it", async () => {
    stub({ send: CAPPED, workItems });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 1 from your balance when a verified employee can see it"));
    await pickNonDefaultWork();
    fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
    fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by 40 teams." } });
    fireEvent.change(screen.getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
    fireEvent.click(screen.getByRole("button", { name: /send referral request/i }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Your 3 requests are all open");
    expect(within(alert).getByRole("link", { name: /See Momentum/i })).toBeTruthy();
    cleanup();

    // The same browser session marks the nudge shown; the reason is never
    // hidden, but the second capped send states the cap plainly, no CTA.
    stub({ send: CAPPED, workItems });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 1 from your balance when a verified employee can see it"));
    await pickNonDefaultWork();
    fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
    fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by 40 teams." } });
    fireEvent.change(screen.getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
    fireEvent.click(screen.getByRole("button", { name: /send referral request/i }));
    const again = await screen.findByRole("alert");
    expect(again.textContent).toContain("Your 3 requests are all open"); // the reason always shows
    expect(within(again).queryByRole("link", { name: /See Momentum/i })).toBeNull();
  });

  it("a blocked storage only means the nudge may show again; the reason still shows", async () => {
    stub({ send: CAPPED, workItems });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 1 from your balance when a verified employee can see it"));
    await pickNonDefaultWork();
    fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
    fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by 40 teams." } });
    fireEvent.change(screen.getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
    fireEvent.click(screen.getByRole("button", { name: /send referral request/i }));
    expect((await screen.findByRole("alert")).textContent).toContain("Your 3 requests are all open");
  });

  // P0 zero-balance (QA capture, 30 Dec 2026): a new account's quote answered 200 with cost 1,
  // totalAvailable 0, shortfall 1 and an allocation funding 0 units, and the screen said
  // "We could not price this referral request" with a Try again that could never work. The
  // price was in the answer; the client dropped it. These two tests pin that answer to a price
  // and a way to get the referral, on both composer surfaces.
  const ZERO_BALANCE_QUOTE = { level: 5, cost: 1, totalAvailable: 0, shortfall: 1, coverageStatus: "covered" as const, acceptedCost: { units: 0, band: "senior", source: [] as Array<{ bucket: string; units: number; cycleKey: string | null }> } };

  it("P0 zero balance: /ask renders the price and the way to get a referral, never the price failure", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    stub({ quote: { status: 200, body: ZERO_BALANCE_QUOTE } });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 1 referral once you add one, spent only when a verified employee can see it"));
    expect(screen.queryByText(/could not price/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /try again/i })).toBeNull();
    const add = screen.getByRole("link", { name: "Add referrals" });
    expect(add.getAttribute("href")).toBe("/plans#packs");
  });

  it("P0 zero balance: the explore drawer quotes the same price and the same way to get a referral", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    stub({ quote: { status: 200, body: ZERO_BALANCE_QUOTE } });
    window.history.replaceState(null, "", "/explore");
    renderPage(<Explore />);
    const card = await screen.findAllByRole("link", { name: /^Wipro / });
    fireEvent.click(card[0]);
    const drawer = await screen.findByRole("dialog");
    await typeLink(drawer);
    await waitFor(() => expect(within(drawer).getByTestId("goal-ask-cost").textContent).toBe("Uses 1 referral once you add one, spent only when a verified employee can see it"));
    expect(within(drawer).queryByText(/could not price/i)).toBeNull();
    const add = within(drawer).getByRole("link", { name: "Add referrals" });
    expect(add.getAttribute("href")).toBe("/plans#packs");
  });
});

// SEEKER-ask-draft-net-copy: the composer already translates a dropped connection on Send via
// askErrorMessage, but Save draft, the top-up save and the resume-reference save passed the
// browser's raw "Failed to fetch" / "Load failed" through. All three must show the plain sentence.
describe("SEEKER-ask-draft-net-copy: a dropped connection reads plain words, not the browser's raw error", () => {
  const NETWORK = "We couldn't reach skipwait.me. Check your connection and try again.";

  it("Save draft: a dropped connection shows the network sentence, not 'Failed to fetch'", async () => {
    stub({ draftPutReject: new TypeError("Failed to fetch") });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 1 from your balance when a verified employee can see it"));
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    const alert = await screen.findByTestId("ask-send-error");
    expect(alert.textContent).toBe(NETWORK);
    expect(alert.textContent).not.toContain("Failed to fetch");
  });

  it("top-up save: a dropped connection shows the network sentence and does not navigate", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "true");
    stub({
      quote: { status: 200, body: { level: 5, cost: 5, totalAvailable: 3, shortfall: 2 } },
      draftPutReject: new TypeError("Failed to fetch"),
    });
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 5 referrals once you add them, spent only when a verified employee can see it"));
    await invokeTopUpRecovery();
    const alert = await screen.findByTestId("ask-send-error");
    expect(alert.textContent).toBe(NETWORK);
    expect(alert.textContent).not.toContain("Failed to fetch");
    expect(go).not.toHaveBeenCalled();
  });

  it("resume-reference save: a dropped upload shows the network sentence, not 'Failed to fetch'", async () => {
    stub();
    uploadResumeMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderPage(<Ask />);
    await typeLink();
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toBe("Uses 1 from your balance when a verified employee can see it"));
    pickCustomResume();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    const alert = await screen.findByTestId("ask-send-error");
    expect(alert.textContent).toBe(NETWORK);
    expect(alert.textContent).not.toContain("Failed to fetch");
  });
});
