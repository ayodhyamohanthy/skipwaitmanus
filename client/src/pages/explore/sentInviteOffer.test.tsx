// @vitest-environment jsdom
// D-429 (3) / packet B1: the sent screen of a waiting request offers the private invite link.
// The offer appears only while the request waits for its first verified employee (a delivered request
// already has someone to decide) and only while BYOR_LINK is on; the copy uses referral words and the
// weekly cap is said in plain words.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SentInviteOffer } from "./SentInviteOffer";
import type { AskSentView } from "./AskDrawer";

const { auth, flags, invites } = vi.hoisted(() => ({
  auth: { getToken: vi.fn(async () => "test-token") },
  flags: { byor: true },
  invites: { create: vi.fn() },
}));

vi.mock("@/_core/auth", () => ({ useAuth: () => ({ getToken: auth.getToken }) }));
vi.mock("@/lib/flags", () => ({ get BYOR_LINK() { return flags.byor; } }));
vi.mock("@/components/requests/askInviteApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/components/requests/askInviteApi")>(),
  createAskInvite: (...args: unknown[]) => invites.create(...args),
  revokeAskInvite: vi.fn(),
}));

const sentView = (overrides: Partial<AskSentView> = {}): AskSentView => ({
  company: "Wipro",
  detail: "It’s waiting for verified employees who join.",
  slots: null,
  trackHref: "/conversation/501",
  requestId: 501,
  roleTitle: "Product Designer",
  waitingForCoverage: true,
  ...overrides,
});

function renderOffer(sent: AskSentView) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><SentInviteOffer sent={sent} /></QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  flags.byor = true;
  invites.create.mockReset();
});

describe("sent-screen invite offer (D-429 (3))", () => {
  it("offers the private link on a request that waits for its first verified employee", () => {
    renderOffer(sentView());
    expect(screen.getByTestId("sent-invite-offer")).toBeTruthy();
    expect(screen.getByText("Know someone at this company? Send them your private link.")).toBeTruthy();
    expect(screen.getByText(/verified work email at Wipro/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Invite someone you know" })).toBeTruthy();
  });

  it("shows no offer once the request reached employees", () => {
    renderOffer(sentView({ waitingForCoverage: false }));
    expect(screen.queryByTestId("sent-invite-offer")).toBeNull();
    expect(screen.queryByRole("button", { name: "Invite someone you know" })).toBeNull();
  });

  it("renders nothing when the BYOR link switch is off", () => {
    flags.byor = false;
    renderOffer(sentView());
    expect(screen.queryByTestId("sent-invite-offer")).toBeNull();
    expect(screen.queryByRole("button", { name: "Invite someone you know" })).toBeNull();
  });

  it("keeps the sheet's referral words and hides the seeker's name and files until acceptance", () => {
    renderOffer(sentView());
    fireEvent.click(screen.getByRole("button", { name: "Invite someone you know" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toMatch(/referral request/i);
    expect(dialog.textContent).not.toMatch(/\bask\b/i);
    expect(dialog.textContent).toMatch(/name and files stay hidden until the insider accepts/);
  });

  it("says the weekly link cap in plain words when the server refuses", async () => {
    const { AskInviteApiError } = await import("@/components/requests/askInviteApi");
    invites.create.mockRejectedValue(new AskInviteApiError(429, "weekly_link_cap"));
    renderOffer(sentView());
    fireEvent.click(screen.getByRole("button", { name: "Invite someone you know" }));
    fireEvent.click(screen.getByRole("button", { name: "Create one-time link" }));
    expect(await screen.findByText(/You’ve reached the weekly invite-link limit/)).toBeTruthy();
    expect(screen.getByText(/Try again after a link leaves the seven-day window/)).toBeTruthy();
  });
});
