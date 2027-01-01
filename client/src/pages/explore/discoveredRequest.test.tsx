// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askCostLine } from "@shared/moneyCopy";
import { COMPANY_COVERAGE_CHANGED } from "@shared/openAskSlots";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import type * as CompaniesModule from "@shared/companies";
import type * as SignInHandoffModule from "./signInHandoff";
import { ASK_PREFILL_KEY } from "@/lib/askPrefill";
import { ASK_NETWORK_ERROR } from "@/components/ask/askApi";
import { ASK_IDEMPOTENCY_KEY } from "./askSend";
import { DISCOVERY_HANDOFF_KEY, saveDiscoveryHandoff } from "./discoveryHandoff";

const state = vi.hoisted(() => ({ enabled: true, signedIn: true, resume: true, go: vi.fn(), signIn: vi.fn() }));
vi.mock("@shared/companies", async importOriginal => ({
  ...await importOriginal<typeof CompaniesModule>(),
  get DISCOVERED_REQUEST_ENABLED() { return state.enabled; },
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: state.signedIn, userId: state.signedIn ? "user-7" : null, getToken: async () => state.signedIn ? "test-token" : null }),
  useUser: () => ({ user: state.signedIn ? { fullName: "Test Seeker", primaryEmailAddress: { emailAddress: "seeker@example.com" }, emailAddresses: [] } : null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "unverified" }) }));
vi.mock("wouter", () => ({
  Link: ({ children, onClick, ...props }: React.ComponentProps<"a">) => <a {...props} onClick={event => { onClick?.(event); event.preventDefault(); }}>{children}</a>,
  useLocation: () => [window.location.pathname, state.go],
  useSearch: () => window.location.search,
  useRoute: () => [false, {}],
}));
vi.mock("./signInHandoff", async importOriginal => ({
  ...await importOriginal<typeof SignInHandoffModule>(), goToSeekerSignIn: state.signIn,
}));

import Ask from "../Ask";
import { useAskComposer } from "./useAskComposer";

const PICK = { name: "Acme Corp", domain: "acme.example" };
const LINK = "https://careers.acme.example/jobs/engineer";
const REASON = "Built a reliable onboarding flow and shipped a design system used by forty teams.";
const WAITING = { requestId: 501, companyDomain: PICK.domain, coverageStatus: "waiting_for_company_coverage", fastTrack: false };
const seed = LAUNCH_COMPANY_SEED[0];
if (!seed) throw new Error("The launch directory fixture must contain a company");
const DIRECTORY_COMPANY = { ...seed, functions: [...seed.functions], domains: [...seed.domains] };
const oldDraft = { companySlug: seed.slug, targetRoleUrl: `https://${seed.domains[0]}/jobs/unrelated`, note: "A stale directory draft must never fill a newly discovered request.", updatedAt: "2026-11-30T12:00:00.000Z" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function stub(send: () => Response | Promise<Response> = () => json(200, WAITING)) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/companies") return json(200, { companies: [DIRECTORY_COMPANY] });
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 0 } });
    if (path === "/api/profile/setup") return json(200, { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "", resume: state.resume ? { id: 77, fileName: "resume.pdf" } : null });
    if (path === "/api/ask-drafts" && method === "GET") return json(200, { draft: state.enabled ? oldDraft : null });
    if (path === "/api/ask-drafts" && method === "DELETE") return json(200, { ok: true });
    if (path === "/api/company-referrals" && method === "POST") return send();
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const provider = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};
const renderAsk = () => render(<Ask />, { wrapper: provider() });
const posts = (fetchMock: ReturnType<typeof stub>) => fetchMock.mock.calls.filter(([url, init]) => String(url) === "/api/company-referrals" && init?.method === "POST");
const fillReasons = () => fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: REASON } });
const optionalLink = () => screen.getByLabelText("Job link (optional)") as HTMLInputElement;
const fillLink = (value: string) => { fireEvent.change(optionalLink(), { target: { value } }); fireEvent.blur(optionalLink()); };
const send = () => fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));

beforeEach(() => {
  state.enabled = true;
  state.signedIn = true;
  state.resume = true;
  state.go.mockReset();
  state.signIn.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/ask");
  vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });


describe("discovered /ask composer", () => {
  it("sends a linkless waiting request with a real resume and no forged directory identity or top-up", async () => {
    const fetchMock = stub();
    sessionStorage.setItem(ASK_PREFILL_KEY, JSON.stringify({ companySlug: oldDraft.companySlug, targetRoleUrl: oldDraft.targetRoleUrl, note: oldDraft.note, savedAt: Date.now() }));
    saveDiscoveryHandoff(PICK);
    renderAsk();
    await screen.findByText("resume.pdf");
    expect(screen.getByRole("heading", { name: "Get referred at Acme Corp." })).toBeTruthy();
    expect(optionalLink().value).toBe("");
    expect((screen.getByPlaceholderText(/One result/) as HTMLTextAreaElement).value).toBe("");
    expect(screen.getByText(PICK.domain)).toBeTruthy();
    expect(screen.queryByTestId("goal-verified-mark")).toBeNull();
    expect(screen.getByTestId("goal-ask-cost").textContent).toBe(askCostLine({ open: false, balance: null }).line);
    expect(screen.queryByRole("link", { name: /Add credits|View referral options/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    fillReasons();
    send();
    await screen.findByRole("heading", { name: "Referral request saved for Acme Corp." });
    expect(posts(fetchMock)).toHaveLength(1);
    expect(JSON.parse(String(posts(fetchMock)[0][1]?.body))).toEqual({
      discoveredCompany: PICK, expectedCoverage: "waiting_for_company_coverage", attachmentIds: [77], candidateMessage: REASON,
    });
    expect(screen.getByText(/nothing was spent/)).toBeTruthy();
    expect(screen.getByText("Waiting")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send referral request" })).toBeNull();
    expect(localStorage.getItem(DISCOVERY_HANDOFF_KEY)).toBeNull();
    expect(sessionStorage.getItem(ASK_PREFILL_KEY)).toBeNull();
    expect(sessionStorage.getItem(ASK_IDEMPOTENCY_KEY)).toBeNull();
  });

  // HARDEN-ask-link-resolve (owner, 21 Dec 2026): an answer that fails the route's strict schema used to
  // disappear in a bare catch. The person must still get the honest copy, and nothing may be guessed.
  it("keeps the honest copy when the worldwide search answers something it cannot use", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      const method = init?.method ?? "GET";
      if (path.startsWith("/api/search")) return json(200, { companies: [] });
      if (path === "/api/companies") return json(200, { companies: [DIRECTORY_COMPANY] });
      if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 0 } });
      if (path === "/api/profile/setup") return json(200, { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "", resume: { id: 77, fileName: "resume.pdf" } });
      if (path === "/api/ask-drafts" && method === "GET") return json(200, { draft: null });
      if (path === "/api/ask-drafts" && method === "DELETE") return json(200, { ok: true });
      return json(404, { error: "not found" });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderAsk();
    await screen.findByText("resume.pdf");
    const field = screen.getByLabelText("Job link") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "https://jobs.smartrecruiters.com/swiggy/6000000001399697" } });
    fireEvent.blur(field);
    // Behaviour, not wording: this patch does not depend on which honest sentence the field shows
    // (that is the copy patch's assertion). What must hold here is that no company was resolved from an
    // unusable answer and nothing was sent on a guess.
    expect(screen.queryByRole("heading", { name: /Get referred at Swiggy/ })).toBeNull();
    expect(screen.getByLabelText("Job link")).toBeTruthy();
    expect(posts(fetchMock)).toHaveLength(0);
  });

  // SCORECARD-ask-unlisted (owner, 21 Dec 2026): the composer opens the door itself for a company the
  // directory does not hold. The worldwide search's verified candidate becomes the request's company, so
  // the send leaves flagged for coverage instead of stopping at a list the employer is not on.
  it("resolves an unmatched link through the worldwide search and sends that verified company", async () => {
    const swiggy = { name: "Swiggy", domain: "swiggy.in" };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      const method = init?.method ?? "GET";
      // The composer parses this with the route's own strict schema (shared/search.ts), so the stub
      // answers a complete body: a partial one throws, the effect's catch swallows it, and nothing is set.
      if (path.startsWith("/api/search")) return json(200, { kind: "company-name", query: "swiggy", companies: [], discovered: [{ ...swiggy, source: "wikidata" }], discoveryState: "ok", jobLink: null, jobs: [], catalogState: "ok" });
      if (path === "/api/companies") return json(200, { companies: [DIRECTORY_COMPANY] });
      if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 0 } });
      if (path === "/api/profile/setup") return json(200, { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "", resume: { id: 77, fileName: "resume.pdf" } });
      if (path === "/api/ask-drafts" && method === "GET") return json(200, { draft: null });
      if (path === "/api/ask-drafts" && method === "DELETE") return json(200, { ok: true });
      if (path === "/api/company-referrals" && method === "POST") return json(200, { requestId: 502, companyDomain: swiggy.domain, coverageStatus: "waiting_for_company_coverage", fastTrack: false });
      return json(404, { error: "not found" });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderAsk();
    await screen.findByText("resume.pdf");
    const field = screen.getByLabelText("Job link") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "https://jobs.smartrecruiters.com/swiggy/6000000001399697" } });
    fireEvent.blur(field);
    // The verified company the search returned is now this request's company.
    await waitFor(() => expect(screen.getByText(swiggy.domain)).toBeTruthy());
    expect(screen.getByRole("heading", { name: `Get referred at ${swiggy.name}.` })).toBeTruthy();
    fillReasons();
    send();
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
    expect(JSON.parse(String(posts(fetchMock)[0][1]?.body))).toMatchObject({
      discoveredCompany: swiggy,
      expectedCoverage: "waiting_for_company_coverage",
      targetRoleUrl: "https://jobs.smartrecruiters.com/swiggy/6000000001399697",
    });
  });

  it("switch off retains the required-link form and never sends a discovery identity", async () => {
    state.enabled = false;
    const fetchMock = stub();
    saveDiscoveryHandoff(PICK);
    renderAsk();
    await screen.findByText("resume.pdf");
    expect(screen.queryByLabelText("Job link (optional)")).toBeNull();
    fillReasons();
    send();
    await screen.findByRole("alert");
    expect(posts(fetchMock)).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Job link"), { target: { value: LINK } });
    send();
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
    expect(JSON.parse(String(posts(fetchMock)[0][1]?.body))).not.toHaveProperty("discoveredCompany");
  });

  it("does not consume or enable a discovery handoff in the directory drawer", () => {
    stub();
    saveDiscoveryHandoff(PICK);
    window.history.replaceState(null, "", "/explore");
    const { result } = renderHook(() => useAskComposer(null), { wrapper: provider() });
    expect(result.current.discoveredCompany).toBeNull();
    expect(result.current.linkOptional).toBe(false);
    expect(localStorage.getItem(DISCOVERY_HANDOFF_KEY)).not.toBeNull();
  });

  it.each(["javascript:alert(1)", "https://unrelated.example/jobs/1"])("blocks a nonempty unsafe or mismatched optional link (%s)", async value => {
    const fetchMock = stub();
    saveDiscoveryHandoff(PICK);
    renderAsk();
    await screen.findByText("resume.pdf");
    fillReasons();
    fillLink(value);
    send();
    await screen.findAllByRole("alert");
    expect(posts(fetchMock)).toHaveLength(0);
    expect(optionalLink().value).toBe(value);
    expect(optionalLink().getAttribute("aria-invalid")).toBe("true");
  });

  it.each([LINK, "https://www.linkedin.com/jobs/view/123456789"])("keeps a valid optional URL in the real send (%s)", async value => {
    const fetchMock = stub();
    saveDiscoveryHandoff(PICK);
    renderAsk();
    await screen.findByText("resume.pdf");
    fillReasons();
    fillLink(value);
    send();
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
    expect(JSON.parse(String(posts(fetchMock)[0][1]?.body))).toMatchObject({ discoveredCompany: PICK, targetRoleUrl: value, expectedCoverage: "waiting_for_company_coverage" });
  });

  it("still requires reasons and a resume for a linkless request", async () => {
    state.resume = false;
    const fetchMock = stub();
    saveDiscoveryHandoff(PICK);
    const view = renderAsk();
    send();
    expect((await screen.findAllByText(/Add your resume/)).length).toBeGreaterThan(0);
    expect(posts(fetchMock)).toHaveLength(0);
    view.unmount();
    state.resume = true;
    saveDiscoveryHandoff(PICK);
    renderAsk();
    await screen.findByText("resume.pdf");
    send();
    expect((await screen.findAllByText(/Write your reasons first/)).length).toBeGreaterThan(0);
    expect(posts(fetchMock)).toHaveLength(0);
  });

  it("tells a signed-out visitor what is missing before the press, and leaves the press enabled (D-45001)", async () => {
    // 30 Dec 2026: "Sign in and send" showed no reason at all while reasons were empty, so a stranger's press
    // looked like a broken send. The reason now appears before the press. The press itself stays enabled on
    // purpose - it saves the prefill and opens /sign-in (D-45001) - so this pins both halves.
    state.signedIn = false;
    const fetchMock = stub();
    saveDiscoveryHandoff(PICK);
    renderAsk();
    expect((await screen.findAllByText(/Write your reasons first/)).length).toBeGreaterThan(0);
    const button = screen.getByRole("button", { name: "Sign in and send" });
    expect(button.getAttribute("aria-disabled")).toBeNull();
    expect(posts(fetchMock)).toHaveLength(0);
  });

  it.each(["", LINK])("retains the pick, note and optional link through sign-in (%s)", async value => {
    state.signedIn = false;
    const fetchMock = stub();
    window.history.replaceState(null, "", "/ask?fast=unrelated&post=12");
    saveDiscoveryHandoff(PICK);
    const first = renderAsk();
    fillReasons();
    if (value) fillLink(value);
    fireEvent.click(screen.getByRole("button", { name: "Sign in and send" }));
    await waitFor(() => expect(state.signIn).toHaveBeenCalledWith("/ask"));
    expect(posts(fetchMock)).toHaveLength(0);
    expect(JSON.parse(sessionStorage.getItem(ASK_PREFILL_KEY) ?? "null")).toEqual({ companySlug: null, discoveredCompany: PICK, targetRoleUrl: value, note: REASON, savedAt: expect.any(Number) });
    first.unmount();
    state.signedIn = true;
    renderAsk();
    await screen.findByText("resume.pdf");
    expect(optionalLink().value).toBe(value);
    expect((screen.getByPlaceholderText(/One result/) as HTMLTextAreaElement).value).toBe(REASON);
    send();
    await screen.findByRole("heading", { name: "Referral request saved for Acme Corp." });
    expect(JSON.parse(String(posts(fetchMock)[0][1]?.body))).toMatchObject({ discoveredCompany: PICK, candidateMessage: REASON });
  });

  it("keeps all inputs when sign-in persistence is refused instead of silently losing the pick", async () => {
    state.signedIn = false;
    stub();
    saveDiscoveryHandoff(PICK);
    renderAsk();
    fillReasons();
    fillLink(LINK);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    fireEvent.click(screen.getByRole("button", { name: "Sign in and send" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(state.signIn).not.toHaveBeenCalled();
    expect(optionalLink().value).toBe(LINK);
    expect((screen.getByPlaceholderText(/One result/) as HTMLTextAreaElement).value).toBe(REASON);
  });

  it("retains a linkless draft offline and sends only after reconnecting", async () => {
    const fetchMock = stub();
    saveDiscoveryHandoff(PICK);
    renderAsk();
    await screen.findByText("resume.pdf");
    fillReasons();
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event("offline")); });
    expect(screen.getByRole("button", { name: "Send referral request" }).getAttribute("aria-disabled")).toBe("true");
    send();
    expect(posts(fetchMock)).toHaveLength(0);
    expect(optionalLink().value).toBe("");
    expect((screen.getByPlaceholderText(/One result/) as HTMLTextAreaElement).value).toBe(REASON);
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event("online")); });
    send();
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
  });

  it.each([409, 429, 503, "network"] as const)("retains inputs and the submission key after %s; retry reaches terminal waiting once", async failure => {
    let fail = true;
    const fetchMock = stub(() => {
      if (!fail) return json(200, WAITING);
      if (failure === "network") throw new TypeError("Failed to fetch");
      return json(failure, { error: "Company verification is unavailable. Try again." });
    });
    saveDiscoveryHandoff(PICK);
    renderAsk();
    await screen.findByText("resume.pdf");
    fillReasons();
    fillLink(LINK);
    send();
    expect((await screen.findByRole("alert")).textContent).toContain(failure === "network" ? ASK_NETWORK_ERROR : "Company verification is unavailable");
    expect(optionalLink().value).toBe(LINK);
    expect((screen.getByPlaceholderText(/One result/) as HTMLTextAreaElement).value).toBe(REASON);
    expect(screen.getByText("resume.pdf")).toBeTruthy();
    const key = sessionStorage.getItem(ASK_IDEMPOTENCY_KEY);
    expect(key).toBeTruthy();
    fail = false;
    send();
    await screen.findByRole("heading", { name: "Referral request saved for Acme Corp." });
    const attempts = posts(fetchMock);
    expect(attempts).toHaveLength(2);
    expect(attempts[0][1]?.body).toBe(attempts[1][1]?.body);
    expect(new Headers(attempts[0][1]?.headers).get("Idempotency-Key")).toBe(key);
    expect(new Headers(attempts[1][1]?.headers).get("Idempotency-Key")).toBe(key);
  });

  it("a coverage race offers the server's real company page without auto-resending or losing the pick", async () => {
    const fetchMock = stub(() => json(409, { code: COMPANY_COVERAGE_CHANGED, companySlug: "acme-official", error: "Coverage changed. Review the current price before sending." }));
    saveDiscoveryHandoff(PICK);
    renderAsk();
    await screen.findByText("resume.pdf");
    fillReasons();
    send();
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("link", { name: "Review company and cost" }).getAttribute("href")).toBe("/explore/acme-official");
    expect(posts(fetchMock)).toHaveLength(1);
    expect(optionalLink().value).toBe("");
    expect(screen.getByRole("heading", { name: "Get referred at Acme Corp." })).toBeTruthy();
    expect((screen.getByPlaceholderText(/One result/) as HTMLTextAreaElement).value).toBe(REASON);
  });
});
