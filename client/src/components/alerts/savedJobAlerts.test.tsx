// @vitest-environment jsdom
// ALERTS-ui: saved job searches on /alerts are on (shared/seekerJobAlerts.ts:7, ALERTS_DIGEST_ENABLED = true).
// When false there is no UI or fetch; when on, each row says what it watches
// and its state, pause/resume/delete change a row only on the server's word, and loading, empty, error and offline
// each say what is true and what to do.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const flags = { on: true };
vi.mock("@shared/seekerJobAlerts", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/seekerJobAlerts")>();
  return { ...actual, get ALERTS_DIGEST_ENABLED() { return flags.on; } };
});
vi.mock("@/lib/companyDirectory", () => ({
  useCompanyDirectory: () => ({ data: { companies: [{ slug: "kestrel", name: "Kestrel Labs" }] } }),
}));

import { SavedJobAlerts } from "./SavedJobAlerts";

const row = (over: Record<string, unknown> = {}) => ({
  id: 1, query: "Backend Engineer", location: "Bengaluru", workMode: "remote", companySlug: null,
  paused: false, lastMatchedJobId: 0, lastSentAt: null, createdAt: "2026-12-01T00:00:00.000Z", ...over,
});
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;
const server = { list: [] as unknown[] | null, patchStatus: 200, deleteStatus: 200, calls: [] as { url: string; method: string; body?: unknown }[] };
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  server.calls.push({ url, method, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
  if (method === "GET") return server.list ? json(200, { alerts: server.list }) : json(500, {});
  const id = Number(url.split("/").at(-1));
  if (method === "PATCH") {
    if (server.patchStatus !== 200) return json(server.patchStatus, { error: "This alert is not in your account" });
    const body = JSON.parse(String(init?.body)) as { paused: boolean };
    return json(200, { alert: row({ ...(server.list?.find(item => (item as { id: number }).id === id) as object), paused: body.paused }) });
  }
  return server.deleteStatus === 200 ? json(200, { deleted: true, id }) : json(server.deleteStatus, {});
});

function renderList() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><SavedJobAlerts userId="u1" getToken={async () => "tok"} /></QueryClientProvider>);
}

beforeEach(() => {
  flags.on = true;
  Object.assign(server, { list: [], patchStatus: 200, deleteStatus: 200, calls: [] });
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("SavedJobAlerts", () => {
  it("renders nothing and fetches nothing while the digest switch is off", () => {
    flags.on = false;
    const { container } = renderList();
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lists each search with its filters and state", async () => {
    server.list = [
      row(),
      row({ id: 2, query: "Product Designer", location: null, workMode: null, companySlug: "kestrel", paused: true }),
      row({ id: 3, query: "Data Analyst", location: "Pune", workMode: "onsite", lastSentAt: new Date(Date.now() - 3 * 3600_000).toISOString() }),
    ];
    renderList();
    const section = await screen.findByRole("region", { name: /Saved job searches/ });
    expect(within(section).getByText("Backend Engineer")).toBeTruthy();
    expect(within(section).getByText("Bengaluru · Remote · Watching for new jobs")).toBeTruthy();
    expect(within(section).getByText("Any location · at Kestrel Labs · Paused")).toBeTruthy();
    expect(within(section).getByText("Pune · On-site · Last email 3 h ago")).toBeTruthy();
  });

  it("pauses and resumes only after the server confirms", async () => {
    server.list = [row()];
    renderList();
    fireEvent.click(await screen.findByRole("button", { name: "Pause alert for Backend Engineer" }));
    expect(await screen.findByRole("button", { name: "Resume alert for Backend Engineer" })).toBeTruthy();
    expect(server.calls.at(-1)).toEqual({ url: "/api/seeker-job-alerts/1", method: "PATCH", body: { paused: true } });
    server.patchStatus = 404;
    fireEvent.click(screen.getByRole("button", { name: "Resume alert for Backend Engineer" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This alert is not in your account");
    expect(screen.getByRole("button", { name: "Resume alert for Backend Engineer" })).toBeTruthy();
  });

  it("removes a row only after the server confirms, and keeps it when the delete fails", async () => {
    server.list = [row(), row({ id: 2, query: "Product Designer" })];
    renderList();
    server.deleteStatus = 500;
    fireEvent.click(await screen.findByRole("button", { name: "Delete alert for Product Designer" }));
    expect((await screen.findByRole("alert")).textContent).toBe("We could not remove this alert");
    expect(screen.getByText("Product Designer")).toBeTruthy();
    server.deleteStatus = 200;
    fireEvent.click(screen.getByRole("button", { name: "Delete alert for Product Designer" }));
    await waitFor(() => expect(screen.queryByText("Product Designer")).toBeNull());
    expect(screen.getByText("Backend Engineer")).toBeTruthy();
  });

  it("points an empty list at the search that creates one", async () => {
    renderList();
    expect(await screen.findByText("No saved job searches yet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Search jobs" }).getAttribute("href")).toBe("/jobs");
  });

  it("says a failed load is ours and retries it, never showing it as an empty list", async () => {
    server.list = null;
    renderList();
    expect((await screen.findByRole("alert")).textContent).toContain("We could not load your saved job searches");
    expect(screen.queryByText("No saved job searches yet.")).toBeNull();
    server.list = [row()];
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Backend Engineer")).toBeTruthy();
  });

  it("holds changes while offline and says why", async () => {
    server.list = [row()];
    renderList();
    await screen.findByText("Backend Engineer");
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    await act(async () => { window.dispatchEvent(new Event("offline")); });
    const pause = screen.getByRole("button", { name: "Pause alert for Backend Engineer" });
    expect(pause.getAttribute("aria-disabled")).toBe("true");
    expect(pause.getAttribute("title")).toBe("Connect to change alerts");
    fireEvent.click(pause);
    expect(server.calls.filter(call => call.method !== "GET")).toHaveLength(0);
  });
});
