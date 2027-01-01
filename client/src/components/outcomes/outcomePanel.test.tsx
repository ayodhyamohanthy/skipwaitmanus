// @vitest-environment jsdom
// OUTCOME-ui (D-426): independent private reports in the conversation. Off
// renders and fetches nothing; on, the server decides eligibility, the seeker
// alone controls public counts, every retry keeps the same operation, and
// conflict, offline, step-up, rate limit and response loss have next actions.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReferralOutcomeReport, ReferralOutcomeState } from "@shared/referralOutcomes";
import { onWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import { OutcomePanel, type OutcomeViewer } from "./OutcomePanel";

const flag = vi.hoisted(() => ({ enabled: true }));
const auth = vi.hoisted(() => ({
  signedIn: true, userId: "user-1" as string | null, token: "token-1" as string | null,
  getToken: vi.fn(async () => "token-1"), openSignIn: vi.fn(),
}));
const clarity = vi.hoisted(() => ({ track: vi.fn() }));

vi.mock("@shared/referralOutcomes", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/referralOutcomes")>();
  return { ...actual, get REFERRAL_OUTCOMES_ENABLED() { return flag.enabled; } };
});
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: auth.signedIn, userId: auth.userId, getToken: auth.getToken, openSignIn: auth.openSignIn }),
}));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: clarity.track }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const REQUEST_ID = 601;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const AT = "2026-12-16T10:00:00.000Z";

const own = (over: Partial<ReferralOutcomeReport> = {}): ReferralOutcomeReport => ({
  value: "interview", revision: 1, updatedAt: AT, shareWithPartner: false, includeInCompanyCounts: false, ...over,
});
const state = (over: Partial<ReferralOutcomeState> = {}): ReferralOutcomeState => ({
  own: null, partner: null, revision: 0, canReport: true, ...over,
});
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

type Call = { url: string; method: string; body: Record<string, unknown> | null; headers: Record<string, string>; credentials?: RequestCredentials };
function stubFetch(handler: (method: string, body: Record<string, unknown> | null, call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const mock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((init.headers ?? {}) as Record<string, string>)) headers[key.toLowerCase()] = value;
    const body = typeof init.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
    const call: Call = { url: String(input), method, body, headers, credentials: init.credentials };
    calls.push(call);
    return handler(method, body, call);
  });
  vi.stubGlobal("fetch", mock);
  return { mock, calls, puts: () => calls.filter(call => call.method === "PUT"), gets: () => calls.filter(call => call.method === "GET") };
}

function renderPanel(viewer: OutcomeViewer = "seeker", client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })) {
  const page = <QueryClientProvider client={client}><OutcomePanel requestId={REQUEST_ID} viewer={viewer} companyName="Example Works" /></QueryClientProvider>;
  const view = render(page);
  return { ...view, client, page };
}

function setOnline(online: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
  window.dispatchEvent(new Event(online ? "online" : "offline"));
}

beforeEach(() => {
  flag.enabled = true;
  auth.signedIn = true; auth.userId = "user-1"; auth.token = "token-1";
  auth.getToken.mockReset(); auth.getToken.mockResolvedValue("token-1");
  auth.openSignIn.mockReset();
  clarity.track.mockReset();
  setOnline(true);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); flag.enabled = true; setOnline(true); });

describe("OutcomePanel switch and states", () => {
  it("renders nothing and fetches nothing while REFERRAL_OUTCOMES_ENABLED is false", () => {
    flag.enabled = false;
    const { mock } = stubFetch(() => { throw new Error("must not fetch"); });
    const { container } = renderPanel();
    expect(container.firstChild).toBeNull();
    expect(mock).not.toHaveBeenCalled();
    expect(auth.getToken).not.toHaveBeenCalled();
  });

  it("renders nothing for a 404 not_available or a non-eligible state without data", async () => {
    let body: object = { error: "not_available" };
    stubFetch(() => json(body, body && "error" in body ? 404 : 200));
    renderPanel();
    await waitFor(() => expect(screen.queryByTestId("outcome-panel")).toBeNull());

    cleanup();
    body = state({ canReport: false });
    renderPanel();
    await waitFor(() => expect(screen.queryByTestId("outcome-panel")).toBeNull());
  });

  it("shows a loading line, then the eligible empty section with one secondary action and no primary commit", async () => {
    let release: (() => void) | undefined;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    stubFetch(async () => { await waiting; return json(state()); });
    const { container } = renderPanel();
    expect(screen.getByText("Loading outcome updates…")).toBeTruthy();
    release?.();
    expect(await screen.findByRole("button", { name: "Record an outcome" })).toBeTruthy();
    expect(screen.getByText("You haven't recorded an outcome yet.")).toBeTruthy();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(0);
  });

  it("shows the 503 load failure with Try again and recovers", async () => {
    let reads = 0;
    stubFetch(() => { reads += 1; return reads === 1 ? json({ error: "temporarily_unavailable" }, 503) : json(state()); });
    renderPanel();
    expect(await screen.findByText("We couldn't load outcome updates right now.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Record an outcome" })).toBeTruthy();
    expect(reads).toBe(2);
  });

  it("shows the 429 retry time on load", async () => {
    stubFetch(() => json({ error: "rate_limited" }, 429, { "retry-after": "60" }));
    renderPanel();
    expect(await screen.findByText("Too many attempts. Try again in 60 seconds.")).toBeTruthy();
  });

  it("shows the D-057 step-up on a 403 work_email_code_required and never a standalone sign-in", async () => {
    const notified = vi.fn();
    const off = onWorkEmailCodeRequired(notified);
    stubFetch(() => json({ error: "work_email_code_required" }, 403));
    renderPanel("referrer");
    expect(await screen.findByText("Confirm your work email with a code to record an outcome. Your update stays private until you share it.")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Confirm your work email" });
    expect(link.getAttribute("href")).toBe("/queue");
    expect(notified).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Record an outcome" })).toBeNull();
    off();
  });
});

describe("OutcomePanel save, correct, remove", () => {
  it("records a seeker update with unchecked consents, one stable operation and a refetched state", async () => {
    let current = state();
    const server = stubFetch((method, body) => {
      if (method === "GET") return json(current);
      if (method === "PUT") {
        expect(body?.operationId).toMatch(UUID);
        current = state({ own: own({ value: "interview", shareWithPartner: true, includeInCompanyCounts: true }), revision: 1 });
        return json({ report: current.own, revision: 1, replayed: false });
      }
      throw new Error("unexpected");
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Record an outcome" }));
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(0);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Record an outcome", { selector: "h2" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Referred" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "No news" })).toBeTruthy();
    const share = screen.getByRole("checkbox", { name: /Share this with your referral partner/ }) as HTMLInputElement;
    const include = screen.getByRole("checkbox", { name: /Include in Example Works's public counts/ }) as HTMLInputElement;
    expect(share.checked).toBe(false);
    expect(include.checked).toBe(false);
    expect(screen.getByRole("button", { name: "Save update" }).getAttribute("aria-disabled")).toBe("true");

    fireEvent.click(screen.getByRole("radio", { name: "Interview" }));
    fireEvent.click(share);
    fireEvent.click(include);
    expect(screen.getByText(/Public counts are self-reported SkipWait totals/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    expect(await screen.findByText("Reported by you")).toBeTruthy();
    expect(screen.getByText("Shared with your referral partner · Included in public company counts")).toBeTruthy();
    const put = server.puts()[0];
    expect(put?.url).toBe(`/api/company-referrals/${REQUEST_ID}/outcomes`);
    expect(put?.headers.authorization).toBe("Bearer token-1");
    expect(put?.body).toEqual({ operationId: expect.stringMatching(UUID), expectedRevision: 0, value: "interview", shareWithPartner: true, includeInCompanyCounts: true });
    expect(server.gets().length).toBeGreaterThanOrEqual(2);
    expect(clarity.track.mock.calls.map(([name]) => name)).toEqual(expect.arrayContaining(["referral_outcome.opened", "referral_outcome.saved"]));
  });

  it("never offers or sends public company-count consent for a referrer", async () => {
    let current = state();
    const server = stubFetch((method) => {
      if (method === "GET") return json(current);
      current = state({ own: own({ value: "hired" }), revision: 1 });
      return json({ report: current.own, revision: 1, replayed: false });
    });
    renderPanel("referrer");
    fireEvent.click(await screen.findByRole("button", { name: "Record an outcome" }));
    expect(screen.getByText("Only the seeker can add an update to public company counts.")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /public counts/ })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Hired" }));
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    await screen.findByText("Reported by you");
    expect(server.puts()[0]?.body).toMatchObject({ value: "hired", shareWithPartner: false, includeInCompanyCounts: false });
    expect(screen.getByText("Kept private from your referral partner")).toBeTruthy();
  });

  it("keeps no_news private by clearing and disabling company-count inclusion", async () => {
    const server = stubFetch((method) => {
      if (method === "GET") return json(state());
      return json({ report: own({ value: "no_news", revision: 1 }), revision: 1, replayed: false });
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Record an outcome" }));
    const include = screen.getByRole("checkbox", { name: /Include in Example Works's public counts/ }) as HTMLInputElement;
    fireEvent.click(include);
    expect(include.checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "No news" }));
    expect(include.checked).toBe(false);
    expect(include.disabled).toBe(true);
    expect(screen.getByText("No news is private and never counts toward public company totals.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    await waitFor(() => expect(server.puts()).toHaveLength(1));
    expect(server.puts()[0]?.body).toMatchObject({ value: "no_news", includeInCompanyCounts: false });
  });

  it("corrects an existing update, restores its choices and drops partner data after refetch", async () => {
    let current = state({
      own: own({ value: "interview", revision: 2, shareWithPartner: true, includeInCompanyCounts: true }),
      partner: { value: "offer", updatedAt: AT }, revision: 2,
    });
    const server = stubFetch((method) => {
      if (method === "GET") return json(current);
      current = state({ own: own({ value: "offer", revision: 3 }), partner: null, revision: 3 });
      return json({ report: current.own, revision: 3, replayed: false });
    });
    renderPanel();
    expect(await screen.findByText("Shared by your referral partner")).toBeTruthy();
    expect(within(screen.getByTestId("outcome-partner")).getByText(/Offer/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Correct update" }));
    expect(screen.getByText("Correct update", { selector: "h2" })).toBeTruthy();
    expect((screen.getByRole("radio", { name: "Interview" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: /Share this/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Offer" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Share this/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /public counts/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    expect(await screen.findByText("Reported by you")).toBeTruthy();
    expect(screen.queryByText("Shared by your referral partner")).toBeNull();
    expect(screen.getByText("Kept private from your referral partner · Not included in public company counts")).toBeTruthy();
    expect(server.puts()[0]?.body).toMatchObject({ expectedRevision: 2, value: "offer", shareWithPartner: false, includeInCompanyCounts: false });
  });

  it("removes an update only after confirmation and clears sharing", async () => {
    let current = state({ own: own({ value: "offer", revision: 1, shareWithPartner: true, includeInCompanyCounts: true }), revision: 1 });
    const server = stubFetch((method) => {
      if (method === "GET") return json(current);
      current = state({ own: null, revision: 2 });
      return json({ report: null, revision: 2, replayed: false });
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Remove update" }));
    const group = screen.getByRole("group", { name: "Remove your outcome update" });
    expect(within(group).getByText("Remove your outcome update?")).toBeTruthy();
    expect(server.puts()).toHaveLength(0);
    fireEvent.click(within(group).getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("You haven't recorded an outcome yet.")).toBeTruthy();
    expect(server.puts()[0]?.body).toMatchObject({ expectedRevision: 1, value: null, shareWithPartner: false, includeInCompanyCounts: false });
    expect(server.puts()[0]?.body?.operationId).toMatch(UUID);
    expect(clarity.track.mock.calls.map(([name]) => name)).toContain("referral_outcome.removed");
  });
});

describe("OutcomePanel retry, conflict and privacy states", () => {
  it("refetches on revision_conflict, keeps the form and saves on the new revision with a new operation", async () => {
    let current = state();
    let puts = 0;
    const server = stubFetch((method) => {
      if (method === "GET") return json(current);
      puts += 1;
      if (puts === 1) { current = state({ revision: 4, partner: { value: "interview", updatedAt: AT } }); return json({ error: "revision_conflict", revision: 4 }, 409); }
      current = state({ own: own({ value: "referred", revision: 5 }), revision: 5 });
      return json({ report: current.own, revision: 5, replayed: false });
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Record an outcome" }));
    fireEvent.click(screen.getByRole("radio", { name: "Referred" }));
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    expect(await screen.findByText("This request changed since you opened it. We refreshed it; review and press Save update again.")).toBeTruthy();
    await waitFor(() => expect(server.gets().length).toBeGreaterThanOrEqual(2));
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    expect(await screen.findByText("Reported by you")).toBeTruthy();
    expect(server.puts()).toHaveLength(2);
    expect(server.puts()[0]?.body?.expectedRevision).toBe(0);
    expect(server.puts()[1]?.body?.expectedRevision).toBe(4);
    expect(server.puts()[1]?.body?.operationId).not.toBe(server.puts()[0]?.body?.operationId);
  });

  it("keeps the same operation after a lost response and treats the replay as one save", async () => {
    let current = state();
    let puts = 0;
    const server = stubFetch((method) => {
      if (method === "GET") return json(current);
      puts += 1;
      if (puts === 1) throw new TypeError("Failed to fetch");
      current = state({ own: own({ value: "offer", revision: 1 }), revision: 1 });
      return json({ report: current.own, revision: 1, replayed: true });
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Record an outcome" }));
    fireEvent.click(screen.getByRole("radio", { name: "Offer" }));
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    expect(await screen.findByText("We couldn't confirm your update. Try again — the same request is reused, so it won't save twice.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    expect(await screen.findByText("Reported by you")).toBeTruthy();
    expect(server.puts()).toHaveLength(2);
    expect(server.puts()[1]?.body).toEqual(server.puts()[0]?.body);
    expect(clarity.track.mock.calls.map(([name]) => name)).not.toContain("referral_outcome.saved");
  });

  it("keeps the form and operation after 429 and explains the wait", async () => {
    let puts = 0;
    let current = state();
    const server = stubFetch((method) => {
      if (method === "GET") return json(current);
      puts += 1;
      if (puts === 1) return json({ error: "rate_limited" }, 429, { "retry-after": "30" });
      current = state({ own: own({ value: "referred", revision: 1 }), revision: 1 });
      return json({ report: current.own, revision: 1, replayed: false });
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Record an outcome" }));
    fireEvent.click(screen.getByRole("radio", { name: "Referred" }));
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    expect(await screen.findByText("Too many attempts. Try again in 30 seconds.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    expect(await screen.findByText("Reported by you")).toBeTruthy();
    expect(server.puts()[1]?.body).toEqual(server.puts()[0]?.body);
  });

  it("switches to the step-up action when the write needs fresh work-email proof", async () => {
    const notified = vi.fn();
    const off = onWorkEmailCodeRequired(notified);
    stubFetch((method) => method === "GET" ? json(state()) : json({ error: "work_email_code_required" }, 403));
    renderPanel("referrer");
    fireEvent.click(await screen.findByRole("button", { name: "Record an outcome" }));
    fireEvent.click(screen.getByRole("radio", { name: "Referred" }));
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    expect(await screen.findByText("Confirm your work email with a code to record an outcome. Your update stays private until you share it.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(notified).toHaveBeenCalledTimes(1);
    off();
  });

  it("retains the form offline without sending and saves once back online", async () => {
    let current = state();
    const server = stubFetch((method) => {
      if (method === "GET") return json(current);
      current = state({ own: own({ value: "interview", revision: 1 }), revision: 1 });
      return json({ report: current.own, revision: 1, replayed: false });
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Record an outcome" }));
    fireEvent.click(screen.getByRole("radio", { name: "Interview" }));
    setOnline(false);
    expect(await screen.findByText("You're offline. Your update is kept here and won't send until you reconnect.")).toBeTruthy();
    const save = screen.getByRole("button", { name: "Save update" });
    expect(save.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(save);
    expect(server.puts()).toHaveLength(0);
    expect((screen.getByRole("radio", { name: "Interview" }) as HTMLInputElement).checked).toBe(true);
    setOnline(true);
    await waitFor(() => expect(screen.getByRole("button", { name: "Save update" }).getAttribute("aria-disabled")).not.toBe("true"));
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    expect(await screen.findByText("Reported by you")).toBeTruthy();
    expect(server.puts()).toHaveLength(1);
  });

  it("clears the form, operation and private cache on account switch and sign-out", async () => {
    let reads = 0;
    let current: ReferralOutcomeState = state({ own: own({ value: "interview", revision: 1 }), revision: 1 });
    stubFetch((method) => {
      if (method === "GET") { reads += 1; return json(current); }
      return json({ report: current.own, revision: current.revision, replayed: false });
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const { rerender, container } = render(
      <QueryClientProvider client={client}><OutcomePanel requestId={REQUEST_ID} viewer="seeker" companyName="Example Works" /></QueryClientProvider>,
    );
    expect(await screen.findByText("Reported by you")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Correct update" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    // Switch account: sheet closes, the old private report leaves the screen and no old query remains.
    auth.userId = "user-2"; auth.token = "token-2"; auth.getToken.mockResolvedValue("token-2");
    current = state();
    rerender(<QueryClientProvider client={client}><OutcomePanel requestId={REQUEST_ID} viewer="seeker" companyName="Example Works" /></QueryClientProvider>);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText("Reported by you")).toBeNull();
    expect(await screen.findByRole("button", { name: "Record an outcome" })).toBeTruthy();
    expect(reads).toBeGreaterThanOrEqual(2);
    expect(client.getQueryCache().findAll({ queryKey: ["referral-outcome"] }).some(query => query.queryKey[1] === "user-1")).toBe(false);
    // Sign out clears the component and private cache.
    auth.signedIn = false;
    rerender(<QueryClientProvider client={client}><OutcomePanel requestId={REQUEST_ID} viewer="seeker" companyName="Example Works" /></QueryClientProvider>);
    expect(container.firstChild).toBeNull();
    await waitFor(() => expect(client.getQueryCache().findAll({ queryKey: ["referral-outcome"] })).toEqual([]));
    auth.signedIn = true; auth.userId = "user-1"; auth.token = "token-1"; auth.getToken.mockResolvedValue("token-1");
  });
});

describe("OutcomePanel dialog trigger state (D-153, D-437)", () => {
  it("announces the outcome sheet dialog state on the Record an outcome trigger", async () => {
    stubFetch((method) => (method === "GET" ? json(state()) : json({})));
    renderPanel();
    const record = await screen.findByRole("button", { name: "Record an outcome" });
    expect(record.getAttribute("aria-haspopup")).toBe("dialog");
    expect(record.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(record);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(record.getAttribute("aria-expanded")).toBe("true");
  });

  it("announces the outcome sheet dialog state on the Correct update trigger", async () => {
    const current = state({ own: own({ value: "interview", revision: 2 }), revision: 2 });
    stubFetch((method) => (method === "GET" ? json(current) : json({ report: current.own, revision: 2, replayed: false })));
    renderPanel();
    const correct = await screen.findByRole("button", { name: "Correct update" });
    expect(correct.getAttribute("aria-haspopup")).toBe("dialog");
    expect(correct.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(correct);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(correct.getAttribute("aria-expanded")).toBe("true");
  });
});
