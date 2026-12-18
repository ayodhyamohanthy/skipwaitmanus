// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildReferralPacket } from "@shared/referralPacket";
import { PortalKit } from "./PortalKit";

const packet = buildReferralPacket({
  id: 601, status: "approved", referrerId: 77, candidateName: "Avery Lee",
  targetRoleUrl: "https://careers.example.com/jobs/1", pitch: "I build reliable systems.", vouchBasis: "known_work",
  attachments: [{ id: 9, fileName: "Avery_CV.pdf", url: "/api/documents/9" }],
}, 77);
const withEmail = { fields: [
  { key: "name", label: "Full name", value: "Avery Lee" },
  { key: "email", label: "Email", value: "avery@example.org" },
] };
afterEach(cleanup);

describe("REFER-portal-kit block (D-556)", () => {
  it("copies every packet field as one block, in form order, through the packet's own announcer", () => {
    const onCopy = vi.fn();
    render(<PortalKit packet={packet} canMessage onCopy={onCopy} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy all details" }));
    expect(onCopy).toHaveBeenCalledWith(
      "Full name: Avery Lee\nJob link: https://careers.example.com/jobs/1\nHow do you know this person? I know their work.\nSeeker’s reasons: I build reliable systems.",
      "All details copied.", "journey_portal_kit_copied",
    );
    expect(screen.getByText("One block, ready to paste into a referral email or a form with one box.")).toBeTruthy();
  });

  it("says plainly that the email is not in this request, and where to ask for it", () => {
    const { rerender } = render(<PortalKit packet={packet} canMessage onCopy={vi.fn()} />);
    expect(screen.getByText("Most referral forms also ask for their email. It isn’t in this request, so ask them for it in the messages below.")).toBeTruthy();
    rerender(<PortalKit packet={packet} canMessage={false} onCopy={vi.fn()} />);
    expect(screen.getByText("Most referral forms also ask for their email. It isn’t in this request.")).toBeTruthy();
    expect(screen.queryByText(/messages below/)).toBeNull();
  });

  it("drops the email line once the seeker has shared one", () => {
    render(<PortalKit packet={withEmail} canMessage onCopy={vi.fn()} />);
    expect(screen.queryByText(/ask for their email/)).toBeNull();
    expect(screen.getByRole("button", { name: "Copy all details" })).toBeTruthy();
  });

  it("offers no copy-all for a single field, where it would repeat that field's own copy", () => {
    const nameOnly = buildReferralPacket({
      id: 601, status: "approved", referrerId: 77, candidateName: "Avery Lee", targetRoleUrl: null, pitch: null,
      attachments: [{ id: 9, fileName: "Avery_CV.pdf", url: "/api/documents/9" }],
    }, 77);
    render(<PortalKit packet={nameOnly} canMessage onCopy={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Copy all details" })).toBeNull();
    expect(screen.getByText(/ask for their email/)).toBeTruthy();
  });

  it("adds no list item, no primary action and nothing at all without an authorized packet", () => {
    const { container, rerender } = render(<PortalKit packet={packet} canMessage onCopy={vi.fn()} />);
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(0);
    rerender(<PortalKit packet={null} canMessage onCopy={vi.fn()} />);
    expect(container.innerHTML).toBe("");
  });
});
