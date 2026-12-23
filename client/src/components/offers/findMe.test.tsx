// @vitest-environment jsdom
// RSEARCH-seeker-ui (D-460/D-475): the seeker's opt-in, exclusions and Interests
// list with the exact quote before Accept. Faults read as errors, never as state.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FindMeToggle } from "@/pages/goal/settings/FindMeToggle";
import type { ReferrerSearchInterest, ReferrerSearchProfile } from "@shared/referrerSearch";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUOTE = { level: 2, cost: 1, totalAvailable: 1, shortfall: 0, coverageStatus: "covered", acceptedCost: { units: 1, band: "mid", source: [{ bucket: "included", units: 1, cycleKey: "2026-12" }] } };
const INTEREST: ReferrerSearchInterest = {
  interestRef: "11111111-1111-4111-8111-111111111111", companySlug: "acme", companyName: "Acme", role: "Product Designer",
  job: { kind: "catalog", catalogJobId: 12 }, note: "Loved your portfolio.", state: "sent",
  createdAt: "2026-12-18T00:00:00.000Z", expiresAt: "2026-12-25T00:00:00.000Z", referralRequestId: null,
};
type Reply = { status: number; body: unknown };
type Call = { url: string; method: string; body: Record<string, unknown> | null };

function stubFetch(handler: (url: string, method: string, body: Record<string, unknown> | null) => Reply | Promise<Reply>) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
    calls.push({ url, method, body });
    const reply = await handler(url, method, body);
    return { ok: reply.status < 400, status: reply.status, url: `http://localhost${url}`, headers: new Headers({ "content-type": "application/json" }), json: async () => reply.body } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

function renderToggle(props: { online?: boolean; enabled?: boolean; navigate?: (path: string) => void } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <FindMeToggle getToken={async () => "token"} online={props.online ?? true} enabled={props.enabled ?? true} navigate={props.navigate} />
    </QueryClientProvider>,
  );
}

type VisibilityMock = { consent: boolean; policyVersion: string | null; profile: ReferrerSearchProfile | null; chosenCompanySlugs: string[]; excludedCompanySlugs: string[]; effectiveAt: string | null };
const EMPTY: VisibilityMock = { consent: false, policyVersion: null, profile: null, chosenCompanySlugs: [], excludedCompanySlugs: [], effectiveAt: null };
const profileFor = (body: Record<string, unknown>) => (body.profile ?? null) as ReferrerSearchProfile | null;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("RSEARCH seeker opt-in", () => {
  it("stays silent while the shared switch is off", () => {
    const { fetchMock } = stubFetch(() => ({ status: 200, body: {} }));
    renderToggle({ enabled: false });
    expect(screen.queryByTestId("find-me-opt-in")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("previews the approved snapshot, adds exclusions and saves consent through the shared contract", async () => {
    let saved: VisibilityMock = EMPTY;
    const { calls } = stubFetch((url, method, body) => {
      if (url === "/api/referrer-search/visibility" && method === "GET") return { status: 200, body: { visibility: saved, policyVersion: "referrer-search-v2" } };
      if (url === "/api/referrer-search/visibility" && method === "PUT") {
        const next = body as { consent: boolean; profile?: ReferrerSearchProfile | null; chosenCompanySlugs?: string[]; excludedCompanySlugs?: string[] };
        saved = { consent: next.consent, policyVersion: next.consent ? "referrer-search-v2" : null, profile: next.consent ? next.profile ?? null : null, chosenCompanySlugs: next.chosenCompanySlugs ?? [], excludedCompanySlugs: next.excludedCompanySlugs ?? [], effectiveAt: "2026-12-18T01:00:00.000Z" };
        return { status: 200, body: { consent: next.consent, effectiveAt: saved.effectiveAt } };
      }
      if (url.startsWith("/api/companies/search?q=acme")) return { status: 200, body: { companies: [{ slug: "acme", name: "Acme", initials: "AC", industry: "", location: "", functions: [], blurb: "", domains: ["acme.com"] }] } };
      if (url === "/api/referrer-search/interests/mine") return { status: 200, body: { interests: [] } };
      throw new Error(`unscripted ${method} ${url}`);
    });
    renderToggle();
    const toggle = await screen.findByRole("switch", { name: "Let verified employees find me" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.change(await screen.findByLabelText("Role you want"), { target: { value: "Product Designer" } });
    fireEvent.change(screen.getByLabelText("Skills"), { target: { value: "Figma, Research" } });
    fireEvent.change(screen.getByLabelText("Roles you are open to"), { target: { value: "Product Designer, Design Lead" } });
    fireEvent.change(screen.getByLabelText("Search companies"), { target: { value: "acme" } });
    fireEvent.click(await screen.findByRole("button", { name: "Exclude" }));
    expect(screen.getByRole("button", { name: "Remove Acme" })).toBeTruthy();
    // PULL-standing-ask: the position is the chosen list, so the switch needs a company before it can
    // be turned on. Choosing Acme also clears it from the exclusions, because an exclusion always wins.
    fireEvent.change(screen.getByLabelText("Search companies"), { target: { value: "acme" } });
    fireEvent.click(await screen.findByRole("button", { name: "Choose Acme" }));
    // Acme now sits in the chosen list (its own Remove button), and the exclusions list no longer holds it.
    expect(screen.getByTestId("find-me-chosen-list").textContent).toContain("Acme");
    expect(screen.getByText(/What verified employees can see/)).toBeTruthy();
    expect(screen.getByText(/Information you write in free text may still identify you/)).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() => expect(calls.filter(call => call.method === "PUT")).toHaveLength(1));
    const put = calls.find(call => call.method === "PUT")!;
    expect(put.body).toMatchObject({ consent: true, policyVersion: "referrer-search-v2", chosenCompanySlugs: ["acme"], excludedCompanySlugs: [], profile: { role: "Product Designer", skills: ["Figma", "Research"], openTo: ["Product Designer", "Design Lead"], jobFunction: null, levelBand: null, yearsExperience: null, location: null, pitch: null, noticePeriodDays: null } });
    expect(String(put.body?.idempotencyKey)).toMatch(UUID);
    await waitFor(() => expect(screen.getByRole("switch", { name: "Let verified employees find me" }).getAttribute("aria-checked")).toBe("true"));
    expect(profileFor(put.body!)?.role).toBe("Product Designer");
    fireEvent.click(screen.getByRole("switch", { name: "Let verified employees find me" }));
    await waitFor(() => expect(calls.filter(call => call.method === "PUT")).toHaveLength(2));
    const off = calls.filter(call => call.method === "PUT")[1]!;
    expect(off.body).toMatchObject({ consent: false, policyVersion: "referrer-search-v2" });
  });

  it("refuses offline changes and surfaces a load failure with retry", async () => {
    const { calls } = stubFetch(url => url === "/api/referrer-search/interests/mine" ? { status: 200, body: { interests: [] } } : { status: 503, body: { error: "unavailable" } });
    renderToggle();
    expect(await screen.findByText("We could not load your find-me settings. Try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(calls.some(call => call.method === "PUT")).toBe(false);
    cleanup();
    vi.unstubAllGlobals();
    stubFetch(url => url === "/api/referrer-search/interests/mine" ? { status: 200, body: { interests: [] } } : { status: 200, body: { visibility: EMPTY, policyVersion: "referrer-search-v2" } });
    renderToggle({ online: false });
    const toggle = await screen.findByRole("switch", { name: "Let verified employees find me" });
    fireEvent.click(toggle);
    expect((await screen.findAllByText("You're offline. Reconnect to change this.")).length).toBeGreaterThan(0);
  });
});

describe("RSEARCH seeker interests", () => {
  function interestsFetch(decisionReply: Reply = { status: 201, body: { requestId: 55 } }) {
    return stubFetch((url, method, body) => {
      if (url === "/api/referrer-search/visibility") return { status: 200, body: { visibility: EMPTY, policyVersion: "referrer-search-v2" } };
      if (url === "/api/referrer-search/interests/mine" && method === "GET") return { status: 200, body: { interests: [INTEREST] } };
      if (url === `/api/referrer-search/interests/${INTEREST.interestRef}/quote`) return { status: 200, body: { quote: QUOTE } };
      if (url === "/api/seeker/agents/resumes") return { status: 200, body: { resumes: [{ id: 7, fileName: "CV.pdf", createdAt: "2026-12-01T00:00:00.000Z" }] } };
      if (url === `/api/referrer-search/interests/${INTEREST.interestRef}/decision` && method === "POST") return decisionReply;
      throw new Error(`unscripted ${method} ${url} ${JSON.stringify(body)}`);
    });
  }

  it("shows the anonymous interest, the exact quote and the resume choice before Accept", async () => {
    const { calls } = interestsFetch();
    const navigate = vi.fn();
    renderToggle({ navigate });
    expect(await screen.findByText("A verified employee at Acme is interested in referring you for Product Designer")).toBeTruthy();
    expect(screen.getByText(/Loved your portfolio/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Accept & review cost" }));
    expect(await screen.findByText(/This request uses 1 referral\. You have 1 available\./)).toBeTruthy();
    expect(await screen.findByLabelText(/CV\.pdf/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Note for the employee (optional)"), { target: { value: "Happy to share more." } });
    fireEvent.click(screen.getByRole("button", { name: "Accept & send request" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/conversation/55"));
    const post = calls.find(call => call.method === "POST")!;
    expect(post.body).toMatchObject({ decision: "accept", request: { attachmentIds: [7], candidateMessage: "Happy to share more.", expectedCost: QUOTE.acceptedCost } });
    expect(String(post.body?.idempotencyKey)).toMatch(UUID);
  });

  it("declines silently from the referrer's view and reports the action", async () => {
    const { calls } = interestsFetch({ status: 200, body: { declined: true } });
    renderToggle();
    const decline = await screen.findByRole("button", { name: "Decline" });
    fireEvent.click(decline);
    expect(await screen.findByText("Interest declined.")).toBeTruthy();
    const post = calls.find(call => call.method === "POST")!;
    expect(post.body).toMatchObject({ decision: "decline" });
    expect(String(post.body?.idempotencyKey)).toMatch(UUID);
  });

  it("keeps Accept blocked when the quote has a shortfall", async () => {
    const { calls } = stubFetch((url, method) => {
      if (url === "/api/referrer-search/visibility") return { status: 200, body: { visibility: EMPTY, policyVersion: "referrer-search-v2" } };
      if (url === "/api/referrer-search/interests/mine") return { status: 200, body: { interests: [INTEREST] } };
      if (url.endsWith("/quote")) return { status: 200, body: { quote: { ...QUOTE, cost: 1, totalAvailable: 0, shortfall: 1 } } };
      if (url === "/api/seeker/agents/resumes") return { status: 200, body: { resumes: [{ id: 7, fileName: "CV.pdf" }] } };
      throw new Error(`unscripted ${method} ${url}`);
    });
    renderToggle();
    fireEvent.click(await screen.findByRole("button", { name: "Accept & review cost" }));
    expect(await screen.findByText(/You don’t have one available right now/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "See plans" })).toBeTruthy();
    const accept = screen.getByRole("button", { name: "Accept & send request" });
    expect(accept.getAttribute("aria-disabled")).toBe("true");
    expect(calls.some(call => call.method === "POST")).toBe(false);
  });
});
