// @vitest-environment jsdom
// ALERTS-jobs-return (D-1164): a signed-in return to /jobs?saveAlert=1 must still save the search the person
// chose after sign-in when the results arrive late (no page seed). The marker is captured in page memory
// before the URL is rewritten to its canonical search, consumed once, and only for the original valid search
// and account, after signed-in, online, results and the saved-list check.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resultJob, resultPage, jsonResponse } from "./jobsResults.fixtures";
import JobsResultsPage, { jobsPageRequestKey } from "./JobsResultsPage";

const { go, openSignIn, auth, alertsFlag } = vi.hoisted(() => ({
  go: vi.fn(),
  openSignIn: vi.fn(),
  auth: { isLoaded: true, isSignedIn: true, userId: "u1" as string | null },
  alertsFlag: { on: true },
}));

vi.mock("@shared/seekerJobAlerts", async importOriginal => ({
  ...(await importOriginal<typeof import("@shared/seekerJobAlerts")>()),
  get ALERTS_DIGEST_ENABLED() { return alertsFlag.on; },
}));
vi.mock("wouter", async importOriginal => ({
  ...(await importOriginal<typeof import("wouter")>()),
  useLocation: () => ["/jobs", go],
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: auth.isLoaded, isSignedIn: auth.isSignedIn, userId: auth.userId, getToken: async () => "tok", openSignIn }),
  useUser: () => ({ user: null }),
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed-out" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/goal/GoalLanguagePicker", () => ({ GoalLanguagePicker: () => null }));
vi.mock("@/components/goal/GoalLanguageConsent", () => ({ GoalLanguageConsent: () => null }));

const page = () => resultPage({ jobs: [resultJob(1, { title: "Engineer" })], total: 1 });
const alertRow = (over: Record<string, unknown> = {}) => ({
  id: 9, query: "engineer", location: "India", workMode: null, companySlug: null,
  paused: false, lastMatchedJobId: 0, lastSentAt: null, createdAt: "2026-12-10T00:00:00.000Z", ...over,
});
const alertKey = () => jobsPageRequestKey({ q: "engineer", location: "India", industry: undefined }, 1);

function seedDocument(key: string, response: unknown = page()) {
  const element = document.createElement("script");
  element.type = "application/json";
  element.setAttribute("data-skipwait-jobs-seed", "1");
  element.textContent = JSON.stringify({ key, response });
  document.body.appendChild(element);
  return element;
}

type Pending = { promise: Promise<Response>; resolve: (response: Response) => void };
type Server = ReturnType<typeof createServer>;

function createServer(options: { resultsDelay?: boolean; alertsDelay?: boolean; postDelay?: boolean; alerts?: unknown[] } = {}) {
  const state = {
    alerts: options.alerts ?? [],
    alertGets: 0,
    alertAddresses: [] as string[],
    posts: [] as { body: Record<string, unknown>; address: string }[],
    resultsRequests: [] as string[],
    pendingResults: [] as Pending[],
    postStatus: 201,
    postError: "",
  };
  const alertsGate = options.alertsDelay ? Promise.withResolvers<void>() : null;
  const postGate = options.postDelay ? Promise.withResolvers<void>() : null;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("/api/jobs/results")) {
      state.resultsRequests.push(url);
      if (options.resultsDelay) {
        const pending = Promise.withResolvers<Response>();
        state.pendingResults.push(pending);
        return pending.promise;
      }
      return jsonResponse(page());
    }
    if (url === "/api/seeker-job-alerts") {
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        state.posts.push({ body, address: window.location.search });
        if (postGate) await postGate.promise;
        if (state.postStatus >= 400) return jsonResponse({ error: state.postError || "We could not save this alert" }, state.postStatus);
        return jsonResponse({ alert: alertRow({ query: String(body.query), location: (body.location as string | null) ?? null, workMode: (body.workMode as string | null) ?? null }) }, 201);
      }
      state.alertGets += 1;
      state.alertAddresses.push(window.location.search);
      if (alertsGate) await alertsGate.promise;
      return jsonResponse({ alerts: state.alerts });
    }
    return jsonResponse({ place: null });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { state, alertsGate, postGate, fetchMock };
}

const pageTree = (client: QueryClient) => <QueryClientProvider client={client}><JobsResultsPage /></QueryClientProvider>;

function mount(client: QueryClient) {
  return render(pageTree(client));
}

function resolveNextResults(server: Server, response = page()) {
  const pending = server.state.pendingResults.shift();
  if (!pending) throw new Error("no pending results request");
  pending.resolve(jsonResponse(response));
}

const params = (search: string) => {
  const value = new URLSearchParams(search);
  return { q: value.get("q"), location: value.get("location"), saveAlert: value.get("saveAlert") };
};

let client: QueryClient;
let online: ReturnType<typeof vi.spyOn>;
let servers: Server[] = [];

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  auth.isLoaded = true;
  auth.isSignedIn = true;
  auth.userId = "u1";
  alertsFlag.on = true;
  go.mockClear();
  openSignIn.mockClear();
  servers = [];
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: query.includes("max-width") ? false : true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  onlineManager.setOnline(true);
  window.history.replaceState(null, "", "/jobs");
  localStorage.clear();
  localStorage.setItem("skipwait:preferred-location-source", "cleared");
});

afterEach(() => {
  cleanup();
  client.clear();
  document.querySelectorAll('script[data-skipwait-jobs-seed="1"]').forEach(element => element.remove());
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

function open(url: string, options: Parameters<typeof createServer>[0] = {}) {
  window.history.replaceState(null, "", url);
  const server = createServer(options);
  servers.push(server);
  return server;
}

describe("ALERTS-jobs-return: a marked sign-in return saves the chosen search once", () => {
  it.each([1, 2, 3])("delayed results without a seed save the marked search exactly once (trial %i)", async () => {
    const server = open("/jobs?q=engineer&location=India&saveAlert=1", { resultsDelay: true, alertsDelay: true });
    mount(client);
    expect(screen.getByRole("status", { name: "Loading job results" })).toBeTruthy();
    expect(server.state.resultsRequests[0]).toBe("/api/jobs/results?q=engineer&location=India&offset=0");
    resolveNextResults(server);
    const offer = await screen.findByTestId("save-search-alert");
    expect(offer.textContent).toContain("Alert me to new matching jobs");
    expect(server.state.posts).toHaveLength(0);
    await act(async () => { server.alertsGate!.resolve(); });
    expect(await screen.findByText(/Alert saved\./)).toBeTruthy();
    expect(server.state.posts).toHaveLength(1);
    expect(server.state.posts[0]).toMatchObject({
      body: { query: "engineer", location: "India", workMode: null, companySlug: null, idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/) },
      address: expect.any(String),
    });
    expect(params(server.state.posts[0]!.address)).toEqual({ q: "engineer", location: "India", saveAlert: null });
  });

  it.each([1, 2, 3])("a matching page seed saves the marked search exactly once (trial %i)", async () => {
    const server = open("/jobs?q=engineer&location=India&saveAlert=1", { alertsDelay: true });
    seedDocument(alertKey());
    mount(client);
    await screen.findByTestId("save-search-alert");
    expect(server.state.posts).toHaveLength(0);
    await act(async () => { server.alertsGate!.resolve(); });
    expect(await screen.findByText(/Alert saved\./)).toBeTruthy();
    expect(server.state.posts).toHaveLength(1);
    expect(server.state.posts[0]).toMatchObject({
      body: { query: "engineer", location: "India", workMode: null, companySlug: null },
    });
    expect(params(server.state.posts[0]!.address)).toEqual({ q: "engineer", location: "India", saveAlert: null });
  });

  it("saves the marked search once even when the delayed results are a zero-match page", async () => {
    const server = open("/jobs?q=engineer&location=India&saveAlert=1", { resultsDelay: true, alertsDelay: true });
    mount(client);
    expect(screen.getByRole("status", { name: "Loading job results" })).toBeTruthy();
    resolveNextResults(server, resultPage({ jobs: [], total: 0 }));
    expect(await screen.findByText("No jobs match this search.")).toBeTruthy();
    await screen.findByTestId("save-search-alert");
    expect(server.state.posts).toHaveLength(0);
    await act(async () => { server.alertsGate!.resolve(); });
    expect(await screen.findByText(/Alert saved\./)).toBeTruthy();
    expect(server.state.posts).toHaveLength(1);
    expect(server.state.posts[0]).toMatchObject({
      body: { query: "engineer", location: "India", workMode: null, companySlug: null },
      address: expect.any(String),
    });
    expect(params(server.state.posts[0]!.address)).toEqual({ q: "engineer", location: "India", saveAlert: null });
  });

  it("an unmarked delayed visit never saves by itself", async () => {
    const server = open("/jobs?q=engineer&location=India", { resultsDelay: true });
    mount(client);
    await waitFor(() => expect(server.state.resultsRequests).toEqual(["/api/jobs/results?q=engineer&location=India&offset=0"]));
    resolveNextResults(server);
    await screen.findByTestId("save-search-alert");
    await waitFor(() => expect(server.state.alertGets).toBe(1));
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(server.state.posts).toHaveLength(0);
  });

  it("records the address at the first button render and at POST, removes the marker before POST and shows Alert saved. only after success", async () => {
    const server = open("/jobs?q=engineer&location=India&saveAlert=1", { resultsDelay: true, alertsDelay: true, postDelay: true });
    mount(client);
    expect(screen.getByRole("status", { name: "Loading job results" })).toBeTruthy();
    resolveNextResults(server);
    await screen.findByTestId("save-search-alert");
    const firstButtonAddress = window.location.search;
    expect(params(firstButtonAddress)).toEqual({ q: "engineer", location: "India", saveAlert: null });
    await act(async () => { server.alertsGate!.resolve(); });
    await waitFor(() => expect(server.state.posts).toHaveLength(1));
    expect(server.state.posts[0]!.address).toBe(firstButtonAddress);
    expect(params(server.state.posts[0]!.address)).toEqual({ q: "engineer", location: "India", saveAlert: null });
    expect(screen.queryByText(/Alert saved\./)).toBeNull();
    await act(async () => { server.postGate!.resolve(); });
    expect(await screen.findByText(/Alert saved\./)).toBeTruthy();
    expect(server.state.posts).toHaveLength(1);
    expect(server.state.posts[0]!.body.idempotencyKey).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
  });

  it("waits for the saved-list check and does not write when the search is already saved", async () => {
    const server = open("/jobs?q=engineer&location=India&saveAlert=1", { resultsDelay: true, alertsDelay: true, alerts: [alertRow()] });
    mount(client);
    resolveNextResults(server);
    await screen.findByTestId("save-search-alert");
    await waitFor(() => expect(server.state.alertGets).toBe(1));
    expect(server.state.posts).toHaveLength(0);
    await act(async () => { server.alertsGate!.resolve(); });
    expect(await screen.findByText("You already get alerts for this search.")).toBeTruthy();
    expect(server.state.posts).toHaveLength(0);
    expect(params(window.location.search)).toEqual({ q: "engineer", location: "India", saveAlert: null });
  });

  it("waits for online and saves once when the connection returns", async () => {
    const server = open("/jobs?q=engineer&location=India&saveAlert=1", { resultsDelay: true, alertsDelay: true });
    mount(client);
    resolveNextResults(server);
    await screen.findByTestId("save-search-alert");
    online.mockReturnValue(false);
    onlineManager.setOnline(false);
    await act(async () => { window.dispatchEvent(new Event("offline")); });
    await act(async () => { server.alertsGate!.resolve(); });
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(server.state.posts).toHaveLength(0);
    online.mockReturnValue(true);
    onlineManager.setOnline(true);
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(await screen.findByText(/Alert saved\./)).toBeTruthy();
    expect(server.state.posts).toHaveLength(1);
  });

  it("waits for signed-in and saves once when auth resolves signed in", async () => {
    auth.isLoaded = false;
    auth.isSignedIn = false;
    auth.userId = null;
    const server = open("/jobs?q=engineer&location=India&saveAlert=1", { resultsDelay: true, alertsDelay: true });
    const view = mount(client);
    resolveNextResults(server);
    await screen.findByTestId("save-search-alert");
    expect(server.state.posts).toHaveLength(0);
    auth.isLoaded = true;
    auth.isSignedIn = true;
    auth.userId = "u1";
    view.rerender(pageTree(client));
    await waitFor(() => expect(server.state.alertGets).toBe(1));
    await act(async () => { server.alertsGate!.resolve(); });
    expect(await screen.findByText(/Alert saved\./)).toBeTruthy();
    expect(server.state.posts).toHaveLength(1);
  });

  it("cancels the captured intent when the search changes before results arrive", async () => {
    const server = open("/jobs?q=engineer&location=India&saveAlert=1", { resultsDelay: true, alertsDelay: true });
    mount(client);
    await waitFor(() => expect(server.state.resultsRequests).toHaveLength(1));
    window.history.replaceState(null, "", "/jobs?q=designer&location=India");
    await act(async () => { window.dispatchEvent(new PopStateEvent("popstate")); });
    await waitFor(() => expect(server.state.resultsRequests).toHaveLength(2));
    expect(server.state.resultsRequests[1]).toBe("/api/jobs/results?q=designer&location=India&offset=0");
    resolveNextResults(server);
    resolveNextResults(server);
    await screen.findByTestId("save-search-alert");
    await waitFor(() => expect(server.state.alertGets).toBe(1));
    await act(async () => { server.alertsGate!.resolve(); });
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(server.state.posts).toHaveLength(0);
  });

  it("cancels the captured intent when the account changes before results arrive", async () => {
    const server = open("/jobs?q=engineer&location=India&saveAlert=1", { resultsDelay: true, alertsDelay: true });
    mount(client);
    await waitFor(() => expect(server.state.resultsRequests).toHaveLength(1));
    auth.userId = "u2";
    resolveNextResults(server);
    await screen.findByTestId("save-search-alert");
    await waitFor(() => expect(server.state.alertGets).toBe(1));
    await act(async () => { server.alertsGate!.resolve(); });
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(server.state.posts).toHaveLength(0);
  });

  it("pins zero automatic writes for missing or invalid intent, too-short search, signed-out and disabled states", async () => {
    for (const url of [
      "/jobs?q=engineer&location=India",
      "/jobs?q=engineer&location=India&saveAlert=0",
      "/jobs?q=engineer&location=India&saveAlert=yes",
      "/jobs?q=x&location=India&saveAlert=1",
    ]) {
      window.history.replaceState(null, "", url);
      const server = createServer();
      servers.push(server);
      const local = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
      const view = mount(local);
      await waitFor(() => expect(server.state.resultsRequests.length).toBeGreaterThanOrEqual(1));
      await new Promise(resolve => setTimeout(resolve, 40));
      expect(server.state.posts, url).toHaveLength(0);
      view.unmount();
      cleanup();
      local.clear();
    }
    auth.isSignedIn = false;
    window.history.replaceState(null, "", "/jobs?q=engineer&location=India&saveAlert=1");
    const signedOut = createServer();
    servers.push(signedOut);
    mount(client);
    await screen.findByTestId("save-search-alert");
    await waitFor(() => expect(signedOut.state.resultsRequests.length).toBeGreaterThanOrEqual(1));
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(signedOut.state.posts).toHaveLength(0);
    cleanup();
    client.clear();
    alertsFlag.on = false;
    const disabled = open("/jobs?q=engineer&location=India&saveAlert=1");
    mount(client);
    await waitFor(() => expect(disabled.state.resultsRequests.length).toBeGreaterThanOrEqual(1));
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(disabled.state.posts).toHaveLength(0);
    expect(disabled.state.alertGets).toBe(0);
  });

  it("does not auto-save again on remount or a reload after the marker is consumed", async () => {
    const first = open("/jobs?q=engineer&location=India&saveAlert=1", { resultsDelay: true, alertsDelay: true });
    const view = mount(client);
    resolveNextResults(first);
    await screen.findByTestId("save-search-alert");
    await act(async () => { first.alertsGate!.resolve(); });
    expect(await screen.findByText(/Alert saved\./)).toBeTruthy();
    expect(first.state.posts).toHaveLength(1);
    view.unmount();
    cleanup();
    client.clear();
    const second = createServer();
    servers.push(second);
    mount(client);
    await screen.findByTestId("save-search-alert");
    await waitFor(() => expect(second.state.alertGets).toBe(1));
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(second.state.posts).toHaveLength(0);
    expect(first.state.posts).toHaveLength(1);
  });

  it("does not repeat the save on Back or Forward to the cleaned address", async () => {
    const server = open("/jobs?q=engineer&location=India&saveAlert=1", { resultsDelay: true, alertsDelay: true });
    mount(client);
    resolveNextResults(server);
    await screen.findByTestId("save-search-alert");
    await act(async () => { server.alertsGate!.resolve(); });
    expect(await screen.findByText(/Alert saved\./)).toBeTruthy();
    expect(server.state.posts).toHaveLength(1);
    window.history.replaceState(null, "", "/jobs?q=designer&location=India");
    await act(async () => { window.dispatchEvent(new PopStateEvent("popstate")); });
    await waitFor(() => expect(server.state.resultsRequests.length).toBe(2));
    window.history.replaceState(null, "", "/jobs?q=engineer&location=India");
    await act(async () => { window.dispatchEvent(new PopStateEvent("popstate")); });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("q")).toBe("engineer"));
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(server.state.posts).toHaveLength(1);
    expect(screen.getByTestId("save-search-alert").textContent).toContain("You already get alerts for this search.");
  });

  it("retries a failed automatic save only manually, with the same idempotency key", async () => {
    const server = open("/jobs?q=engineer&location=India&saveAlert=1", { resultsDelay: true, alertsDelay: true });
    server.state.postStatus = 500;
    mount(client);
    resolveNextResults(server);
    await screen.findByTestId("save-search-alert");
    await act(async () => { server.alertsGate!.resolve(); });
    expect(await screen.findByText("We could not save this alert")).toBeTruthy();
    expect(server.state.posts).toHaveLength(1);
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(server.state.posts).toHaveLength(1);
    server.state.postStatus = 201;
    fireEvent.click(screen.getByRole("button", { name: "Alert me to new matching jobs" }));
    expect(await screen.findByText(/Alert saved\./)).toBeTruthy();
    expect(server.state.posts).toHaveLength(2);
    expect(server.state.posts[1]!.body.idempotencyKey).toBe(server.state.posts[0]!.body.idempotencyKey);
    expect(params(server.state.posts[1]!.address)).toEqual({ q: "engineer", location: "India", saveAlert: null });
  });
});
