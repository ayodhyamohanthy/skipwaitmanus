// @vitest-environment jsdom
// ATS-CONFIRM-backend-ui (D-179, D-475 feature 5): truthful ATS receipt badge tests.
// ATS_RECEIPT_PROOF_ENABLED = true (shared/atsReferralProof.ts:7; ATS-CONFIRM-release, row 0911, is done); with it off nothing renders and nothing is fetched.
// Reported provenance renders only after actual reported submission; confirmed provenance renders only
// from the strict digest-free status; only the seeker may upload the original .eml in memory.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ATS_REFERRAL_PROOF_COPY } from "@shared/atsReferralProof";

const flag = vi.hoisted(() => ({ enabled: true }));
const auth = vi.hoisted(() => ({ getToken: vi.fn() }));
vi.mock("@shared/atsReferralProof", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/atsReferralProof")>();
  return { ...actual, get ATS_RECEIPT_PROOF_ENABLED() { return flag.enabled; } };
});
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ getToken: auth.getToken }) }));

import { ATS_RECEIPT_MAX_BYTES, AtsProofBadge, atsProofPath } from "./AtsProofBadge";

const REQUEST_ID = 42;
const REPORTED = { state: "reported_by_referrer" as const };
const CONFIRMED = { state: "confirmed_from_ats_receipt" as const, provider: "greenhouse" as const, headerTimestamp: "2026-12-06T10:30:00.000Z" };
const DIGEST = "a".repeat(64);

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, url: `https://skipwait.me${atsProofPath(REQUEST_ID)}`, json: async () => body } as Response;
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
function renderBadge(viewer: "seeker" | "referrer" = "seeker", reported = true) {
  return render(<AtsProofBadge requestId={REQUEST_ID} viewer={viewer} reported={reported} />);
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
  if (typeof File !== "undefined" && typeof File.prototype.arrayBuffer !== "function") {
    Object.defineProperty(File.prototype, "arrayBuffer", { configurable: true, value: async function arrayBuffer(this: File) {
      return new TextEncoder().encode(await this.text()).buffer;
    } });
  }
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); flag.enabled = true; setOnline(true); });

describe("AtsProofBadge switch and reported gate", () => {
  it("renders nothing and makes no request while the switch is off", () => {
    flag.enabled = false;
    const mock = fetchWith(jsonResponse(200, REPORTED));
    const { container } = renderBadge();
    expect(container.firstChild).toBeNull();
    expect(mock).not.toHaveBeenCalled();
    expect(auth.getToken).not.toHaveBeenCalled();
  });

  it("renders nothing and makes no request before actual reported submission", () => {
    const mock = fetchWith(jsonResponse(200, REPORTED));
    const { container } = renderBadge("seeker", false);
    expect(container.firstChild).toBeNull();
    expect(mock).not.toHaveBeenCalled();
  });

  it("shows the loading state, then the truthful reported copy without a digest", async () => {
    const mock = fetchWith(jsonResponse(200, REPORTED));
    renderBadge();
    expect(screen.getByText("Checking ATS receipt…")).toBeTruthy();
    expect(await screen.findByText(ATS_REFERRAL_PROOF_COPY.reported_by_referrer)).toBeTruthy();
    expect(mock).toHaveBeenCalledWith(atsProofPath(REQUEST_ID), expect.objectContaining({ credentials: "include", cache: "no-store" }));
    expect(screen.queryByText(ATS_REFERRAL_PROOF_COPY.confirmed_from_ats_receipt)).toBeNull();
  });

  it("shows confirmed copy for both participants and hides the upload control from the referrer", async () => {
    fetchWith(jsonResponse(200, CONFIRMED));
    const { container } = renderBadge("referrer");
    expect(await screen.findByText(ATS_REFERRAL_PROOF_COPY.confirmed_from_ats_receipt)).toBeTruthy();
    expect(screen.queryByLabelText("Add your ATS receipt email (optional)")).toBeNull();
    expect(container.textContent).not.toContain(DIGEST);
    expect(container.textContent).not.toMatch(/candidate@|employee@/);
  });

  it("shows a retry state when the status read fails and recovers on retry", async () => {
    fetchWith(new Error("offline"), jsonResponse(200, REPORTED));
    renderBadge();
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(ATS_REFERRAL_PROOF_COPY.reported_by_referrer)).toBeTruthy();
  });

  it("hides stale status while offline and refetches after reconnect", async () => {
    const mock = fetchWith(jsonResponse(200, REPORTED), jsonResponse(200, CONFIRMED));
    renderBadge();
    expect(await screen.findByText(ATS_REFERRAL_PROOF_COPY.reported_by_referrer)).toBeTruthy();
    setOnline(false);
    expect(await screen.findByText(/You’re offline/)).toBeTruthy();
    expect(screen.queryByText(ATS_REFERRAL_PROOF_COPY.reported_by_referrer)).toBeNull();
    setOnline(true);
    expect(await screen.findByText(ATS_REFERRAL_PROOF_COPY.confirmed_from_ats_receipt)).toBeTruthy();
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("rejects a malformed status payload instead of showing a fabricated badge", async () => {
    fetchWith(jsonResponse(200, { ...CONFIRMED, messageIdDigest: DIGEST }));
    renderBadge();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText(ATS_REFERRAL_PROOF_COPY.confirmed_from_ats_receipt)).toBeNull();
  });
});

describe("AtsProofBadge optional seeker upload", () => {
  it("uploads the original receipt bytes and switches to confirmed provenance", async () => {
    const mock = fetchWith(jsonResponse(200, REPORTED), jsonResponse(200, CONFIRMED));
    renderBadge("seeker");
    expect(await screen.findByText(ATS_REFERRAL_PROOF_COPY.reported_by_referrer)).toBeTruthy();
    const input = screen.getByLabelText("Add your ATS receipt email (optional)") as HTMLInputElement;
    const file = new File(["From: no-reply@greenhouse.io\r\n\r\nbody"], "receipt.eml", { type: "message/rfc822" });
    fireEvent.change(input, { target: { files: [file] } });
    const button = screen.getByRole("button", { name: "Check receipt" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button);
    expect(await screen.findByText(ATS_REFERRAL_PROOF_COPY.confirmed_from_ats_receipt)).toBeTruthy();
    const post = mock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST");
    expect(post?.[0]).toBe(atsProofPath(REQUEST_ID));
    expect((post?.[1] as RequestInit).headers).toMatchObject({ "Content-Type": "message/rfc822", Authorization: "Bearer test-token" });
    expect((post?.[1] as RequestInit).body).toBeInstanceOf(ArrayBuffer);
  });

  it("keeps reported provenance and shows a closed message when the receipt is refused", async () => {
    fetchWith(jsonResponse(200, REPORTED), jsonResponse(422, { verified: false, reason: "company_mismatch" }));
    renderBadge("seeker");
    expect(await screen.findByText(ATS_REFERRAL_PROOF_COPY.reported_by_referrer)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Add your ATS receipt email (optional)"), { target: { files: [new File(["raw"], "receipt.eml", { type: "message/rfc822" })] } });
    fireEvent.click(screen.getByRole("button", { name: "Check receipt" }));
    expect(await screen.findByText("We couldn’t confirm this receipt. Your referral stays reported by your referrer.")).toBeTruthy();
    expect(screen.getByText(ATS_REFERRAL_PROOF_COPY.reported_by_referrer)).toBeTruthy();
    expect(screen.queryByText(ATS_REFERRAL_PROOF_COPY.confirmed_from_ats_receipt)).toBeNull();
  });

  it("refuses an over-limit file before any network call", async () => {
    const mock = fetchWith(jsonResponse(200, REPORTED));
    renderBadge("seeker");
    expect(await screen.findByText(ATS_REFERRAL_PROOF_COPY.reported_by_referrer)).toBeTruthy();
    const big = new File([new Uint8Array(ATS_RECEIPT_MAX_BYTES + 1)], "big.eml", { type: "message/rfc822" });
    fireEvent.change(screen.getByLabelText("Add your ATS receipt email (optional)"), { target: { files: [big] } });
    expect(screen.getByRole("button", { name: "Check receipt" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/too large/)).toBeTruthy();
    await waitFor(() => expect(mock).toHaveBeenCalledTimes(1));
  });
});
