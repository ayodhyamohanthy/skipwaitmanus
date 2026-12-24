// @vitest-environment jsdom
// ATS-EMPLOYER-ui (D-179, D-553 (3b)): referrer send card tests.
// With the switch off nothing renders and nothing is fetched. With it on the card
// shows the server's truth label and exact-fields preview, sends once, and keeps
// the reported-by-you fallback distinct from a sent-to-ATS acknowledgement.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { atsEmployerTruthLabels, type AtsEmployerTruthLabel } from "@shared/atsEmployerSubmit";

const flag = vi.hoisted(() => ({ enabled: true }));
const auth = vi.hoisted(() => ({ getToken: vi.fn() }));
vi.mock("@shared/atsEmployerSubmit", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/atsEmployerSubmit")>();
  return { ...actual, get ATS_EMPLOYER_SUBMIT_ENABLED() { return flag.enabled; } };
});
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ getToken: auth.getToken }) }));

import { AtsSubmitCard, atsSubmitPath } from "./AtsSubmitCard";

const REQUEST_ID = 42;
const COMPANY = "Acme";
const SENT_AT = "2026-12-18T10:12:00.000Z";
const PREVIEW = { fullName: "Asha Rao", email: "asha@example.test", phone: "+91 90000 00000", resumeFileName: "asha-rao.pdf", note: "I led billing systems." };

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, url: `https://skipwait.me${atsSubmitPath(REQUEST_ID)}`, json: async () => body } as Response;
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
function submitBody(label: AtsEmployerTruthLabel, preview: typeof PREVIEW | null = null) {
  return { submit: { label, copy: atsEmployerTruthLabels(label), provider: "provider" in label ? label.provider : null, preview, receipt: null } };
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

describe("AtsSubmitCard switch and loading", () => {
  it("renders nothing and makes no request while the switch is off", () => {
    flag.enabled = false;
    const mock = fetchWith(jsonResponse(200, submitBody({ state: "not_connected", companyName: COMPANY })));
    const { container } = render(<AtsSubmitCard requestId={REQUEST_ID} />);
    expect(container.firstChild).toBeNull();
    expect(mock).not.toHaveBeenCalled();
    expect(auth.getToken).not.toHaveBeenCalled();
  });

  it("shows loading, then a retryable error when the read fails", async () => {
    const mock = fetchWith(jsonResponse(500, { error: "down" }), jsonResponse(200, submitBody({ state: "not_connected", companyName: COMPANY })));
    render(<AtsSubmitCard requestId={REQUEST_ID} />);
    expect(screen.getByText("Checking ATS referral…")).toBeTruthy();
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Acme has not connected an ATS here yet.")).toBeTruthy();
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("shows the offline line and makes no request while offline", () => {
    setOnline(false);
    const mock = fetchWith(jsonResponse(200, submitBody({ state: "not_connected", companyName: COMPANY })));
    render(<AtsSubmitCard requestId={REQUEST_ID} />);
    expect(screen.getByText("You’re offline. Reconnect to send this referral.")).toBeTruthy();
    expect(mock).not.toHaveBeenCalled();
  });
});

describe("AtsSubmitCard truth labels and send", () => {
  it.each([
    [{ state: "not_connected" as const, companyName: COMPANY }, "Acme has not connected an ATS here yet."],
    [{ state: "unsupported_provider" as const, companyName: COMPANY, provider: "lever" as const }, "Acme's Lever connection cannot record an attributed referral. Mark it as referred yourself and apply through Acme's careers site."],
    [{ state: "referrer_not_matched" as const, companyName: COMPANY, provider: "ashby" as const }, "We couldn't confirm your employee record at Acme in Ashby. Mark it as referred yourself and apply through Acme's careers site."],
    [{ state: "awaiting_seeker_consent" as const, companyName: COMPANY, provider: "greenhouse" as const }, "Waiting for the seeker to allow sharing their application with Acme's Greenhouse."],
    [{ state: "reconcile_pending" as const, companyName: COMPANY, provider: "greenhouse" as const }, "We're checking this submission with Greenhouse."],
  ])("renders the closed copy for %j", async (label, expected) => {
    fetchWith(jsonResponse(200, submitBody(label)));
    render(<AtsSubmitCard requestId={REQUEST_ID} />);
    expect(await screen.findByText(expected)).toBeTruthy();
    if (["not_connected", "unsupported_provider", "referrer_not_matched"].includes(label.state)) {
      expect(screen.getByText(/Reported by you — not confirmed by Acme's system/)).toBeTruthy();
    }
    expect(screen.queryByText(/the company accepted|you were referred/i)).toBeNull();
  });

  it("shows the exact-fields preview and sends once to the provider", async () => {
    const ready: AtsEmployerTruthLabel = { state: "ready_to_send", companyName: COMPANY, provider: "greenhouse", seekerFirstName: "Asha" };
    const mock = fetchWith(
      jsonResponse(200, submitBody(ready, PREVIEW)),
      jsonResponse(200, { receipt: { state: "sent", provider: "greenhouse", sentAt: SENT_AT, providerReference: "APP-77", errorCode: null } }),
    );
    render(<AtsSubmitCard requestId={REQUEST_ID} />);
    expect(await screen.findByText("Send Asha to Acme's Greenhouse as your referral")).toBeTruthy();
    expect(screen.getByText("Asha Rao")).toBeTruthy();
    expect(screen.getByText("asha@example.test")).toBeTruthy();
    expect(screen.getByText("+91 90000 00000")).toBeTruthy();
    expect(screen.getByText("asha-rao.pdf")).toBeTruthy();
    expect(screen.getByText("I led billing systems.")).toBeTruthy();
    expect(screen.getByText(/Sent under Acme’s own Greenhouse connection/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Send referral to Greenhouse" }));
    expect(await screen.findByText(/Sent to Acme's Greenhouse as your referral/)).toBeTruthy();
    expect(screen.getByText("Reference APP-77")).toBeTruthy();
    const post = mock.mock.calls.find(call => (call[1] as RequestInit | undefined)?.method === "POST");
    expect(post?.[0]).toBe(atsSubmitPath(REQUEST_ID));
    expect(post?.[1]).toEqual(expect.objectContaining({ method: "POST", credentials: "include", cache: "no-store", body: "{}" }));
    expect(mock.mock.calls.filter(call => (call[1] as RequestInit | undefined)?.method === "POST")).toHaveLength(1);
  });

  it("shows the closed error copy after a refused send and keeps the reported fallback", async () => {
    const ready: AtsEmployerTruthLabel = { state: "ready_to_send", companyName: COMPANY, provider: "ashby", seekerFirstName: "Asha" };
    fetchWith(
      jsonResponse(200, submitBody(ready, PREVIEW)),
      jsonResponse(409, { error: "The ATS didn't accept this referral: the job is no longer open.", code: "job_closed" }),
    );
    render(<AtsSubmitCard requestId={REQUEST_ID} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send referral to Ashby" }));
    expect(await screen.findByText("Ashby didn't accept this referral: the job is no longer open.")).toBeTruthy();
    expect(screen.getByText(/Reported by you — not confirmed by Acme's system/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send referral to Ashby" })).toBeNull();
  });
});
