// @vitest-environment jsdom
// ALERTS-ui: one-tap "Alert me to new matching jobs" under search results. Off by default (no UI, no fetch); when
// on it says exactly which search it saves, names filters an alert cannot keep, writes only on the server's word,
// replays a retry with the same idempotency key, and never offers a duplicate.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const flags = { on: true };
vi.mock("@shared/seekerJobAlerts", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/seekerJobAlerts")>();
  return { ...actual, get ALERTS_DIGEST_ENABLED() { return flags.on; } };
});
const auth = { isLoaded: true, isSignedIn: true, openSignIn: vi.fn() };
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ ...auth, userId: "u1", getToken: async () => "tok" }) }));

import { SaveSearchAlertButton, saveSearchDraft } from "./SaveSearchAlertButton";
import { UniversalSearchResults } from "./UniversalSearchResults";
import type { UniversalSearchState } from "./universalSearch";

const alertRow = (over: Record<string, unknown> = {}) => ({
  id: 9, query: "Backend Engineer", location: "Bengaluru", workMode: "remote", companySlug: null,
  paused: false, lastMatchedJobId: 0, lastSentAt: null, createdAt: "2026-12-10T00:00:00.000Z", ...over,
});
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;
const server = { list: [] as unknown[], postStatus: 201, postError: "", posts: [] as Record<string, unknown>[], gets: 0 };
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url !== "/api/seeker-job-alerts") throw new Error(`unexpected ${url}`);
  if (init?.method === "POST") {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    server.posts.push(body);
    if (server.postStatus >= 400) return json(server.postStatus, server.postError ? { error: server.postError } : {});
    return json(server.postStatus, { alert: alertRow({ query: body.query, location: body.location, workMode: body.workMode }) });
  }
  server.gets += 1;
  return json(200, { alerts: server.list });
});

function renderButton(props: Parameters<typeof SaveSearchAlertButton>[0]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><SaveSearchAlertButton {...props} /></QueryClientProvider>);
}
const search = { query: "  Backend Engineer ", location: "Bengaluru", workMode: "remote" as const };

beforeEach(() => {
  window.history.replaceState({}, "", "/");
  flags.on = true; auth.isSignedIn = true; auth.isLoaded = true; auth.openSignIn.mockReset();
  Object.assign(server, { list: [], postStatus: 201, postError: "", posts: [], gets: 0 });
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("saveSearchDraft", () => {
  it("maps the visible filters to an exact alert, never truncating", () => {
    expect(saveSearchDraft({ query: "  Backend  Engineer ", location: " ", workMode: "unknown" })).toEqual({
      ok: true, search: { query: "Backend  Engineer", location: null, workMode: null, companySlug: null }, omitted: ["work mode “unknown”"],
    });
    expect(saveSearchDraft({ query: "a", location: null, workMode: null })).toEqual({ ok: false, reason: "empty" });
    expect(saveSearchDraft({ query: "x".repeat(121), location: null, workMode: null })).toEqual({ ok: false, reason: "too_long" });
    expect(saveSearchDraft({ query: "Designer", location: "y".repeat(121), workMode: null })).toEqual({ ok: false, reason: "too_long" });
    expect(saveSearchDraft({ query: "Designer", location: "Pune", workMode: "hybrid", omitted: ["level", "function"] })).toEqual({
      ok: true, search: { query: "Designer", location: "Pune", workMode: "hybrid", companySlug: null }, omitted: ["level", "function"],
    });
  });
});

describe("SaveSearchAlertButton", () => {
  it("renders nothing and fetches nothing while the digest switch is off", () => {
    flags.on = false;
    const { container } = renderButton({ filters: search });
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders nothing for a search too short to alert on", () => {
    const { container } = renderButton({ filters: { query: " ", location: null, workMode: null } });
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says plainly when a search is too long to save, instead of cutting it", () => {
    renderButton({ filters: { query: "x".repeat(150), location: null, workMode: null } });
    expect(screen.getByText(/over 120 characters can’t be saved as an alert/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("asks a signed-out person to sign in and come back to this search, without any request", () => {
    auth.isSignedIn = false;
    renderButton({ filters: search });
    fireEvent.click(screen.getByRole("button", { name: "Alert me to new matching jobs" }));
    expect(auth.openSignIn).toHaveBeenCalledWith({ returnTo: "/?saveAlert=1" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("carries a one-shot save marker in the sign-in return so the alert can be saved after sign-in", () => {
    auth.isSignedIn = false;
    window.history.replaceState({}, "", "/jobs?q=Backend+Engineer&location=Bengaluru");
    renderButton({ filters: search });
    fireEvent.click(screen.getByRole("button", { name: "Alert me to new matching jobs" }));
    expect(auth.openSignIn).toHaveBeenCalledWith({ returnTo: "/jobs?q=Backend+Engineer&location=Bengaluru&saveAlert=1" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("saves the alert once on a signed-in return with the marker and strips the marker before the request", async () => {
    window.history.replaceState({}, "", "/jobs?q=Backend+Engineer&location=Bengaluru&saveAlert=1");
    renderButton({ filters: search });
    expect(await screen.findByText(/Alert saved/)).toBeTruthy();
    expect(server.posts).toHaveLength(1);
    expect(server.posts[0]).toMatchObject({ query: "Backend Engineer", location: "Bengaluru", workMode: "remote", companySlug: null });
    expect(window.location.search).toBe("?q=Backend+Engineer&location=Bengaluru");
    cleanup();
    renderButton({ filters: search });
    await waitFor(() => expect(server.gets).toBeGreaterThanOrEqual(2));
    expect(server.posts).toHaveLength(1);
  });

  it("does not save on a signed-in return without the marker", async () => {
    window.history.replaceState({}, "", "/jobs?q=Backend+Engineer&location=Bengaluru");
    renderButton({ filters: search });
    await waitFor(() => expect(server.gets).toBe(1));
    expect(server.posts).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Alert me to new matching jobs" })).toBeTruthy();
  });

  it("does not save again when the marked search is already saved, and strips the marker", async () => {
    server.list = [alertRow({ query: "backend engineer", location: "BENGALURU" })];
    window.history.replaceState({}, "", "/jobs?q=Backend+Engineer&location=Bengaluru&saveAlert=1");
    renderButton({ filters: search });
    expect(await screen.findByText("You already get alerts for this search.")).toBeTruthy();
    expect(server.posts).toHaveLength(0);
    expect(window.location.search).toBe("?q=Backend+Engineer&location=Bengaluru");
  });

  it("shows the error and does not loop when the resumed save fails", async () => {
    server.postStatus = 500;
    window.history.replaceState({}, "", "/jobs?q=Backend+Engineer&location=Bengaluru&saveAlert=1");
    renderButton({ filters: search });
    expect((await screen.findByRole("alert")).textContent).toContain("We could not save this alert");
    expect(server.posts).toHaveLength(1);
    expect(window.location.search).toBe("?q=Backend+Engineer&location=Bengaluru");
  });

  it("names the exact search and the filters it cannot keep, then saves on the server's word", async () => {
    renderButton({ filters: { ...search, omitted: ["level"] } });
    expect(screen.getByText(/Saves “Backend Engineer” in Bengaluru · Remote/)).toBeTruthy();
    expect(screen.getByText(/One email a day at most, only when a new job matches/)).toBeTruthy();
    expect(screen.getByText("Your level filter is not part of the alert.")).toBeTruthy();
    await waitFor(() => expect(server.gets).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "Alert me to new matching jobs" }));
    expect(await screen.findByText(/Alert saved/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Manage alerts" }).getAttribute("href")).toBe("/alerts");
    expect(server.posts).toHaveLength(1);
    expect(server.posts[0]).toMatchObject({ query: "Backend Engineer", location: "Bengaluru", workMode: "remote", companySlug: null });
    expect(String(server.posts[0]?.idempotencyKey)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("retries a failed save with the same idempotency key so a lost reply cannot save twice", async () => {
    server.postStatus = 500;
    renderButton({ filters: search });
    fireEvent.click(screen.getByRole("button", { name: "Alert me to new matching jobs" }));
    expect((await screen.findByRole("alert")).textContent).toContain("We could not save this alert");
    server.postStatus = 201;
    fireEvent.click(screen.getByRole("button", { name: "Alert me to new matching jobs" }));
    expect(await screen.findByText(/Alert saved/)).toBeTruthy();
    expect(server.posts).toHaveLength(2);
    expect(server.posts[1]?.idempotencyKey).toBe(server.posts[0]?.idempotencyKey);
  });

  it("shows the server's refusal as-is", async () => {
    server.postStatus = 400;
    server.postError = "You can keep up to 3 saved job searches. Remove one in Alerts to add this one.";
    renderButton({ filters: search });
    fireEvent.click(screen.getByRole("button", { name: "Alert me to new matching jobs" }));
    expect((await screen.findByRole("alert")).textContent).toBe(server.postError);
  });

  it("does not offer a second alert for a search the person already saves", async () => {
    server.list = [alertRow({ query: "backend engineer", location: "BENGALURU" })];
    renderButton({ filters: search });
    expect(await screen.findByText("You already get alerts for this search.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Alert me to new matching jobs" })).toBeNull();
    expect(screen.getByRole("link", { name: "Manage alerts" })).toBeTruthy();
  });

  it("holds the save while offline and says why", async () => {
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    renderButton({ filters: search });
    await act(async () => { window.dispatchEvent(new Event("offline")); });
    const button = screen.getByRole("button", { name: "Alert me to new matching jobs" });
    fireEvent.click(button);
    expect(screen.getByText("Connect to save an alert")).toBeTruthy();
    expect(server.posts).toHaveLength(0);
  });
});

describe("UniversalSearchResults mount", () => {
  const state = (over: Partial<UniversalSearchState> = {}): UniversalSearchState => ({
    status: "ready", query: "Backend Engineer", location: "Bengaluru", kind: "job-title", suggestions: [], discovered: [],
    discoveryState: "ok", jobLink: null, jobs: [], catalogState: "ok", noMatch: true, retry: () => undefined, ...over,
  });
  const renderResults = (value: UniversalSearchState) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}><UniversalSearchResults state={value} onOpenJobLink={() => undefined} /></QueryClientProvider>);
  };

  it("offers an alert for a job-title search even when nothing matches yet", () => {
    renderResults(state());
    expect(screen.getByRole("region", { name: "Search results" })).toBeTruthy();
    expect(screen.getByText(/Saves “Backend Engineer” in Bengaluru\./)).toBeTruthy();
  });

  it("adds nothing, not even an empty section, while the switch is off", () => {
    flags.on = false;
    const { container } = renderResults(state());
    expect(container.innerHTML).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never offers a job alert for a company name or a job link", () => {
    renderResults(state({ kind: "company-name", query: "Kestrel" }));
    expect(screen.queryByTestId("save-search-alert")).toBeNull();
    cleanup();
    renderResults(state({ kind: "job-link", query: "https://jobs.example.com/1", jobLink: { url: "https://jobs.example.com/1", roleTitle: "Engineer", companyName: "Example", companySlug: null } as UniversalSearchState["jobLink"] }));
    expect(screen.queryByTestId("save-search-alert")).toBeNull();
  });
});
