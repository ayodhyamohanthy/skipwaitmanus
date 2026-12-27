// @vitest-environment jsdom
// NO-SHOW-call-ui (D-1141, D-1318): the person screen for agreeing a call and reporting a missed one.
// The panel is only a carrier over the five existing person routes (server/noShowRoutes.ts): every
// rule stays on the server, and every refusal the server answers is shown in its own words.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatDayTime } from "@/lib/displayPrefs";
import { NoShowBanContext } from "@/lib/noShowBan";
import { NO_SHOW_CONSEQUENCE_REFERRER, NO_SHOW_CONSEQUENCE_SEEKER } from "@shared/noShowPolicy";
import { ReferralCallPanel, type ReferralCall } from "./ReferralCallPanel";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "4106", getToken: vi.fn().mockResolvedValue("test-token"), openSignIn: vi.fn() }),
}));

const MY_ID = 4106;
const OTHER_ID = 9001;

type Captured = { url: string; method: string; body: unknown; authorization: string | null };
let captured: Captured[] = [];

function response(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function stubFetch(handler: (url: string, method: string) => Response | Promise<Response>) {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    captured.push({
      url,
      method,
      body: typeof init?.body === "string" && init.body.length > 0 ? JSON.parse(init.body) : undefined,
      authorization: headers.Authorization ?? headers.authorization ?? null,
    });
    return handler(url, method);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

const PAST = new Date(Date.now() - 60 * 60 * 1000).toISOString();
const FUTURE = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

const baseCall = (overrides: Partial<ReferralCall> = {}): ReferralCall => ({
  id: 77,
  startsAt: PAST,
  minutes: 15,
  status: "confirmed",
  proposedByUserId: OTHER_ID,
  seekerAttendance: "pending",
  referrerAttendance: "pending",
  ...overrides,
});

function renderPanel(props: Partial<React.ComponentProps<typeof ReferralCallPanel>> = {}, enabled = true) {
  return render(
    <NoShowBanContext.Provider value={enabled}>
      <ReferralCallPanel requestId={601} viewer="seeker" viewerId={MY_ID} otherPartyId={OTHER_ID} {...props} />
    </NoShowBanContext.Provider>,
  );
}

beforeEach(() => {
  captured = [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
});

describe("ReferralCallPanel (NO-SHOW-call-ui, D-1141)", () => {
  it("renders nothing and makes no request when the ladder is off", () => {
    const mock = stubFetch(() => response({ calls: [baseCall()] }));
    const { container } = render(<ReferralCallPanel requestId={601} viewer="seeker" otherPartyId={OTHER_ID} />);
    expect(container.textContent).toBe("");
    expect(mock).not.toHaveBeenCalled();

    const { container: offContainer } = render(
      <NoShowBanContext.Provider value={false}>
        <ReferralCallPanel requestId={601} viewer="seeker" otherPartyId={OTHER_ID} />
      </NoShowBanContext.Provider>,
    );
    expect(offContainer.textContent).toBe("");
    expect(mock).not.toHaveBeenCalled();
  });

  it("shows loading, then the empty state with the propose action", async () => {
    let resolveLoad!: (value: Response) => void;
    const pending = new Promise<Response>(resolve => { resolveLoad = resolve; });
    const mock = stubFetch(() => pending);

    renderPanel();
    expect(screen.getByRole("status").textContent).toMatch(/Loading calls/i);

    resolveLoad(response({ calls: [] }));
    expect(await screen.findByText("No call agreed yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Propose a call" })).toBeTruthy();
    expect(mock).toHaveBeenCalledTimes(1);
    expect(captured[0]).toMatchObject({ url: "/api/referrals/601/calls", method: "GET" });
    expect(captured[0]?.authorization).toBe("Bearer test-token");
  });

  it("shows a failed read as an error with retry, never as an empty list", async () => {
    let attempt = 0;
    stubFetch(() => (++attempt === 1 ? response({ error: "We could not load the calls" }, 500) : response({ calls: [baseCall()] })));

    renderPanel();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not load the calls");
    expect(screen.queryByText("No call agreed yet.")).toBeNull();

    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Confirmed")).toBeTruthy();
    expect(captured.filter(call => call.url === "/api/referrals/601/calls" && call.method === "GET")).toHaveLength(2);
  });

  it("lists calls in plain words in the viewer's local time", async () => {
    const confirmed = baseCall({ status: "confirmed", proposedByUserId: OTHER_ID, minutes: 15 });
    const declined = baseCall({ id: 78, status: "declined", proposedByUserId: MY_ID, startsAt: FUTURE, minutes: 30 });
    stubFetch(() => response({ calls: [confirmed, declined] }));

    renderPanel();
    expect(await screen.findByText("Confirmed")).toBeTruthy();
    expect(screen.getByText("Declined")).toBeTruthy();
    expect(screen.getByText(/15 min/)).toBeTruthy();
    expect(screen.getByText(/30 min/)).toBeTruthy();
    expect(screen.getByText("Proposed by the other person")).toBeTruthy();
    expect(screen.getByText("Proposed by you")).toBeTruthy();
    expect(screen.getAllByText("You: Not marked").length).toBeGreaterThan(0);
    const localTime = formatDayTime(confirmed.startsAt);
    expect(localTime).toBeTruthy();
    expect(screen.getByText(localTime as string)).toBeTruthy();
  });

  it("posts the exact propose body to the exact route and refreshes the list", async () => {
    let posted = false;
    stubFetch((url, method) => {
      if (url === "/api/referrals/601/calls" && method === "POST") { posted = true; return response({ callId: 99 }, 201); }
      return response({ calls: posted ? [baseCall({ id: 99, status: "proposed", proposedByUserId: MY_ID, startsAt: FUTURE })] : [] });
    });

    renderPanel();
    await screen.findByText("No call agreed yet.");
    fireEvent.click(screen.getByRole("button", { name: "Propose a call" }));
    const when = screen.getByLabelText("Date and time") as HTMLInputElement;
    const minutes = screen.getByLabelText("Minutes") as HTMLInputElement;
    expect(minutes.value).toBe("15");
    fireEvent.change(when, { target: { value: "2027-01-15T10:30" } });
    fireEvent.change(minutes, { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Propose call" }));

    await waitFor(() => expect(captured.some(call => call.method === "POST")).toBe(true));
    const post = captured.find(call => call.method === "POST");
    expect(post?.url).toBe("/api/referrals/601/calls");
    expect(post?.body).toEqual({ startsAt: new Date("2027-01-15T10:30").toISOString(), minutes: 30 });
    expect(await screen.findByText("Proposed by you")).toBeTruthy();
  });

  it("shows the server's refusal sentence beside the propose form", async () => {
    stubFetch((url, method) => {
      if (url === "/api/referrals/601/calls" && method === "POST") return response({ error: "Pick a time in the future." }, 400);
      return response({ calls: [] });
    });

    renderPanel();
    await screen.findByText("No call agreed yet.");
    fireEvent.click(screen.getByRole("button", { name: "Propose a call" }));
    fireEvent.change(screen.getByLabelText("Date and time"), { target: { value: "2027-01-15T10:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Propose call" }));
    expect(await screen.findByText("Pick a time in the future.")).toBeTruthy();
  });

  it.each<[boolean, string, string]>([
    [true, "Confirm", "Confirmed"],
    [false, "Decline", "Declined"],
  ])("posts %s to the respond route for %s", async (accept, label, resultingStatus) => {
    let answered = false;
    stubFetch((url, method) => {
      if (url === "/api/referral-calls/77/respond" && method === "POST") { answered = true; return response({ status: accept ? "confirmed" : "declined" }); }
      return response({ calls: [baseCall({ status: answered ? (accept ? "confirmed" : "declined") : "proposed", startsAt: FUTURE })] });
    });

    renderPanel();
    await screen.findByText("Proposed by the other person");
    fireEvent.click(screen.getByRole("button", { name: label }));
    await waitFor(() => expect(answered).toBe(true));
    const post = captured.find(call => call.url === "/api/referral-calls/77/respond");
    expect(post?.method).toBe("POST");
    expect(post?.body).toEqual({ accept });
    expect(await screen.findByText(resultingStatus)).toBeTruthy();
  });

  it("shows no answer control on the viewer's own proposal", async () => {
    stubFetch(() => response({ calls: [baseCall({ status: "proposed", proposedByUserId: MY_ID, startsAt: FUTURE })] }));
    renderPanel();
    expect(await screen.findByText("Proposed by you")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
  });

  it("uses the seeker's otherPartyId to tell who proposed when the viewer id is unknown", async () => {
    stubFetch(() => response({ calls: [baseCall({ status: "proposed", proposedByUserId: OTHER_ID, startsAt: FUTURE })] }));
    renderPanel({ viewer: "seeker", viewerId: undefined, otherPartyId: OTHER_ID });
    expect(await screen.findByText("Proposed by the other person")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();
  });

  it("offers attendance and the no-show report only after a confirmed call's start time", async () => {
    stubFetch(() => response({ calls: [baseCall({ status: "confirmed", startsAt: FUTURE }), baseCall({ id: 78, status: "proposed", startsAt: PAST })] }));
    renderPanel();
    expect(await screen.findByText("Confirmed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "I attended" })).toBeNull();
    expect(screen.queryByRole("button", { name: "I missed it" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Report a missed call" })).toBeNull();
  });

  it.each<[boolean, string, string]>([
    [true, "I attended", "You: Attended"],
    [false, "I missed it", "You: Missed"],
  ])("posts attendance %s to the attendance route", async (attended, label, ownLine) => {
    let marked = false;
    stubFetch((url, method) => {
      if (url === "/api/referral-calls/77/attendance" && method === "POST") { marked = true; return response({ attendance: attended ? "attended" : "missed" }); }
      return response({ calls: [baseCall({ status: "confirmed", startsAt: PAST, seekerAttendance: marked ? (attended ? "attended" : "missed") : "pending" })] });
    });

    renderPanel({ viewer: "seeker" });
    await screen.findByText("Confirmed");
    fireEvent.click(screen.getByRole("button", { name: label }));
    await waitFor(() => expect(marked).toBe(true));
    const post = captured.find(call => call.url === "/api/referral-calls/77/attendance");
    expect(post?.method).toBe("POST");
    expect(post?.body).toEqual({ attended });
    expect(await screen.findByText(ownLine)).toBeTruthy();
  });

  it("shows each side's own attendance and never swaps one side's answer for the other's", async () => {
    const call = baseCall({ status: "confirmed", startsAt: PAST, seekerAttendance: "attended", referrerAttendance: "missed" });
    stubFetch(() => response({ calls: [call] }));
    renderPanel({ viewer: "seeker" });
    expect(await screen.findByText("You: Attended")).toBeTruthy();
    expect(screen.getByText("The other person: Missed")).toBeTruthy();

    cleanup();
    stubFetch(() => response({ calls: [call] }));
    renderPanel({ viewer: "referrer", viewerId: MY_ID });
    expect(await screen.findByText("You: Missed")).toBeTruthy();
    expect(screen.getByText("The other person: Attended")).toBeTruthy();
  });

  it("hides the other person's attendance until the viewer has recorded their own", async () => {
    stubFetch(() => response({ calls: [baseCall({ status: "confirmed", startsAt: PAST, seekerAttendance: "pending", referrerAttendance: "attended" })] }));
    renderPanel({ viewer: "seeker" });
    expect(await screen.findByText("You: Not marked")).toBeTruthy();
    expect(screen.queryByText("The other person: Attended")).toBeNull();
    expect(screen.queryByText(/^The other person:/)).toBeNull();
  });

  it("shows the consequence before reporting and renders the server's refusal sentence", async () => {
    stubFetch((url, method) => {
      if (url === "/api/safety-reports/no-show" && method === "POST") return response({ error: "You can report a no-show 15 minutes after the call was due to start." }, 400);
      return response({ calls: [baseCall({ status: "confirmed", startsAt: PAST })] });
    });

    renderPanel({ viewer: "seeker" });
    await screen.findByText("Confirmed");
    fireEvent.click(screen.getByRole("button", { name: "Report a missed call" }));
    expect(screen.getByText(NO_SHOW_CONSEQUENCE_SEEKER)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));

    expect(await screen.findByText("You can report a no-show 15 minutes after the call was due to start.")).toBeTruthy();
    const post = captured.find(call => call.url === "/api/safety-reports/no-show");
    expect(post?.method).toBe("POST");
    expect(post?.body).toEqual({ referralRequestId: 601, callId: 77, reporterWasThere: true });
  });

  it("shows the policy's referrer consequence before a referrer reports a missed call", async () => {
    stubFetch(() => response({ calls: [baseCall({ status: "confirmed", startsAt: PAST })] }));
    renderPanel({ viewer: "referrer", viewerId: MY_ID });
    await screen.findByText("Confirmed");
    fireEvent.click(screen.getByRole("button", { name: "Report a missed call" }));
    expect(screen.getByText(NO_SHOW_CONSEQUENCE_REFERRER)).toBeTruthy();
  });

  it("posts reporterWasThere true and shows the server's answer when a report is filed", async () => {
    stubFetch((url, method) => {
      if (url === "/api/safety-reports/no-show" && method === "POST") return response({ reportId: 12, reference: "NS-12", suspended: true }, 201);
      return response({ calls: [baseCall({ status: "confirmed", startsAt: PAST })] });
    });

    renderPanel({ viewer: "referrer", viewerId: MY_ID });
    await screen.findByText("Confirmed");
    fireEvent.click(screen.getByRole("button", { name: "Report a missed call" }));
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));

    expect(await screen.findByText(/NS-12/)).toBeTruthy();
    expect(screen.getByText(/report 12/)).toBeTruthy();
    expect(screen.getByText(/account is suspended while we check/i)).toBeTruthy();
    const post = captured.find(call => call.url === "/api/safety-reports/no-show");
    expect(post?.body).toEqual({ referralRequestId: 601, callId: 77, reporterWasThere: true });
  });

  it("never renders a user id, name or email", async () => {
    stubFetch(() => response({ calls: [baseCall({ status: "confirmed", startsAt: PAST, proposedByUserId: OTHER_ID })] }));
    const { container } = renderPanel({ viewer: "seeker", viewerId: MY_ID, otherPartyId: OTHER_ID });
    await screen.findByText("Confirmed");
    const text = container.textContent ?? "";
    expect(text).not.toContain(String(MY_ID));
    expect(text).not.toContain(String(OTHER_ID));
    expect(text).not.toMatch(/@/);
  });

  it("shows offline instead of pretending there are no calls", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    const mock = stubFetch(() => response({ calls: [] }));
    renderPanel();
    expect(screen.getByRole("status").textContent).toMatch(/offline/i);
    expect(screen.queryByText("No call agreed yet.")).toBeNull();
    expect(mock).not.toHaveBeenCalled();
  });
});
