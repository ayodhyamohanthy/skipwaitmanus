// @vitest-environment jsdom
// OPEN-interest-inbox UI (D-425, D-471, D-480): OPEN_TO_REFERRALS_ENABLED = true (shared/openToReferrals.ts:9; OPEN-release row 0297 is done), honest loading/empty/error/offline
// states, quote shown before accept, selected resume and note required, one idempotent write.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OPEN_REFERRAL_SEEKER_INTERESTS_PATH } from "@shared/openToReferrals";
import { InterestedInYou } from "./InterestedInYou";

const REF = "11111111-1111-4111-8111-111111111111";
const NOW = "2026-12-17T10:00:00.000Z";
const EXPIRES = "2026-12-31T09:59:00.000Z";
const COST = { units: 1, band: "mid", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] };
const QUOTE = { level: 3, cost: 1, totalAvailable: 2, shortfall: 0, coverageStatus: "covered", acceptedCost: COST };

const interest = (over: Record<string, unknown> = {}) => ({
  interestRef: REF, companySlug: "acme", companyName: "Acme",
  targetRole: { catalogJobId: 200, title: "Platform Engineer" }, state: "open",
  createdAt: "2026-12-17T09:59:00.000Z", expiresAt: EXPIRES, referralRequestId: null, ...over,
});
const inbox = (over: Record<string, unknown> = {}) => ({
  interests: [interest()],
  resumes: [{ id: 5, fileName: "Resume.pdf" }, { id: 6, fileName: "Portfolio.pdf" }],
  ...over,
});

type Reply = { status: number; body: unknown };
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

function stubApi(handlers: {
  inbox?: (call: number) => Reply;
  quote?: (call: number) => Reply;
  decision?: (body: Record<string, unknown>, call: number) => Reply;
} = {}) {
  let inboxCalls = 0; let quoteCalls = 0; let decisionCalls = 0;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    if (url.pathname === OPEN_REFERRAL_SEEKER_INTERESTS_PATH && method === "GET") {
      inboxCalls += 1;
      const reply = (handlers.inbox ?? (() => ({ status: 200, body: inbox() })))(inboxCalls);
      return json(reply.status, reply.body);
    }
    if (url.pathname === "/api/company-referrals/quote" && method === "GET") {
      quoteCalls += 1;
      const reply = (handlers.quote ?? (() => ({ status: 200, body: QUOTE })))(quoteCalls);
      return json(reply.status, reply.body);
    }
    if (url.pathname.endsWith(`/decision`) && method === "POST") {
      decisionCalls += 1;
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const reply = (handlers.decision ?? (() => ({ status: 200, body: { state: "closed", requestId: null } })))(body, decisionCalls);
      return json(reply.status, reply.body);
    }
    throw new Error(`Unexpected request ${method} ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, counts: () => ({ inbox: inboxCalls, quote: quoteCalls, decision: decisionCalls }) };
}

function renderPanel(over: Partial<React.ComponentProps<typeof InterestedInYou>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const navigate = vi.fn();
  const onChanged = vi.fn();
  const utils = render(
    <QueryClientProvider client={client}>
      <InterestedInYou getToken={async () => "token"} enabled scope={7} navigate={navigate} onChanged={onChanged} {...over} />
    </QueryClientProvider>,
  );
  return { ...utils, navigate, onChanged };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});

describe("Interested in you", () => {
  it("renders nothing and makes no request while the switch is off", () => {
    const { fetchMock } = stubApi();
    const { container } = renderPanel({ enabled: false });
    expect(container.innerHTML).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows a loading state, then the honest empty state", async () => {
    stubApi({ inbox: () => ({ status: 200, body: inbox({ interests: [] }) }) });
    renderPanel();
    expect(screen.getByRole("status").textContent).toContain("Loading");
    await screen.findByText("No one has marked interest in you yet.");
  });

  it("shows the load error with a retry that fetches again", async () => {
    const api = stubApi({ inbox: call => call === 1 ? { status: 500, body: { error: "Try later" } } : { status: 200, body: inbox() } });
    renderPanel();
    await screen.findByText("Try later");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Acme");
    expect(api.counts().inbox).toBe(2);
  });

  it("lists open interests only and explains offline action refusal", async () => {
    stubApi({ inbox: () => ({ status: 200, body: inbox({ interests: [interest(), interest({ interestRef: "22222222-2222-4222-8222-222222222222", state: "closed" })] }) }) });
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    renderPanel();
    await screen.findByText("Acme");
    expect(screen.getByText("Platform Engineer")).toBeTruthy();
    expect(screen.getAllByText("Acme")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect((await screen.findByRole("alert")).textContent).toContain("You're offline");
  });

  it("shows the real quote, requires a resume and note, then accepts once with the quote's cost", async () => {
    const api = stubApi({
      decision: body => body.decision === "accept"
        ? { status: 200, body: { state: "accepted", requestId: 501, replayed: false } }
        : { status: 200, body: { state: "closed", requestId: null } },
    });
    const { navigate, onChanged } = renderPanel();
    await screen.findByText("Acme");
    fireEvent.click(screen.getByRole("button", { name: /Accept & prepare request/ }));
    await screen.findByText("Choose a resume");
    expect((screen.getByRole("radio", { name: "Resume.pdf" }) as HTMLInputElement).checked).toBe(true);
    const confirm = screen.getByRole("button", { name: "Accept & send request" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    await screen.findByText(/You have 2 available/);
    expect(api.fetchMock).toHaveBeenCalledWith("/api/company-referrals/quote?catalogJobId=200", expect.anything());
    fireEvent.change(screen.getByLabelText(/Why you’re a fit/), { target: { value: " I shipped the payments migration. " } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/conversation/501"));
    const post = api.fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST");
    expect(post).toBeTruthy();
    const body = JSON.parse(String((post?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(body).toMatchObject({ decision: "accept", acceptedCost: COST, attachmentIds: [5], personalPitch: "I shipped the payments migration." });
    expect(body.idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(api.counts().decision).toBe(1);
    expect(onChanged).toHaveBeenCalled();
  });

  it("declines with an idempotency key and refreshes the inbox", async () => {
    const api = stubApi({ decision: () => ({ status: 200, body: { state: "closed", requestId: null } }) });
    const { onChanged } = renderPanel();
    await screen.findByText("Acme");
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const post = api.fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST");
    const body = JSON.parse(String((post?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(body).toMatchObject({ decision: "decline" });
    expect(body.idempotencyKey).toMatch(/-4[0-9a-f]{3}-[89ab]/);
    expect(api.counts().inbox).toBeGreaterThanOrEqual(2);
  });

  it("disables acceptance when the quote shows a shortfall", async () => {
    stubApi({ quote: () => ({ status: 200, body: { ...QUOTE, totalAvailable: 0, shortfall: 1, acceptedCost: { units: 0, band: "mid", source: [] } } }) });
    renderPanel();
    await screen.findByText("Acme");
    fireEvent.click(screen.getByRole("button", { name: /Accept & prepare request/ }));
    await screen.findByText(/don’t have one available/);
    fireEvent.change(screen.getByLabelText(/Why you’re a fit/), { target: { value: "A concrete reason." } });
    expect((screen.getByRole("button", { name: "Accept & send request" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("refetches the quote when the server says the price changed and shows the message", async () => {
    const api = stubApi({ decision: () => ({ status: 409, body: { code: "price_changed", error: "Your referral balance changed. Review the current cost." } }) });
    renderPanel();
    await screen.findByText("Acme");
    fireEvent.click(screen.getByRole("button", { name: /Accept & prepare request/ }));
    await screen.findByText(/You have 2 available/);
    fireEvent.change(screen.getByLabelText(/Why you’re a fit/), { target: { value: "A concrete reason." } });
    fireEvent.click(screen.getByRole("button", { name: "Accept & send request" }));
    await screen.findByText("Your referral balance changed. Review the current cost.");
    await waitFor(() => expect(api.counts().quote).toBe(2));
  });
});
