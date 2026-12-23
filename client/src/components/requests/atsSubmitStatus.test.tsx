// @vitest-environment jsdom
// ATS-EMPLOYER-ui (D-179, D-553 (3b)): seeker consent and status block tests.
// With the switch off nothing renders and nothing is fetched. With it on the seeker
// sees the exact fields, allows or declines, withdraws, and reads the truthful state.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const flag = vi.hoisted(() => ({ enabled: true }));
const auth = vi.hoisted(() => ({ getToken: vi.fn() }));
vi.mock("@shared/atsEmployerSubmit", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/atsEmployerSubmit")>();
  return { ...actual, get ATS_EMPLOYER_SUBMIT_ENABLED() { return flag.enabled; } };
});
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ getToken: auth.getToken }) }));

import { AtsSubmitStatus, atsConsentPath } from "./AtsSubmitStatus";

const REQUEST_ID = 42;
const SENT_AT = "2026-12-18T10:12:00.000Z";
const FIELDS = [
  { key: "full_name", available: true }, { key: "email", available: true }, { key: "phone", available: false },
  { key: "resume", available: true }, { key: "note", available: true },
];
function consent(overrides: Record<string, unknown> = {}) {
  return {
    state: "awaiting_seeker_consent", companyName: "Acme", provider: "greenhouse", fields: FIELDS,
    approvedFields: [], seekerApprovedAt: null, seekerWithdrawnAt: null, sentAt: null, errorCode: null,
    ...overrides,
  };
}
function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, url: `https://skipwait.me${atsConsentPath(REQUEST_ID)}`, json: async () => body } as Response;
}
function fetchWith(...results: Array<Response | Error>) {
  const mock = vi.fn();
  for (const result of results) {
    if (result instanceof Error) mock.mockRejectedValueOnce(result);
    else mock.mockResolvedValueOnce(result);
  }
  vi.stubGlobal("fetch", mock);
  return mock;
}
function setOnline(value: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
  window.dispatchEvent(new Event(value ? "online" : "offline"));
}

beforeEach(() => {
  flag.enabled = true;
  auth.getToken.mockReset();
  auth.getToken.mockResolvedValue("test-token");
  setOnline(true);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); flag.enabled = true; setOnline(true); });

describe("AtsSubmitStatus switch and gates", () => {
  it("renders nothing and makes no request while the switch is off", () => {
    flag.enabled = false;
    const mock = fetchWith(jsonResponse(200, { consent: consent() }));
    const { container } = render(<AtsSubmitStatus requestId={REQUEST_ID} />);
    expect(container.firstChild).toBeNull();
    expect(mock).not.toHaveBeenCalled();
  });

  it.each(["not_connected", "unsupported_provider"])("renders nothing for state %s", async state => {
    fetchWith(jsonResponse(200, { consent: consent({ state, provider: state === "unsupported_provider" ? "lever" : null }) }));
    const { container } = render(<AtsSubmitStatus requestId={REQUEST_ID} />);
    await waitFor(() => expect(screen.queryByText("Checking ATS sharing…")).toBeNull());
    expect(container.querySelector('[data-testid="goal-button"]')).toBeNull();
    expect(container.textContent).not.toMatch(/Lever|ATS/i);
  });

  it("shows a retryable error when the read fails", async () => {
    const mock = fetchWith(jsonResponse(503, { error: "down" }), jsonResponse(200, { consent: consent() }));
    render(<AtsSubmitStatus requestId={REQUEST_ID} />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Your referrer can send your application into Acme's Greenhouse as their referral. You choose whether to share these fields.")).toBeTruthy();
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("shows the offline line and makes no request while offline", () => {
    setOnline(false);
    const mock = fetchWith(jsonResponse(200, { consent: consent() }));
    render(<AtsSubmitStatus requestId={REQUEST_ID} />);
    expect(screen.getByText("You’re offline. Reconnect to change ATS sharing.")).toBeTruthy();
    expect(mock).not.toHaveBeenCalled();
  });
});

describe("AtsSubmitStatus consent flow", () => {
  it("lists the exact available fields and approves them with one POST", async () => {
    const mock = fetchWith(
      jsonResponse(200, { consent: consent() }),
      jsonResponse(200, { consent: consent({ state: "consented", approvedFields: ["full_name", "email", "resume", "note"], seekerApprovedAt: SENT_AT }) }),
    );
    render(<AtsSubmitStatus requestId={REQUEST_ID} />);
    expect(await screen.findByText("Your referrer can send your application into Acme's Greenhouse as their referral. You choose whether to share these fields.")).toBeTruthy();
    expect(screen.getByText("These are the only fields that would be shared: Full name, Email address, Resume file, Your note to the referrer.")).toBeTruthy();
    expect(screen.queryByText(/Phone number/)).toBeNull();
    expect(screen.queryByText(/the company accepted/i)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Allow sending my application" }));
    expect(await screen.findByText("You allowed your referrer to send these fields to Acme’s Greenhouse: Full name, Email address, Resume file, Your note to the referrer.")).toBeTruthy();
    const post = mock.mock.calls.find(call => (call[1] as RequestInit | undefined)?.method === "POST");
    expect(post?.[0]).toBe(atsConsentPath(REQUEST_ID));
    expect(JSON.parse(String((post?.[1] as RequestInit).body))).toEqual({ approvedFields: ["full_name", "email", "resume", "note"] });
    expect(document.querySelector('[data-g-primary]')).toBeNull();
  });

  it("Not now shares nothing and makes no request", async () => {
    const mock = fetchWith(jsonResponse(200, { consent: consent() }));
    render(<AtsSubmitStatus requestId={REQUEST_ID} />);
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(screen.getByText("Not now. Nothing was shared. You can still allow sending before your referrer sends it.")).toBeTruthy();
    expect(mock.mock.calls.filter(call => (call[1] as RequestInit | undefined)?.method === "POST")).toHaveLength(0);
  });

  it("withdraws permission with one POST to the withdraw path", async () => {
    const mock = fetchWith(
      jsonResponse(200, { consent: consent({ state: "consented", approvedFields: ["full_name", "email"], seekerApprovedAt: SENT_AT }) }),
      jsonResponse(200, { consent: consent({ state: "withdrawn", approvedFields: ["full_name", "email"], seekerApprovedAt: SENT_AT, seekerWithdrawnAt: SENT_AT }) }),
    );
    render(<AtsSubmitStatus requestId={REQUEST_ID} />);
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw permission" }));
    expect(await screen.findByText("You withdrew your permission. Your fields won’t be sent to Acme’s Greenhouse.")).toBeTruthy();
    const post = mock.mock.calls.find(call => (call[1] as RequestInit | undefined)?.method === "POST");
    expect(post?.[0]).toBe(`${atsConsentPath(REQUEST_ID)}/withdraw`);
  });

  it("shows the sent status with the date and job link, never referrer account details", async () => {
    fetchWith(jsonResponse(200, { consent: consent({ state: "sent_to_ats", approvedFields: ["full_name", "email"], seekerApprovedAt: SENT_AT, sentAt: SENT_AT }) }));
    render(<AtsSubmitStatus requestId={REQUEST_ID} jobUrl="https://careers.acme.com/jobs/1" />);
    expect(await screen.findByText(/Your referrer sent your application to Acme's Greenhouse as their referral/)).toBeTruthy();
    const link = screen.getByRole("link", { name: "View the job posting" });
    expect(link.getAttribute("href")).toBe("https://careers.acme.com/jobs/1");
    expect(document.body.textContent).not.toMatch(/@|ATS account/i);
  });

  it("shows an honest closed state for a failed job and keeps the reported line distinct", async () => {
    fetchWith(jsonResponse(200, { consent: consent({ state: "failed", errorCode: "job_closed" }) }));
    render(<AtsSubmitStatus requestId={REQUEST_ID} />);
    expect(await screen.findByText("The job is no longer open, so your application couldn’t be sent into Acme’s Greenhouse.")).toBeTruthy();
    expect(screen.getByText(/Your referrer reported submitting your referral — not confirmed by Acme's system/)).toBeTruthy();
  });
});
