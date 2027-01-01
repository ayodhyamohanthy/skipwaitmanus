// @vitest-environment jsdom
// REFER-coverage-invite-sender (D-1004): the company-coverage invitation sheet shares the waiting
// request's own active code, states the D-473 reward terms truthfully, and renders nothing without a code.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { trackClarityEvent } from "@/lib/clarity";
import { CoverageInviteSheet, coverageInviteUrl } from "./CoverageInviteSheet";

vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));

const CODE = "code-201-abc+/=";
const ENCODED = encodeURIComponent(CODE);

afterEach(() => { cleanup(); Reflect.deleteProperty(navigator, "clipboard"); Reflect.deleteProperty(navigator, "share"); vi.clearAllMocks(); });

describe("CoverageInviteSheet (D-1004)", () => {
  it("builds the company-coverage link with the encoded code and the target company", () => {
    expect(coverageInviteUrl("https://skipwait.me", "acme.com", CODE)).toBe(`https://skipwait.me/referrer?company=acme.com&source=coverage&invite=${ENCODED}`);
  });

  it("renders nothing when the row has no code", () => {
    const { container } = render(<CoverageInviteSheet companyName="Acme" companyDomain="acme.com" coverageInviteCode={undefined} />);
    expect(container.textContent).toBe("");
    expect(screen.queryByRole("button", { name: /Invite a colleague/ })).toBeNull();
  });

  it("opens the sheet with the link, copy and the reward terms, never credit or cash wording", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<CoverageInviteSheet companyName="Acme" companyDomain="acme.com" coverageInviteCode={CODE} />);
    fireEvent.click(screen.getByRole("button", { name: "Invite a colleague at Acme" }));
    const dialog = await screen.findByRole("dialog");
    const link = screen.getByRole("textbox", { name: "Company invitation link" }) as HTMLInputElement;
    expect(link.value).toBe(`${window.location.origin}/referrer?company=acme.com&source=coverage&invite=${ENCODED}`);
    expect(dialog.textContent).toContain("Acme");
    expect(dialog.textContent).toContain("3 extra referral requests");
    expect(dialog.textContent).toContain("once per company");
    expect(dialog.textContent).toContain("3 companies a month");
    expect(dialog.textContent).toContain("90 days");
    expect(dialog.textContent).toContain("non-refundable");
    expect(dialog.textContent).toContain("never paid to refer");
    expect(dialog.textContent).not.toMatch(/\bcredit/i);
    expect(dialog.textContent).not.toMatch(/you and I each receive/i);
    expect(dialog.textContent).not.toMatch(/\bcash\b/i);
    expect(dialog.textContent).not.toMatch(/\bask\b/i);
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(link.value));
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("masks the invitation link from session replay", async () => {
    render(<CoverageInviteSheet companyName="Acme" companyDomain="acme.com" coverageInviteCode={CODE} />);
    fireEvent.click(screen.getByRole("button", { name: "Invite a colleague at Acme" }));
    const link = await screen.findByRole("textbox", { name: "Company invitation link" });
    expect(link.closest('[data-clarity-mask="true"]')).not.toBeNull();
  });

  it("announces the company invite sheet dialog state on its trigger (D-153, D-437)", async () => {
    render(<CoverageInviteSheet companyName="Acme" companyDomain="acme.com" coverageInviteCode={CODE} />);
    const trigger = screen.getByRole("button", { name: "Invite a colleague at Acme" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Close company invite sheet" }));
    await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
  });
});

// REFER-coverage-invite-funnel-events (D-3500): the company-coverage sheet emits its own funnel steps,
// only after the person's action succeeds, with no invite code, email or domain in any event.
describe("CoverageInviteSheet funnel events (REFER-coverage-invite-funnel-events)", () => {
  it("emits the opened event when the sheet is opened from its button", async () => {
    render(<CoverageInviteSheet companyName="Acme" companyDomain="acme.com" coverageInviteCode={CODE} />);
    expect(vi.mocked(trackClarityEvent)).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Invite a colleague at Acme" }));
    await screen.findByRole("dialog");
    expect(vi.mocked(trackClarityEvent).mock.calls).toEqual([["journey_coverage_invite_opened"]]);
  });

  it("emits the copied event only after the clipboard write resolves, with no identifier", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<CoverageInviteSheet companyName="Acme" companyDomain="acme.com" coverageInviteCode={CODE} />);
    fireEvent.click(screen.getByRole("button", { name: "Invite a colleague at Acme" }));
    fireEvent.click(await screen.findByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(vi.mocked(trackClarityEvent)).toHaveBeenCalledWith("journey_coverage_invite_copied"));
    expect(vi.mocked(trackClarityEvent).mock.calls).toEqual([["journey_coverage_invite_opened"], ["journey_coverage_invite_copied"]]);
    expect(JSON.stringify(vi.mocked(trackClarityEvent).mock.calls)).not.toContain("code-201");
    expect(JSON.stringify(vi.mocked(trackClarityEvent).mock.calls)).not.toContain("acme.com");
  });

  it("emits no copied event and keeps the existing error sentence when the clipboard write rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<CoverageInviteSheet companyName="Acme" companyDomain="acme.com" coverageInviteCode={CODE} />);
    fireEvent.click(screen.getByRole("button", { name: "Invite a colleague at Acme" }));
    fireEvent.click(await screen.findByRole("button", { name: "Copy link" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Copy isn’t available here. The link is still visible above so you can select it.");
    expect(vi.mocked(trackClarityEvent).mock.calls).toEqual([["journey_coverage_invite_opened"]]);
  });

  it("emits the shared event only after the native share resolves, with no identifier", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", { configurable: true, value: share });
    render(<CoverageInviteSheet companyName="Acme" companyDomain="acme.com" coverageInviteCode={CODE} />);
    fireEvent.click(screen.getByRole("button", { name: "Invite a colleague at Acme" }));
    fireEvent.click(await screen.findByRole("button", { name: "Share" }));
    await waitFor(() => expect(vi.mocked(trackClarityEvent)).toHaveBeenCalledWith("journey_coverage_invite_shared"));
    expect(vi.mocked(trackClarityEvent).mock.calls).toEqual([["journey_coverage_invite_opened"], ["journey_coverage_invite_shared"]]);
    expect(JSON.stringify(vi.mocked(trackClarityEvent).mock.calls)).not.toContain("code-201");
    expect(JSON.stringify(vi.mocked(trackClarityEvent).mock.calls)).not.toContain("acme.com");
  });

  it("emits no shared event when the native share is dismissed", async () => {
    const share = vi.fn().mockRejectedValue(new DOMException("cancelled", "AbortError"));
    Object.defineProperty(navigator, "share", { configurable: true, value: share });
    render(<CoverageInviteSheet companyName="Acme" companyDomain="acme.com" coverageInviteCode={CODE} />);
    fireEvent.click(screen.getByRole("button", { name: "Invite a colleague at Acme" }));
    fireEvent.click(await screen.findByRole("button", { name: "Share" }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(vi.mocked(trackClarityEvent).mock.calls).toEqual([["journey_coverage_invite_opened"]]);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
