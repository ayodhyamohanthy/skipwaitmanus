// @vitest-environment jsdom
// OUTCOME-capture (D-558): the one-tap "any news?" prompt writes a private outcome report through the
// existing outcome API. No sharing with the partner or company unless the person opts in later.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReferralOutcomesContract from "@shared/referralOutcomes";
import { OutcomeCapturePrompt } from "./OutcomeCapturePrompt";

const { auth, state } = vi.hoisted(() => ({
  auth: { isSignedIn: true, userId: 11, getToken: async () => "test-token" },
  state: { outcomesOn: true },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("@shared/referralOutcomes", async importOriginal => ({
  ...await importOriginal<typeof ReferralOutcomesContract>(),
  get REFERRAL_OUTCOMES_ENABLED() { return state.outcomesOn; },
}));

const STATE = (own: unknown, revision = 0, canReport = true) => ({ own, partner: null, revision, canReport });
let client: QueryClient;
let routes: Record<string, (init?: RequestInit) => Response>;
const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const route = routes[url];
  return route ? route(init) : new Response(JSON.stringify({ error: "not_available" }), { status: 404 });
});
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const mount = (props: Partial<React.ComponentProps<typeof OutcomeCapturePrompt>> = {}) => render(
  <QueryClientProvider client={client}>
    <OutcomeCapturePrompt requestId={501} viewer="seeker" companyName="Cedar Labs" {...props} />
  </QueryClientProvider>,
);

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  auth.isSignedIn = true; state.outcomesOn = true;
  routes = { "/api/company-referrals/501/outcomes": json(STATE(null)) };
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); client.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("OutcomeCapturePrompt", () => {
  it("renders nothing while outcomes are switched off", () => {
    state.outcomesOn = false;
    const { container } = mount();
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the prompt and writes a private one-tap answer with the current revision", async () => {
    routes["/api/company-referrals/501/outcomes"] = (init) => init?.method === "PUT"
      ? json({ report: { value: "interview", revision: 1, updatedAt: "2026-12-18T12:00:00.000Z", shareWithPartner: false, includeInCompanyCounts: false }, revision: 1, replayed: false })()
      : json(STATE(null, 0))();
    const onAnswered = vi.fn();
    mount({ onAnswered });
    expect(await screen.findByRole("heading", { name: "Any news on your referral at Cedar Labs?" })).toBeTruthy();
    expect(screen.getByText(/stays private unless you choose to share it/)).toBeTruthy();
    for (const label of ["Interview", "Offer", "Hired", "No news yet"]) expect(screen.getByRole("button", { name: label })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Interview" }));
    expect(await screen.findByText("Thanks — recorded privately: Interview.")).toBeTruthy();
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT");
    expect(put).toBeTruthy();
    const body = JSON.parse(String(put?.[1]?.body));
    expect(body).toMatchObject({ expectedRevision: 0, value: "interview", shareWithPartner: false, includeInCompanyCounts: false });
    expect(body.operationId).toMatch(/^[a-f0-9-]{36}$/);
    expect(onAnswered).toHaveBeenCalledWith("interview");
  });

  it("uses the referrer wording and keeps no-news open for the next check-in", async () => {
    routes["/api/company-referrals/501/outcomes"] = (init) => init?.method === "PUT"
      ? json({ report: { value: "no_news", revision: 1, updatedAt: "2026-12-18T12:00:00.000Z", shareWithPartner: false, includeInCompanyCounts: false }, revision: 1, replayed: false })()
      : json(STATE(null, 0))();
    mount({ viewer: "referrer", companyName: "Cedar Labs" });
    expect(await screen.findByRole("heading", { name: "Any news on the person you referred at Cedar Labs?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "No news yet" }));
    expect(await screen.findByText("Thanks — we'll check in again later.")).toBeTruthy();
  });

  it("shows a reported outcome without asking again", async () => {
    routes["/api/company-referrals/501/outcomes"] = json(STATE({ value: "hired", revision: 2, updatedAt: "2026-12-18T12:00:00.000Z", shareWithPartner: false, includeInCompanyCounts: false }, 2));
    mount();
    expect(await screen.findByText("Thanks — you told us: Hired.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Interview" })).toBeNull();
  });

  it("shows a plain retry message on a revision conflict and when offline", async () => {
    routes["/api/company-referrals/501/outcomes"] = (init) => init?.method === "PUT"
      ? json({ error: "revision_conflict", revision: 3 }, 409)()
      : json(STATE(null, 0))();
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Offer" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "That changed. Try again.");
    cleanup();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    mount();
    expect(await screen.findByText("You're offline. Connect to answer.")).toBeTruthy();
  });

  it("shows the work-email step-up message for a referrer who cannot report yet", async () => {
    routes["/api/company-referrals/501/outcomes"] = (init) => init?.method === "PUT"
      ? json({ error: "work_email_code_required" }, 403)()
      : json(STATE(null, 0))();
    mount({ viewer: "referrer" });
    fireEvent.click(await screen.findByRole("button", { name: "Hired" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Confirm your work email to answer.");
  });
});
