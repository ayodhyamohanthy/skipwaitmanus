// @vitest-environment jsdom
// FIRSTVISIT-drafts-keep (packet §2.26): a saved draft keeps the selected resume reference and the
// private-link code, and browser storage never holds resume file bytes.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import { ASK_PREFILL_KEY, askPrefillSchema, readAskPrefill, saveAskPrefill } from "@/lib/askPrefill";
import Ask from "@/pages/Ask";

const { go, searchState, authState, signIn, uploadResumeMock } = vi.hoisted(() => ({
  go: vi.fn(),
  searchState: { value: "" },
  authState: { isLoaded: true, isSignedIn: true },
  signIn: vi.fn(),
  uploadResumeMock: vi.fn(),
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
vi.mock("./signInHandoff", async importOriginal => ({
  ...await importOriginal<typeof import("./signInHandoff")>(),
  goToSeekerSignIn: signIn,
}));
vi.mock("@/lib/resumeUpload", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/resumeUpload")>();
  return { ...actual, uploadResume: uploadResumeMock };
});

const company = (slug: string): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true };
};
const ALL_OPEN: CompanyDirectoryResponse = { companies: LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)), openCount: LAUNCH_COMPANY_SEED.length };
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
const setup = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const CREATED = { requestId: 501, companyDomain: "wipro.com", coverageStatus: "visible", fastTrack: false, slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } };

function stub() {
  let savedDraft: Record<string, unknown> | null = null;
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/companies") return json(200, ALL_OPEN);
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, setup);
    if (path === "/api/work-items") return json(200, { items: [] });
    if (path === "/api/ask-drafts" && method === "GET") return json(200, { draft: savedDraft });
    if (path === "/api/ask-drafts" && method === "PUT") { savedDraft = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>; return json(200, { draft: { ...savedDraft, updatedAt: "x" } }); }
    if (path === "/api/ask-drafts" && method === "DELETE") { savedDraft = null; return json(200, { ok: true }); }
    if (path === "/api/company-referrals" && method === "POST") return json(200, CREATED);
    if (path.startsWith("/api/company-referrals/quote")) return json(200, { level: 1, cost: 1, totalAvailable: 4, shortfall: 0 });
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const page = () => within(document.querySelector("[data-skipwait-screen='ask']") as HTMLElement);
const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Ask /></QueryClientProvider>);
const LINK = "https://careers.wipro.com/jobs/1234567-product-designer";
const fillLink = () => { const input = screen.getByLabelText("Job link"); fireEvent.change(input, { target: { value: LINK } }); fireEvent.blur(input); };
const fillReasons = () => {
  fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
  fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by 40 teams." } });
  fireEvent.change(screen.getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
};

beforeEach(() => {
  authState.isLoaded = true;
  authState.isSignedIn = true;
  searchState.value = "";
  uploadResumeMock.mockReset();
  uploadResumeMock.mockResolvedValue({ id: 901, fileName: "selected-resume.pdf" });
  localStorage.clear();
  sessionStorage.clear();
  signIn.mockReset();
  go.mockReset();
  window.history.replaceState(null, "", "/ask");
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ask prefill draft contract (Refs #2.26)", () => {
  it("round-trips a selected resume reference and private-link code without file bytes", () => {
    const values = new Map<string, string>();
    const store = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
    expect(saveAskPrefill({ companySlug: "wipro", targetRoleUrl: LINK, note: "Strong fit.", resumeId: 901, resumeFileName: "selected-resume.pdf", fastTrackCode: "PRIVATE123" }, store, 1_000)).toBe(true);
    expect(readAskPrefill(store, 1_001)).toEqual({ companySlug: "wipro", targetRoleUrl: LINK, note: "Strong fit.", savedAt: 1_000, resumeId: 901, resumeFileName: "selected-resume.pdf", fastTrackCode: "PRIVATE123" });
    const raw = values.get(ASK_PREFILL_KEY) ?? "";
    expect(raw).not.toMatch(/data:|base64|selected resume bytes/i);
    expect(askPrefillSchema.safeParse({ ...JSON.parse(raw), resumeFile: { fileName: "selected-resume.pdf", dataUrl: "data:application/pdf;base64,AAAA" } }).success).toBe(false);
  });

  it("round-trips a vanity private link (company slug + alias) when no fast code is present", () => {
    const values = new Map<string, string>();
    const store = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
    expect(saveAskPrefill({ companySlug: "wipro", targetRoleUrl: LINK, note: "", fastTrackCompanySlug: "wipro", fastTrackAlias: "helpful-person" }, store, 2_000)).toBe(true);
    expect(readAskPrefill(store, 2_001)).toMatchObject({ fastTrackCompanySlug: "wipro", fastTrackAlias: "helpful-person" });
  });

  it("refuses a resume id without its file name, a half fast-track pair, and non-positive ids", () => {
    const values = new Map<string, string>();
    const store = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
    expect(saveAskPrefill({ companySlug: "wipro", targetRoleUrl: LINK, note: "", resumeId: 901 } as never, store, 1)).toBe(false);
    expect(saveAskPrefill({ companySlug: "wipro", targetRoleUrl: LINK, note: "", fastTrackCompanySlug: "wipro" } as never, store, 1)).toBe(false);
    expect(saveAskPrefill({ companySlug: "wipro", targetRoleUrl: LINK, note: "", resumeId: 0, resumeFileName: "x.pdf" } as never, store, 1)).toBe(false);
  });
});

describe("Save draft keeps the resume choice and private link (Refs #2.26)", () => {
  it("saves the resume reference and fast code, then restores them when /ask reopens without the query", async () => {
    const fetchMock = stub();
    window.history.replaceState(null, "", "/ask?fast=PRIVATE123");
    const first = renderPage();
    await screen.findByRole("heading", { name: "Get referred." });
    fillLink();
    fillReasons();
    await screen.findByTestId("goal-verified-mark");
    const picker = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(picker, { target: { files: [new File(["selected resume bytes"], "selected-resume.pdf", { type: "application/pdf" })] } });
    await waitFor(() => expect(uploadResumeMock).toHaveBeenCalledTimes(1));
    await screen.findByText("selected-resume.pdf");
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toMatch(/^Uses 1/));
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByRole("button", { name: "Draft saved" });

    const saved = JSON.parse(localStorage.getItem(ASK_PREFILL_KEY) ?? "null") as Record<string, unknown>;
    expect(saved).toMatchObject({ resumeId: 901, resumeFileName: "selected-resume.pdf", fastTrackCode: "PRIVATE123" });
    expect(JSON.stringify(saved)).not.toMatch(/data:|base64|selected resume bytes/i);

    first.unmount();
    // A new tab has its own empty sessionStorage and shares the device's localStorage (D-1101).
    sessionStorage.clear();
    window.history.replaceState(null, "", "/ask");
    renderPage();
    await waitFor(() => expect((screen.getByLabelText("Job link") as HTMLInputElement).value).toBe(LINK));
    await screen.findByText("selected-resume.pdf");
    fillReasons();
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url, init]) => String(url) === "/api/company-referrals" && (init as RequestInit | undefined)?.method === "POST")).toHaveLength(1));
    const post = fetchMock.mock.calls.find(([url, init]) => String(url) === "/api/company-referrals" && (init as RequestInit | undefined)?.method === "POST");
    const body = JSON.parse(String((post?.[1] as RequestInit | undefined)?.body));
    expect(body.attachmentIds).toEqual([901]);
    expect(body.fastTrackCode).toBe("PRIVATE123");
    expect(uploadResumeMock).toHaveBeenCalledTimes(1);
  });

  it("uploads a selected non-PDF resume once on Save draft and stores only its reference", async () => {
    stub();
    uploadResumeMock.mockResolvedValue({ id: 902, fileName: "selected-resume.png" });
    renderPage();
    await screen.findByRole("heading", { name: "Get referred." });
    fillLink();
    fillReasons();
    await screen.findByTestId("goal-verified-mark");
    const picker = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(picker, { target: { files: [new File(["selected resume bytes"], "selected-resume.png", { type: "image/png" })] } });
    await screen.findByText("selected-resume.png");
    await waitFor(() => expect(screen.getByTestId("goal-ask-cost").textContent).toMatch(/^Uses 1/));
    expect(uploadResumeMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByRole("button", { name: "Draft saved" });
    expect(uploadResumeMock).toHaveBeenCalledTimes(1);
    const saved = localStorage.getItem(ASK_PREFILL_KEY) ?? "";
    expect(JSON.parse(saved)).toMatchObject({ resumeId: 902, resumeFileName: "selected-resume.png" });
    expect(saved).not.toMatch(/data:|base64|selected resume bytes/i);
  });
});
