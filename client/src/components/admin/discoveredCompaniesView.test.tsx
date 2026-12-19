// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiscoveredCompaniesView } from "./DiscoveredCompaniesView";
import type * as CompaniesContract from "@shared/companies";

const state = vi.hoisted(() => ({ enabled: true, signedIn: true }));
vi.mock("@shared/companies", async importOriginal => ({
  ...await importOriginal<typeof CompaniesContract>(),
  get DISCOVERED_REQUEST_ENABLED() { return state.enabled; },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: state.signedIn, getToken: async () => "admin-token" }) }));

const company = { id: 1, slug: "acme-worldwide", name: "Acme Worldwide", initials: "AW", domains: ["acme.example"], primaryDomain: "acme.example", industry: "", location: "", blurb: "", functions: [], status: "listed", sortOrder: 1000, updatedAt: "2026-11-30T12:00:00.000Z", openToReferrals: false };
const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } })}><DiscoveredCompaniesView /></QueryClientProvider>);
const fetchReply = (status: number, body: unknown) => {
  const fetchMock = vi.fn(async (_path: string, _init?: RequestInit) => reply(status, body));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

beforeEach(() => { state.enabled = true; state.signedIn = true; vi.spyOn(navigator, "onLine", "get").mockReturnValue(true); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("discovered company admin list", () => {
  it("renders nothing and makes no request while the feature is off", () => {
    state.enabled = false;
    const fetchMock = fetchReply(200, { companies: [company] });
    const { container } = mount();
    expect(container.innerHTML).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads the real newest-100 list with source, domains, honest listing status and appropriate links", async () => {
    const fetchMock = fetchReply(200, { companies: [company, { ...company, id: 2, slug: "hidden-company", name: "Hidden Company", status: "hidden", domains: ["hidden.example"], primaryDomain: "hidden.example" }] });
    mount();
    expect((await screen.findByRole("link", { name: "Acme Worldwide" })).getAttribute("href")).toBe("/explore/acme-worldwide");
    expect(screen.getByText("acme.example")).toBeTruthy();
    expect(screen.getByText("Hidden Company")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Hidden Company" })).toBeNull();
    expect(screen.getByText("Listed")).toBeTruthy(); expect(screen.getByText("Hidden")).toBeTruthy();
    expect(screen.getByText(/Most recent/).textContent).toMatch(/Most recent 100/);
    expect(screen.getByText(/Wikidata/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the activity log" }).getAttribute("href")).toBe("/admin/activity");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/companies/discovered", expect.objectContaining({ credentials: "include", headers: { Authorization: "Bearer admin-token" } }));
    expect(screen.queryByRole("button", { name: /add|hide|list company/i })).toBeNull();
  });

  it("announces loading without inventing rows or totals", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    mount();
    expect(screen.getByRole("status").textContent).toMatch(/Loading discovered companies/);
    expect(screen.queryByText("No discovered companies yet.")).toBeNull();
  });

  it("shows an honest empty state", async () => {
    fetchReply(200, { companies: [] }); mount();
    expect(await screen.findByText("No discovered companies yet.")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it.each([401, 403])("shows access denial (%s), without retrying or showing cached companies", async status => {
    const fetchMock = fetchReply(status, { error: "Denied" }); mount();
    expect((await screen.findByRole("alert")).textContent).toBe("Administrator access is required.");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not read a signed-out session", () => {
    state.signedIn = false;
    const fetchMock = fetchReply(200, { companies: [company] }); mount();
    expect(screen.getByRole("alert").textContent).toBe("Administrator access is required.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows a failed read and retries the GET without a mutation", async () => {
    const fetchMock = fetchReply(503, { error: "The company directory is unavailable right now" }); mount();
    expect((await screen.findByRole("alert")).textContent).toContain("The company directory is unavailable right now");
    fetchMock.mockResolvedValue(reply(200, { companies: [company] }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Acme Worldwide" })).toBeTruthy();
    expect(fetchMock.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  });

  it("rejects corrupt data instead of guessing a company", async () => {
    fetchReply(200, { companies: [{ ...company, domains: [] }] }); mount();
    expect((await screen.findByRole("alert")).textContent).toContain("We could not load discovered companies.");
    expect(screen.queryByText("Acme Worldwide")).toBeNull();
  });

  it("shows offline state without fetching, then reads when the connection returns", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const fetchMock = fetchReply(200, { companies: [] }); mount();
    expect(screen.getByRole("status").textContent).toMatch(/offline/i);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent(window, new Event("online"));
    await waitFor(() => expect(screen.getByText("No discovered companies yet.")).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
