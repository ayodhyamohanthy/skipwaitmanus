// @vitest-environment jsdom
// RSEARCH-referrer-ui (D-460, D-475): Find candidates with job-fact filters, anonymous cards and
// Send interest. FICTIONAL candidates and companies only; no identity appears on a card.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReferrerSearchContract from "@shared/referrerSearch";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";
import { onWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import { FindCandidates, FindCandidatesEntry } from "./FindCandidates";

const { auth, state, access } = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: true, getToken: async () => "test-token" },
  state: { searchOn: true },
  access: { current: null as unknown as ReferrerAccessState },
}));
const VERIFIED_ACCESS = { verified: true, domain: "acme.example", companyName: "Acme", companyInitials: "A" };
const UNVERIFIED_ACCESS = { verified: false, domain: "", companyName: null, companyInitials: null };
const CODE_REQUIRED_ACCESS = { ...VERIFIED_ACCESS, codeRequired: true };
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => access.current }));
vi.mock("wouter", () => ({ Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@shared/referrerSearch", async importOriginal => ({
  ...await importOriginal<typeof ReferrerSearchContract>(),
  get REFERRER_SEARCH_ENABLED() { return state.searchOn; },
}));

const CARD_REF = "11111111-1111-4111-8111-111111111111";
const INTEREST_REF = "22222222-2222-4222-8222-222222222222";
const CARD = {
  cardRef: CARD_REF, role: "Product Designer", levelBand: "mid", yearsExperience: 5,
  skills: ["Figma", "Research"], location: { kind: "remote" }, openTo: ["Product Designer"],
  pitch: "I design reliable products and test them with people.",
};
const AGGREGATE = { state: "count", count: 4 };

let routes: Record<string, (init?: RequestInit) => Response>;
const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const path = url.split("?")[0] ?? url;
  const route = routes[path];
  return route ? route(init) : new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
});
const defaultFetch = fetchMock.getMockImplementation()!;
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  auth.isLoaded = true; auth.isSignedIn = true; state.searchOn = true;
  access.current = { status: "verified", access: VERIFIED_ACCESS };
  routes = {
    // D-3701 (REFER-verify-candidates-entry-verdict): the page reads the server's candidate-search verdict first.
    "/api/company-referrals/access": json({ verifiedCompanyAccess: true, workEmailDomain: "acme.example", companyName: "Acme", companyInitials: "A", referrerSearchAvailable: true }),
    "/api/referrer-search/aggregate": json({ aggregate: AGGREGATE }),
    "/api/referrer-search/candidates": json({ cards: [CARD], nextCursor: null, aggregate: AGGREGATE }),
    "/api/referrer-search/interests": json({ interests: [] }),
  };
  fetchMock.mockReset();
  fetchMock.mockImplementation(defaultFetch);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

// RSEARCH-viewer-freshness: the refusal now mounts the in-session step-up, which reads the query client,
// so a refusal render needs the same provider the code_required case already wraps by hand.
const renderWithClient = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);

describe("FindCandidates", () => {
  it("renders nothing while the referrer search switch is off", () => {
    state.searchOn = false;
    const { container } = render(<FindCandidates />);
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the company count and anonymous cards with no identity fields", async () => {
    render(<FindCandidates />);
    expect(await screen.findByTestId("candidate-aggregate")).toHaveProperty("textContent", "4 people want to work at your company");
    expect(await screen.findByRole("heading", { name: "Product Designer" })).toBeTruthy();
    expect(screen.getByText("Figma · Research")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Anonymous candidate cards" })).getByText("Remote")).toBeTruthy();
    expect(screen.getByText(/I design reliable products/)).toBeTruthy();
    expect(screen.getByText(/no name, photo, email, current employer or resume/)).toBeTruthy();
    expect(screen.getByText(/Searching is private; candidates never see who viewed them/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/@|resume file|current employer:/i);
  });

  it("gives the three filter selects a 48px phone control", async () => {
    render(<FindCandidates />);
    await screen.findByRole("heading", { name: "Product Designer" });
    for (const label of ["Job function", "Level", "Location"]) {
      expect(screen.getByLabelText(label).className, label).toContain("max-gdesk:h-12");
    }
  });

  it("gives an accepted interest's Open the referral request link a 44px phone target (D-1364)", async () => {
    routes["/api/referrer-search/interests"] = json({ interests: [{ interestRef: INTEREST_REF, state: "accepted", referralRequestId: 601 }] });
    render(<FindCandidates />);
    const link = await screen.findByRole("link", { name: "Open the referral request" });
    expect(link.getAttribute("href")).toBe("/conversation/601");
    expect(link.className).toContain("max-gdesk:min-h-11");
    expect(link.className).toContain("max-gdesk:inline-flex");
    expect(link.className).toContain("max-gdesk:items-center");
  });

  it("sends the job-fact filters as query parameters", async () => {
    render(<FindCandidates />);
    await screen.findByRole("heading", { name: "Product Designer" });
    fireEvent.change(screen.getByLabelText("Role or title"), { target: { value: "Designer" } });
    fireEvent.change(screen.getByLabelText("Job function"), { target: { value: "Design" } });
    fireEvent.change(screen.getByLabelText("Level"), { target: { value: "mid" } });
    fireEvent.change(screen.getByLabelText("Skills (comma separated)"), { target: { value: "Figma, Research" } });
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "remote" } });
    fireEvent.click(screen.getByRole("button", { name: "Search candidates" }));
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([input]) => String(input)).filter(url => url.startsWith("/api/referrer-search/candidates?"));
      expect(urls.some(url => url.includes("role=Designer") && url.includes("jobFunction=Design") && url.includes("levelBand=mid") && url.includes("skills=Figma%2CResearch") && url.includes("locationKind=remote"))).toBe(true);
    });
  });

  it("sends one interest with the card reference, job link, note and an idempotency key", async () => {
    routes["/api/referrer-search/interests"] = (init) => init?.method === "POST"
      ? json({ interestRef: INTEREST_REF, state: "sent", referralRequestId: null }, 201)()
      : json({ interests: [] })();
    render(<FindCandidates />);
    await screen.findByRole("heading", { name: "Product Designer" });
    fireEvent.change(screen.getByLabelText("Job link at your company"), { target: { value: "https://careers.example.com/jobs/designer" } });
    fireEvent.change(screen.getByLabelText("One-line note"), { target: { value: "Your research work fits this role." } });
    fireEvent.click(screen.getByRole("button", { name: "Send interest" }));
    expect(await screen.findByText("Interest sent. The candidate sees only your company and the role.")).toBeTruthy();
    const post = fetchMock.mock.calls.find(([input, init]) => String(input) === "/api/referrer-search/interests" && init?.method === "POST");
    expect(post).toBeTruthy();
    const body = JSON.parse(String(post?.[1]?.body));
    expect(body).toMatchObject({ cardRef: CARD_REF, job: { kind: "link", url: "https://careers.example.com/jobs/designer" }, note: "Your research work fits this role." });
    expect(body.idempotencyKey).toMatch(/^[a-f0-9-]{36}$/);
  });

  it("lists sent interests and withdraws a waiting one", async () => {
    let withdrawn = false;
    routes["/api/referrer-search/interests"] = (init) => init?.method === "POST"
      ? json({ interestRef: INTEREST_REF, state: "withdrawn", referralRequestId: null })()
      : json({ interests: withdrawn ? [{ interestRef: INTEREST_REF, state: "closed", referralRequestId: null }] : [{ interestRef: INTEREST_REF, state: "sent", referralRequestId: null }] })();
    routes[`/api/referrer-search/interests/${INTEREST_REF}/withdraw`] = () => { withdrawn = true; return json({ interestRef: INTEREST_REF, state: "withdrawn", referralRequestId: null })(); };
    render(<FindCandidates />);
    expect(await screen.findByText("Waiting for the candidate")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw interest" }));
    expect(await screen.findByText("Closed")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([input]) => String(input) === `/api/referrer-search/interests/${INTEREST_REF}/withdraw`)).toBe(true);
  });

  it("shows a retryable error when candidates cannot load and an offline message", async () => {
    routes["/api/referrer-search/candidates"] = json({ error: "Candidate search is temporarily unavailable. Try again." }, 503);
    render(<FindCandidates />);
    expect(await screen.findByText("We couldn’t load candidates")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    cleanup();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    fetchMock.mockImplementation(async () => { throw new TypeError("offline"); });
    render(<FindCandidates />);
    expect(await screen.findByText("You're offline. Connect to find candidates.")).toBeTruthy();
  });

  it("signed out, the gate links the work-email sign-in returning to find candidates and fetches nothing (D-030, D-721)", () => {
    auth.isSignedIn = false;
    render(<FindCandidates />);
    const link = screen.getByRole("link", { name: "Sign in" });
    expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer%2Ffind-candidates");
    expect(screen.getByText("Sign in with your work email to find opted-in candidates at your company.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the company count and a working Find candidates link on the referrer-home/verify entry", async () => {
    render(<FindCandidatesEntry getToken={async () => "test-token"} />);
    await waitFor(() => expect(screen.getByTestId("find-candidates-entry").textContent).toContain("4 people want to work at your company"));
    expect(screen.getByRole("heading", { name: "Find people who want a referral at your company." })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Find candidates" }).getAttribute("href")).toBe("/referrer/find-candidates");
  });

  it("hides the entry and makes no request while the switch is off", () => {
    state.searchOn = false;
    const { container } = render(<FindCandidatesEntry getToken={async () => "test-token"} />);
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("hides the entry and makes no request when the server says the viewer cannot search (BUG-3347)", () => {
    const { container } = render(<FindCandidatesEntry getToken={async () => "test-token"} available={false} />);
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a code_required personal-login session sees the in-session work-email step-up and fetches no search route (D-057)", async () => {
    access.current = { status: "code_required", access: CODE_REQUIRED_ACCESS };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><FindCandidates /></QueryClientProvider>);
    expect(await screen.findByText(/Confirm you still work at Acme with a code to your work email/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send code" })).toBeTruthy();
    expect(screen.queryByText("We couldn’t load candidates")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByLabelText("Role or title")).toBeNull();
    expect(fetchMock.mock.calls.some(([input]) => String(input).startsWith("/api/referrer-search/"))).toBe(false);
  });

  it("a signed-in unverified account sees the /verify card and fetches no search route", () => {
    access.current = { status: "unverified", access: UNVERIFIED_ACCESS };
    render(<FindCandidates />);
    const link = screen.getByRole("link", { name: "Verify your work email" });
    expect(link.getAttribute("href")).toBe("/verify?returnTo=%2Freferrer%2Ffind-candidates");
    expect(screen.queryByText("We couldn’t load candidates")).toBeNull();
    expect(screen.queryByLabelText("Role or title")).toBeNull();
    expect(fetchMock.mock.calls.some(([input]) => String(input).startsWith("/api/referrer-search/"))).toBe(false);
  });

  it("shows the loading state while the referrer verdict is checking and fetches no search route", () => {
    access.current = { status: "checking" };
    render(<FindCandidates />);
    expect(screen.getByText("Find people who want a referral at your company.")).toBeTruthy();
    expect(screen.queryByLabelText("Role or title")).toBeNull();
    expect(fetchMock.mock.calls.some(([input]) => String(input).startsWith("/api/referrer-search/"))).toBe(false);
  });

  it("shows a retryable access error when the referrer verdict check fails and fetches no search route", () => {
    const retry = vi.fn();
    access.current = { status: "error", error: new Error("We could not check your work-email verification."), retrying: false, retry };
    render(<FindCandidates />);
    expect(screen.getByText("We could not check your work-email verification.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Role or title")).toBeNull();
    expect(fetchMock.mock.calls.some(([input]) => String(input).startsWith("/api/referrer-search/"))).toBe(false);
  });

  // D-3701 (REFER-verify-candidates-entry-verdict): a verified account the server says cannot use candidate
  // search reads a truthful unavailable state instead of the 403 verify message, and makes no search request.
  it("shows a truthful unavailable state and makes no search request when the server says the viewer cannot search", async () => {
    routes["/api/company-referrals/access"] = json({ verifiedCompanyAccess: true, workEmailDomain: "acme.example", companyName: "Acme", companyInitials: "A", referrerSearchAvailable: false });
    render(<FindCandidates />);
    expect(await screen.findByText("Candidate search is available for verified employees at listed companies.")).toBeTruthy();
    expect(screen.queryByText(/Verify your work email to see candidates/)).toBeNull();
    expect(screen.queryByText("We couldn’t load candidates")).toBeNull();
    expect(screen.queryByLabelText("Role or title")).toBeNull();
    expect(fetchMock.mock.calls.some(([input]) => String(input).startsWith("/api/referrer-search/"))).toBe(false);
  });

  it("fails closed and makes no search request when the candidate-search verdict cannot be read", async () => {
    routes["/api/company-referrals/access"] = json({ error: "We could not check your work-email verification." }, 503);
    render(<FindCandidates />);
    expect(await screen.findByText("We couldn’t load candidates")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByLabelText("Role or title")).toBeNull();
    expect(fetchMock.mock.calls.some(([input]) => String(input).startsWith("/api/referrer-search/"))).toBe(false);
  });

  it("raises the work-email step-up signal when the candidate search is refused for work_email_code_required", async () => {
    const listener = vi.fn();
    const unsubscribe = onWorkEmailCodeRequired(listener);
    routes["/api/referrer-search/candidates"] = json({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }, 403);
    renderWithClient(<FindCandidates />);
    expect(await screen.findByText(/Confirm you still work at Acme with a code to your work email/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send code" })).toBeTruthy();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("keeps the server sentence and raises no step-up signal for a non-step-up 403 search refusal", async () => {
    const listener = vi.fn();
    const unsubscribe = onWorkEmailCodeRequired(listener);
    routes["/api/referrer-search/candidates"] = json({ error: "Verify your work email to see candidates." }, 403);
    render(<FindCandidates />);
    expect(await screen.findByText("Verify your work email to see candidates.")).toBeTruthy();
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("raises the work-email step-up signal when sending an interest is refused for work_email_code_required", async () => {
    const listener = vi.fn();
    const unsubscribe = onWorkEmailCodeRequired(listener);
    routes["/api/referrer-search/interests"] = (init) => init?.method === "POST"
      ? json({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }, 403)()
      : json({ interests: [] })();
    render(<FindCandidates />);
    await screen.findByRole("heading", { name: "Product Designer" });
    fireEvent.change(screen.getByLabelText("Job link at your company"), { target: { value: "https://careers.example.com/jobs/designer" } });
    fireEvent.change(screen.getByLabelText("One-line note"), { target: { value: "Your research work fits this role." } });
    fireEvent.click(screen.getByRole("button", { name: "Send interest" }));
    expect(await screen.findByText("Confirm your work email with a code to continue.")).toBeTruthy();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("raises the work-email step-up signal when the company count read is refused for work_email_code_required", async () => {
    const listener = vi.fn();
    const unsubscribe = onWorkEmailCodeRequired(listener);
    routes["/api/referrer-search/aggregate"] = json({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }, 403);
    render(<FindCandidates />);
    await waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
    unsubscribe();
  });

  it("raises the work-email step-up signal when the sent-interests read is refused for work_email_code_required", async () => {
    const listener = vi.fn();
    const unsubscribe = onWorkEmailCodeRequired(listener);
    routes["/api/referrer-search/interests"] = json({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }, 403);
    renderWithClient(<FindCandidates />);
    expect(await screen.findByText(/Confirm you still work at Acme with a code to your work email/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send code" })).toBeTruthy();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("raises the work-email step-up signal when loading more candidates is refused for work_email_code_required", async () => {
    const listener = vi.fn();
    const unsubscribe = onWorkEmailCodeRequired(listener);
    let calls = 0;
    routes["/api/referrer-search/candidates"] = () => {
      calls += 1;
      return calls === 1
        ? json({ cards: [CARD], nextCursor: "page2.more", aggregate: AGGREGATE })()
        : json({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }, 403)();
    };
    renderWithClient(<FindCandidates />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more candidates" }));
    expect(await screen.findByText(/Confirm you still work at Acme with a code to your work email/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send code" })).toBeTruthy();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("raises the work-email step-up signal when withdrawing an interest is refused for work_email_code_required", async () => {
    const listener = vi.fn();
    const unsubscribe = onWorkEmailCodeRequired(listener);
    routes["/api/referrer-search/interests"] = json({ interests: [{ interestRef: INTEREST_REF, state: "sent", referralRequestId: null }] });
    routes[`/api/referrer-search/interests/${INTEREST_REF}/withdraw`] = () => json({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }, 403)();
    renderWithClient(<FindCandidates />);
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw interest" }));
    expect(await screen.findByText(/Confirm you still work at Acme with a code to your work email/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send code" })).toBeTruthy();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});
