// @vitest-environment jsdom
// REFER-coverage-invite-sender (D-1004): the company-coverage invitation sheet shares the waiting
// request's own active code, states the D-473 reward terms truthfully, and renders nothing without a code.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoverageInviteSheet, coverageInviteUrl } from "./CoverageInviteSheet";

const CODE = "code-201-abc+/=";
const ENCODED = encodeURIComponent(CODE);

afterEach(() => { cleanup(); Reflect.deleteProperty(navigator, "clipboard"); });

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
