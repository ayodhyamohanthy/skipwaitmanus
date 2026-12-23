// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReferralPacket } from "./ReferralPacket";
import { buildReferralPacket } from "@shared/referralPacket";

const track = vi.hoisted(() => vi.fn());
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: track }));
const packet = buildReferralPacket({
  id: 601, status: "approved", referrerId: 77, candidateName: "Avery Lee",
  targetRoleUrl: "https://careers.example.com/jobs/1", pitch: "I build reliable systems.",
  attachments: [{ id: 9, fileName: "Avery_CV.pdf", url: "/api/documents/9" }],
}, 77);
const writeText = vi.fn<(value: string) => Promise<void>>();

beforeEach(() => {
  track.mockReset();
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(cleanup);

describe("referral packet controls", () => {
  it("offers the referrer's own honest answer to the form's relationship question, copyable like every field", async () => {
    const answered = buildReferralPacket({
      id: 601, status: "approved", referrerId: 77, candidateName: "Avery Lee", targetRoleUrl: null, pitch: null, vouchBasis: "profile_match",
      attachments: [{ id: 9, fileName: "Avery_CV.pdf", url: "/api/documents/9" }],
    }, 77);
    render(<ReferralPacket packet={answered} />);
    expect(screen.getByText("How do you know this person?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy how do you know this person?" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Profile match: I haven’t worked with them."));
  });

  it("has labelled copy controls, selectable values and just one authorized résumé link", () => {
    render(<ReferralPacket packet={packet} />);
    expect(screen.getByRole("heading", { name: "Referral packet" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy full name" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy job link" })).toBeTruthy();
    expect(screen.getByText("Avery Lee").className).toContain("select-text");
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByRole("link", { name: /Download résumé/ }).getAttribute("href")).toBe("/api/documents/9");
    expect(screen.queryByText(/Email|Phone|LinkedIn|Job ID/)).toBeNull();
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(0);
  });

  it("announces repeated successful copies without sending values to analytics", async () => {
    render(<ReferralPacket packet={packet} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy full name" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Full name copied."));
    expect(writeText).toHaveBeenCalledWith("Avery Lee");
    fireEvent.click(screen.getByRole("button", { name: "Copy full name" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(track.mock.calls).toEqual([["journey_referral_packet_copied"], ["journey_referral_packet_copied"]]);
  });

  it("recovers from clipboard refusal with selectable text and no success event", async () => {
    writeText.mockRejectedValueOnce(new Error("private clipboard payload"));
    render(<ReferralPacket packet={packet} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy full name" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Select the text and copy it manually"));
    expect(screen.getByText("Avery Lee")).toBeTruthy();
    expect(screen.queryByText(/private clipboard payload/)).toBeNull();
    expect(track).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Copy full name" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Full name copied."));
  });

  it("handles a browser without clipboard access", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    render(<ReferralPacket packet={packet} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy job link" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Select the text"));
    expect(track).not.toHaveBeenCalled();
  });

  it("renders nothing when the privacy gate suppresses the packet", () => {
    const { container, rerender } = render(<ReferralPacket packet={packet} />);
    rerender(<ReferralPacket packet={null} />);
    expect(container.innerHTML).toBe("");
  });

  it("offers the drafted endorsement note for the referrer to edit and copy (REFER-endorsement-draft)", async () => {
    render(<ReferralPacket packet={packet} />);
    const note = screen.getByRole("textbox", { name: "Your endorsement note" }) as HTMLTextAreaElement;
    expect(note.value).toContain("I’m referring Avery Lee for the role they shared (https://careers.example.com/jobs/1).");
    expect(note.value).toContain("In their words:\nI build reliable systems.");
    expect(note.value).toContain("Their résumé: Avery_CV.pdf.");
    fireEvent.change(note, { target: { value: "My own note about Avery." } });
    expect(note.value).toBe("My own note about Avery.");
    fireEvent.click(screen.getByRole("button", { name: "Copy endorsement note" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("My own note about Avery."));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Endorsement note copied."));
    expect(track).toHaveBeenCalledWith("journey_endorsement_draft_copied");
  });

  it("recovers from an endorsement-note clipboard refusal without a success event", async () => {
    writeText.mockRejectedValueOnce(new Error("private clipboard payload"));
    render(<ReferralPacket packet={packet} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy endorsement note" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Select the text and copy it manually"));
    expect(screen.getByRole("textbox", { name: "Your endorsement note" })).toBeTruthy();
    expect(screen.queryByText(/private clipboard payload/)).toBeNull();
    expect(track).not.toHaveBeenCalled();
  });

  it("does not offer an endorsement note when the packet has neither reasons nor a résumé", () => {
    const bare = buildReferralPacket({
      id: 601, status: "approved", referrerId: 77, candidateName: "Avery Lee", targetRoleUrl: null, pitch: null,
      attachments: [{ id: 9, fileName: "notes.txt", url: "/api/documents/9" }],
    }, 77);
    render(<ReferralPacket packet={bare} />);
    expect(screen.getByRole("heading", { name: "Referral packet" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Your endorsement note" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy endorsement note" })).toBeNull();
  });

  it("copies every field as one block through the one status region (REFER-portal-kit, D-556)", async () => {
    render(<ReferralPacket packet={packet} canMessage />);
    fireEvent.click(screen.getByRole("button", { name: "Copy all details" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Full name: Avery Lee\nJob link: https://careers.example.com/jobs/1\nSeeker’s reasons: I build reliable systems."));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("All details copied."));
    expect(track.mock.calls).toEqual([["journey_portal_kit_copied"]]);
    expect(screen.getByText(/ask them for it in the messages below/)).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("recovers from a refused copy-all with no success event", async () => {
    writeText.mockRejectedValueOnce(new Error("private clipboard payload"));
    render(<ReferralPacket packet={packet} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy all details" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Select the text and copy it manually"));
    expect(screen.queryByText(/messages below/)).toBeNull();
    expect(track).not.toHaveBeenCalled();
  });

  it("keeps a pending clipboard completion from bringing back a hidden packet", async () => {
    let finish: () => void = () => {};
    writeText.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    const { container, rerender } = render(<ReferralPacket packet={packet} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy full name" }));
    rerender(<ReferralPacket packet={null} />);
    finish();
    await waitFor(() => expect(container.innerHTML).toBe(""));
  });
});
