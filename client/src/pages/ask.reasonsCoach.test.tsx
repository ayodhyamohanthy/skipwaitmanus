// @vitest-environment jsdom
// REASONS-coach-ui-qa (D-094/D-431): the real /ask composer mounts the
// click-only coaching control. Coaching is explicit, keyed, and never changes
// the composer's reasons, eligibility, or the live Send payload while the
// shared switch stays off.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import { REASONS_COACH_HELP, REASONS_COACH_LIMIT_MESSAGE, type ReasonsCoachResponse } from "@shared/reasonsCoach";
import Ask from "./Ask";

const feature = vi.hoisted(() => ({ enabled: false }));
vi.mock("@shared/reasonsCoach", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/reasonsCoach")>(),
  get REASONS_COACH_ENABLED() { return feature.enabled; },
}));
vi.mock("@/lib/sentry", () => ({ captureClientError: vi.fn() }));
// SEEKER-wait-expectation (D-438) ships the answer-time switch on; these journeys keep the composer isolated from its optional read.
vi.mock("@shared/companyResponseTime", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companyResponseTime")>(),
  COMPANY_RESPONSE_TIME_ENABLED: false,
}));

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
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
const setup = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const CREATED = { requestId: 501, companyDomain: "wipro.com", coverageStatus: "visible", fastTrack: false, slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } };
const REASONS = ["Led a checkout redesign that cut drop-off 18%.", "Shipped a design system used by 40 teams.", "Built the onboarding flow end to end."];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const coachResponse = (questions: ReasonsCoachResponse["questions"], status = 200) => new Response(JSON.stringify({ questions }), { status });

function stub(coach: () => Promise<unknown>) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/companies") return json(200, ALL_OPEN);
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, setup);
    if (path === "/api/ask-drafts" && method === "GET") return json(200, { draft: null });
    if (path === "/api/ask-drafts" && method === "PUT") return json(200, { draft: { ...(JSON.parse(String(init?.body)) as object), updatedAt: "x" } });
    if (path === "/api/ask-drafts" && method === "DELETE") return json(200, { ok: true });
    if (path === "/api/company-response-time") return json(200, { version: 1, windowDays: 90, state: "insufficient" });
    if (path === "/api/ask/reasons-coach" && method === "POST") return coach();
    if (path === "/api/company-referrals" && method === "POST") return json(200, CREATED);
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><Ask /></QueryClientProvider>);
const fillLink = () => {
  const input = screen.getByLabelText("Job link");
  fireEvent.change(input, { target: { value: "https://careers.wipro.com/jobs/1234567-product-designer" } });
  fireEvent.blur(input);
};
const fillReasons = () => {
  fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: REASONS[0] } });
  fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: REASONS[1] } });
  fireEvent.change(screen.getByPlaceholderText(/A third reason/), { target: { value: REASONS[2] } });
};
const posts = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url, init]) => String(url) === "/api/company-referrals" && (init as RequestInit | undefined)?.method === "POST");
const coachCalls = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url]) => String(url) === "/api/ask/reasons-coach");

beforeEach(() => {
  feature.enabled = false;
  authState.isLoaded = true;
  authState.isSignedIn = true;
  searchState.value = "";
  sessionStorage.clear();
  signIn.mockReset();
  go.mockReset();
  window.history.replaceState(null, "", "/ask");
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("/ask reasons coaching (D-094)", () => {
  it("mounts no coach control with the shipped switch off and keeps the live Send contract unchanged", async () => {
    const fetchMock = stub(() => Promise.resolve(coachResponse([])));
    renderPage();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Get referred." })).toBeTruthy());
    fillLink();
    fillReasons();
    expect(screen.queryByRole("button", { name: "Sharpen this" })).toBeNull();
    expect(coachCalls(fetchMock)).toHaveLength(0);
    await screen.findByTestId("goal-verified-mark");
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    await screen.findByRole("status");
    const call = posts(fetchMock)[0] as unknown as [string, { body: string }];
    expect(JSON.parse(call[1].body)).toMatchObject({
      companySlug: "wipro",
      targetRoleUrl: "https://careers.wipro.com/jobs/1234567-product-designer",
      attachmentIds: [77],
      candidateMessage: `${REASONS[0]}\n${REASONS[1]}\n${REASONS[2]}`,
    });
  });

  it("sends the unchanged ask while a slow coach request is pending and keeps the coach's key and body exact", async () => {
    feature.enabled = true;
    let finishCoach: ((value: Response) => void) | undefined;
    const fetchMock = stub(() => new Promise<unknown>(resolve => { finishCoach = resolve; }));
    renderPage();
    fillLink();
    fillReasons();
    await screen.findByTestId("goal-verified-mark");
    expect(coachCalls(fetchMock)).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Sharpen this" }));
    await screen.findByRole("button", { name: "Finding questions…" });
    expect(coachCalls(fetchMock)).toHaveLength(1);
    const [coachUrl, coachInit] = coachCalls(fetchMock)[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(coachUrl).toBe("/api/ask/reasons-coach");
    expect(coachInit.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(JSON.parse(coachInit.body)).toEqual({ reasons: REASONS, companyName: "Wipro" });

    const send = screen.getByRole("button", { name: "Send referral request" });
    expect(send.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(send);
    const status = await screen.findByRole("status");
    expect(within(status).getByRole("heading", { name: "Referral request sent to Wipro." })).toBeTruthy();
    const sendCall = posts(fetchMock)[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(JSON.parse(sendCall[1].body)).toMatchObject({
      companySlug: "wipro",
      targetRoleUrl: "https://careers.wipro.com/jobs/1234567-product-designer",
      attachmentIds: [77],
      candidateMessage: `${REASONS[0]}\n${REASONS[1]}\n${REASONS[2]}`,
    });
    expect(Object.keys(JSON.parse(sendCall[1].body) as Record<string, unknown>).sort()).toEqual([
      "attachmentIds", "candidateMessage", "companySlug", "targetRoleUrl",
    ]);
    expect(coachCalls(fetchMock)).toHaveLength(1);
    finishCoach?.(coachResponse(["Which result did you get there?"]));
  });

  it.each(["empty", "limit", "http", "network"] as const)("shows help for a %s coaching answer and still sends the same payload without a retry", async kind => {
    feature.enabled = true;
    const fetchMock = stub(async () => {
      if (kind === "empty") return coachResponse([]);
      if (kind === "limit") return coachResponse([], 429);
      if (kind === "http") return coachResponse([], 503);
      throw new TypeError("Failed to fetch");
    });
    renderPage();
    fillLink();
    fillReasons();
    await screen.findByTestId("goal-verified-mark");
    fireEvent.click(screen.getByRole("button", { name: "Sharpen this" }));
    const expected = kind === "limit" ? REASONS_COACH_LIMIT_MESSAGE : REASONS_COACH_HELP;
    expect(await screen.findByText(expected)).toBeTruthy();
    expect(coachCalls(fetchMock)).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Send referral request" }).getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    await screen.findByRole("status");
    const sendCall = posts(fetchMock)[0] as unknown as [string, { body: string }];
    expect(JSON.parse(sendCall[1].body)).toMatchObject({
      companySlug: "wipro",
      candidateMessage: `${REASONS[0]}\n${REASONS[1]}\n${REASONS[2]}`,
    });
    expect(coachCalls(fetchMock)).toHaveLength(1);
  });

  it("discards a late coach answer after an edit and sends the edited reasons unchanged", async () => {
    feature.enabled = true;
    let finishCoach: ((value: Response) => void) | undefined;
    const fetchMock = stub(() => new Promise<unknown>(resolve => { finishCoach = resolve; }));
    renderPage();
    fillLink();
    fillReasons();
    await screen.findByTestId("goal-verified-mark");
    fireEvent.click(screen.getByRole("button", { name: "Sharpen this" }));
    await waitFor(() => expect(coachCalls(fetchMock)).toHaveLength(1));
    const edited = "Shipped a design system used by 42 teams.";
    fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: edited } });
    finishCoach?.(coachResponse(["Which result did you get there?"]));
    await waitFor(() => expect(screen.getByRole("button", { name: "Sharpen this" }).getAttribute("aria-busy")).not.toBe("true"));
    expect(screen.queryByText("Which result did you get there?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    await screen.findByRole("status");
    const sendCall = posts(fetchMock)[0] as unknown as [string, { body: string }];
    expect(JSON.parse(sendCall[1].body).candidateMessage).toBe(`${REASONS[0]}\n${edited}\n${REASONS[2]}`);
  });
});
