// @vitest-environment jsdom
// D-429 (3) / packet B1: the explore drawer's sent state mounts the invite offer for a waiting request
// and stays quiet once the request reached employees.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskDrawer, type AskDrawerProps, type AskSentView } from "./AskDrawer";

vi.mock("@/_core/auth", () => ({ useAuth: () => ({ getToken: async () => "test-token" }) }));
vi.mock("@/lib/flags", () => ({ get BYOR_LINK() { return true; } }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore/wipro", vi.fn()],
}));
vi.mock("@/components/requests/askInviteApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/components/requests/askInviteApi")>(),
  createAskInvite: vi.fn(),
  revokeAskInvite: vi.fn(),
}));

const sent = (overrides: Partial<AskSentView> = {}): AskSentView => ({
  company: "Wipro",
  detail: "It’s waiting for verified employees who join.",
  slots: null,
  trackHref: "/conversation/501",
  requestId: 501,
  roleTitle: "Product Designer",
  waitingForCoverage: true,
  ...overrides,
});

function props(sentView: AskSentView): AskDrawerProps {
  return {
    open: true,
    onOpenChange: vi.fn(),
    company: null,
    context: null,
    signedIn: true,
    url: "",
    onUrlChange: vi.fn(),
    onUrlBlur: vi.fn(),
    hint: null,
    resume: null,
    onPickResume: vi.fn(),
    resumeError: "",
    reasons: ["", "", ""],
    onReasonChange: vi.fn(),
    reasonsError: "",
    work: { pieces: [], state: "ready", selected: [], limit: 3, notice: "", reload: vi.fn(), toggle: vi.fn() },
    watch: null,
    cost: { line: "Uses 1 referral from your plan.", detail: "Nothing is used until a verified employee can see it.", blockedReason: null },
    topUp: null,
    sendLabel: "Send referral request",
    sendBusyLabel: "Sending your referral request…",
    sending: false,
    onSend: vi.fn(),
    onSaveDraft: null,
    draftState: "idle",
    error: null,
    sent: sentView,
    onAnother: vi.fn(),
  };
}

function renderDrawer(sentView: AskSentView) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><AskDrawer {...props(sentView)} /></QueryClientProvider>);
}

afterEach(() => cleanup());

describe("drawer sent state invite offer (D-429 (3))", () => {
  it("offers the private link on a waiting request and says it was saved, not sent", () => {
    renderDrawer(sent());
    // D-439/D-153: no employee can see a waiting request yet, so the drawer uses the /ask saved wording.
    expect(screen.getByRole("heading", { name: "Referral request saved" })).toBeTruthy();
    expect(screen.getByText("Referral request saved for Wipro.")).toBeTruthy();
    expect(screen.queryByText(/Referral request sent/)).toBeNull();
    expect(screen.getByText("Know someone at this company? Send them your private link.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Invite someone you know" })).toBeTruthy();
  });

  it("offers the company-coverage invitation beside the private link when the waiting request carries its code", async () => {
    renderDrawer(sent({ companyDomain: "wipro.com", coverageInviteCode: "cov code/501" }));
    expect(screen.getByRole("button", { name: "Invite someone you know" })).toBeTruthy();
    expect(screen.getByText(/A company invitation reaches any verified employee at Wipro/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Invite a colleague at Wipro" }));
    const dialog = await screen.findByRole("dialog");
    const link = screen.getByRole("textbox", { name: "Company invitation link" }) as HTMLInputElement;
    expect(link.value).toBe(`${window.location.origin}/referrer?company=wipro.com&source=coverage&invite=${encodeURIComponent("cov code/501")}`);
    expect(dialog.textContent).toContain("3 extra referral requests");
    expect(dialog.textContent).toContain("90 days");
    expect(dialog.textContent).toContain("never paid to refer");
  });

  it("shows no company-coverage action when the waiting request carries no code", () => {
    renderDrawer(sent());
    expect(screen.getByRole("button", { name: "Invite someone you know" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Invite a colleague/ })).toBeNull();
    expect(screen.queryByText(/A company invitation reaches/)).toBeNull();
  });

  it("shows no offer once the request reached employees", () => {
    renderDrawer(sent({ waitingForCoverage: false }));
    expect(screen.getByRole("heading", { name: "Referral request sent" })).toBeTruthy();
    expect(screen.getByText("Referral request sent to Wipro.")).toBeTruthy();
    expect(screen.queryByText(/Referral request saved/)).toBeNull();
    expect(screen.queryByText(/Send them your private link/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Invite someone you know" })).toBeNull();
  });

  it("shows neither invite action for a covered request even if a code were present", () => {
    renderDrawer(sent({ waitingForCoverage: false, companyDomain: "wipro.com", coverageInviteCode: "cov code/501" }));
    expect(screen.queryByRole("button", { name: "Invite someone you know" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Invite a colleague/ })).toBeNull();
  });
});
