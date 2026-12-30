// @vitest-environment jsdom
// AUDIT-talent-own-employer (D-490 B6): the Settings Privacy segment lists the seeker's
// "Hide me from" companies, adds one by name, removes one only after the server confirms,
// and states that the hide applies even when an employer's own domain cannot be established.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TalentHidePanel } from "./privacyPanels";

vi.mock("@/lib/trpc", () => ({ trpc: {} }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const renderPanel = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><TalentHidePanel /></QueryClientProvider>);
};

describe("Talent hide panel", () => {
  it("lists hidden companies, adds one by name and removes it after the server confirms", async () => {
    type Hide = { id: number; companyId: number | null; companyName: string; companyDomain: string | null; createdAt: string };
    let hides: Hide[] = [{ id: 5, companyId: 2, companyName: "OtherCo", companyDomain: "otherco.com", createdAt: "2026-12-16T00:00:00.000Z" }];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/talent/hides" && (init?.method ?? "GET") === "GET") return ok({ hides });
      if (url === "/api/talent/hides" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        hides = [...hides, { id: 6, companyId: null, companyName: body.companyName, companyDomain: null, createdAt: "2026-12-16T00:00:00.000Z" }];
        return { ok: true, status: 201, json: async () => ({ hide: hides[hides.length - 1] }) };
      }
      if (url === "/api/talent/hides/5" && init?.method === "DELETE") { hides = hides.filter(h => h.id !== 5); return ok({ removed: true }); }
      return { ok: false, status: 404, json: async () => ({ error: "unexpected" }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPanel();
    expect(await screen.findByText("OtherCo")).toBeTruthy();
    expect(screen.getByText(/It applies even where an employer's own domain cannot be established/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Company to hide from"), { target: { value: "Mystery Inc" } });
    fireEvent.click(screen.getByRole("button", { name: "Hide from this company" }));
    expect(await screen.findByText("Mystery Inc")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url, init]) => url === "/api/talent/hides" && init?.method === "POST" && String(init.body).includes("Mystery Inc"))).toBe(true);
    fireEvent.click(screen.getAllByRole("button", { name: "Show again" })[0]);
    await waitFor(() => expect(screen.queryByText("OtherCo")).toBeNull());
  });

  it("keeps the row and shows the server's words when removing fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => (init?.method === "DELETE"
      ? { ok: false, status: 500, json: async () => ({ error: "We could not remove this company" }) }
      : ok({ hides: [{ id: 5, companyId: null, companyName: "OtherCo", companyDomain: null, createdAt: "2026-12-16T00:00:00.000Z" }] }))));
    renderPanel();
    expect(await screen.findByText("OtherCo")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show again" }));
    expect((await screen.findByRole("alert")).textContent).toContain("We could not remove this company");
    expect(screen.getByText("OtherCo")).toBeTruthy();
  });

  it("shows an honest empty state and a retry after a load failure", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => (++calls === 1 ? { ok: false, status: 503, json: async () => ({}) } : ok({ hides: [] }))));
    renderPanel();
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("You haven't hidden any companies.")).toBeTruthy();
  });

  // SETTINGS-inline-controls-targets: the hide input collapsed to 22 px in the phone column and the
  // load-error retry was a bare text link; both meet the 44 px phone target while desktop stays as designed.
  it("gives the company-to-hide input and the load-error retry a 44 px phone target", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => (++calls === 1 ? { ok: false, status: 503, json: async () => ({}) } : ok({ hides: [] }))));
    renderPanel();
    const input = screen.getByLabelText("Company to hide from");
    expect(input.className).toContain("max-gdesk:h-12");
    expect(input.className).toContain("gdesk:flex-1");
    expect(input.className).toContain("h-(--g-control-h)");
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(retry.className).toContain("max-gdesk:inline-flex");
    expect(retry.className).toContain("max-gdesk:min-h-11");
  });
});
