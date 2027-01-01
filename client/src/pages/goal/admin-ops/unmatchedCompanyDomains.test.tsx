// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminCompany, UnmatchedWorkDomain } from "@shared/companies";
import GoalAdminFlowHealth from "./GoalAdminFlowHealth";

const auth = vi.hoisted(() => ({ isLoaded: true, isSignedIn: true, userId: "admin-test", getToken: vi.fn<() => Promise<string | null>>() }));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));

const path = "/api/admin/companies/unmatched-domains";
const title = "Unmatched work domains";
const legacy = { domain: "staff.west.example.org", verifiedReferrers: 2, firstVerifiedAt: "2026-10-09T08:00:00.000Z" };
const suggestion = { id: 12, name: "West Works", matchedDomain: "west.example.org", primaryDomain: "west.example.com" };
const row: UnmatchedWorkDomain = { ...legacy, suggestedCompany: suggestion };
const report = { domains: [row], secondaryDomainReferrers: 7 };
const company: AdminCompany = {
  id: suggestion.id, name: suggestion.name, primaryDomain: suggestion.primaryDomain,
  domains: [suggestion.primaryDomain, suggestion.matchedDomain, row.domain], status: "listed", slug: "west-works",
  initials: "WW", industry: "", location: "", functions: [], blurb: "", openToReferrals: false, sortOrder: 1, updatedAt: row.firstVerifiedAt,
};
const read = vi.fn<() => Promise<Response>>();
const patch = vi.fn<() => Promise<Response>>();
const attach = async () => {
  const domain = await screen.findByText(row.domain, { selector: "h3" });
  const panel = screen.getByRole("region", { name: title });
  expect(panel.contains(domain)).toBe(true);
  return within(panel).getByRole("button", { name: `Attach ${row.domain} to ${suggestion.name}` });
};

function mount(healthStatus = 200) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    // ADMIN-flow-health-malformed-zero (D-2210): a 200 flow-health answer must pass validation now, so the page
    // loads instead of failing the whole report; the non-200 case still answers the error body the page reads.
    if (url === "/api/admin/flow-health") return healthStatus === 200
      ? Response.json({ health: { funnel: { requestsCreated: 0, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 0 }, coverageGaps: [], instrumentation: { uploadedDocuments: 0, recordedFailures: 0 } } })
      : Response.json({ error: "Access denied" }, { status: healthStatus });
    if (url === "/api/admin/revenue") return Response.json({ revenue: {} });
    if (url === path) return read();
    if (init?.method === "PATCH") return patch();
    return Response.json({}, { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  render(<QueryClientProvider client={client}><GoalAdminFlowHealth /></QueryClientProvider>);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  auth.isSignedIn = true;
});

describe("unmatched work domains on admin flow health (D-490 A1)", () => {
  it("offers the closest listed domain for review and sends only the chosen domain on keyboard activation", async () => {
    const user = userEvent.setup();
    const saving = Promise.withResolvers<Response>();
    auth.getToken.mockResolvedValue("test-token");
    read.mockResolvedValueOnce(Response.json(report)).mockResolvedValueOnce(Response.json({ domains: [] }));
    patch.mockReturnValue(saving.promise);
    const fetchMock = mount();
    const button = await attach();
    const panel = screen.getByRole("region", { name: title });
    expect(panel.textContent).toContain("Possible match");
    expect(panel.textContent).toContain(suggestion.matchedDomain);
    expect(panel.textContent).toContain(suggestion.primaryDomain);
    expect(panel.textContent).toContain("2 verified referrers");
    expect(panel.textContent).toContain("2026-10-09");
    expect(panel.textContent).toContain("7 verified referrers on listed secondary domains");
    expect(panel.querySelector("[data-g-primary]")).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(path, expect.objectContaining({
      credentials: "include", cache: "no-store", headers: expect.objectContaining({ Authorization: "Bearer test-token" }),
    }));
    expect(patch).not.toHaveBeenCalled();
    button.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(button.getAttribute("aria-busy")).toBe("true"));
    fireEvent.click(button);
    expect(patch).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/companies/12", expect.objectContaining({
      method: "PATCH", credentials: "include", body: JSON.stringify({ addDomains: [row.domain] }),
      headers: expect.objectContaining({ Authorization: "Bearer test-token", "Content-Type": "application/json" }),
    }));
    saving.resolve(Response.json({ company }));
    expect(await within(panel).findByText(/Attached staff\.west\.example\.org to West Works/)).toBeTruthy();
    expect(await within(panel).findByText(/No unmatched work domains/)).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(2);
    expect(within(panel).queryByRole("button", { name: /Attach/ })).toBeNull();
  });

  it("makes no company request on a signed-out or denied dashboard", async () => {
    auth.isSignedIn = false;
    expect(mount()).not.toHaveBeenCalled();
    cleanup();
    auth.isSignedIn = true;
    mount(403);
    await screen.findByText("Access denied");
    expect(read).not.toHaveBeenCalled();
  });

  it("treats a GET 404 as switched off without showing an empty or failed report", async () => {
    const pending = Promise.withResolvers<Response>();
    read.mockReturnValue(pending.promise);
    mount();
    await screen.findByText(/Loading work domains/);
    pending.resolve(Response.json({}, { status: 404 }));
    await waitFor(() => expect(screen.queryByText(/Loading work domains/)).toBeNull());
    expect(screen.queryByRole("heading", { name: title })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Requests created")).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("leaves legacy rows and ambiguous suffixes read-only, without inventing a secondary count", async () => {
    auth.getToken.mockResolvedValue(null);
    read.mockResolvedValue(Response.json({ domains: [legacy, { ...legacy, domain: "other.west.example.org", suggestedCompany: null }] }));
    const fetchMock = mount();
    await screen.findByText(legacy.domain);
    expect(screen.getByText("other.west.example.org")).toBeTruthy();
    expect(screen.queryByText(/listed secondary domains/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Attach/ })).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(path, expect.objectContaining({ credentials: "include", headers: expect.not.objectContaining({ Authorization: expect.anything() }) }));
  });

  it("hides stale hints when access is denied without displaying server details", async () => {
    read.mockResolvedValue(Response.json(report));
    patch.mockResolvedValue(Response.json({ error: "private detail" }, { status: 403 }));
    mount();
    fireEvent.click(await attach());
    await screen.findByText(/Administrator access is required/);
    expect(screen.queryByText(row.domain)).toBeNull();
    expect(screen.queryByText(/private detail/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Attach/ })).toBeNull();
  });

  it("rejects a mismatched suggestion and retries the read independently of the dashboard", async () => {
    read.mockResolvedValueOnce(Response.json({ domains: [{ ...row, domain: "unrelated.example.org" }] }))
      .mockResolvedValueOnce(Response.json(report));
    const fetchMock = mount();
    fireEvent.click(await screen.findByRole("button", { name: "Reload domains" }));
    expect(await attach()).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/admin/flow-health")).toHaveLength(1);
    expect(patch).not.toHaveBeenCalled();
  });

  it("removes the action while offline and reconnects without queuing a write", async () => {
    read.mockImplementation(async () => Response.json(report));
    mount();
    await attach();
    fireEvent(window, new Event("offline"));
    expect(screen.getByText(/offline/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Attach/ })).toBeNull();
    fireEvent(window, new Event("online"));
    expect(await attach()).toBeTruthy();
    expect(patch).not.toHaveBeenCalled();
  });

  it.each([
    ["conflict", async () => Response.json({}, { status: 409 }), /already belongs/],
    ["lost response", async () => { throw new TypeError("network"); }, /could not confirm/i],
    ["different company", async () => Response.json({ company: { ...company, id: 23 } }), /could not confirm/i],
    ["missing domain", async () => Response.json({ company: { ...company, domains: [company.primaryDomain] } }), /could not confirm/i],
  ] as const)("recovers from %s by reading again, never replaying the PATCH", async (_, reply, message) => {
    read.mockImplementation(async () => Response.json(report));
    patch.mockImplementation(reply);
    mount();
    fireEvent.click(await attach());
    expect((await screen.findByRole("alert")).textContent).toMatch(message);
    expect(screen.queryByText(/^Attached /)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reload domains" }));
    await attach();
    expect(read).toHaveBeenCalledTimes(2);
    expect(patch).toHaveBeenCalledTimes(1);
  });
});
