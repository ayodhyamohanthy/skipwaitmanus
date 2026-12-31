// @vitest-environment jsdom
// SHARE-ui: the sent drawer keeps Track as the primary commit and adds the secondary share action.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const share = vi.hoisted(() => ({ enabled: true }));
vi.mock("@shared/requestSharing", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/requestSharing")>();
  return { ...actual, get REQUEST_SHARING_ENABLED() { return share.enabled; } };
});
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ userId: 4106, getToken: async () => "test-token" }) }));
vi.mock("@/lib/flags", () => ({ get BYOR_LINK() { return true; } }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore/wipro", vi.fn()],
}));

import { AskDrawer, type AskDrawerProps, type AskSentView } from "./AskDrawer";

const sent: AskSentView = { company: "Wipro", detail: "It’s waiting for verified employees who join.", slots: null, trackHref: "/conversation/501", requestId: 501, roleTitle: "Product Designer", waitingForCoverage: true };
const props: AskDrawerProps = {
  open: true, onOpenChange: vi.fn(), company: null, context: null, signedIn: true, url: "", onUrlChange: vi.fn(), onUrlBlur: vi.fn(), hint: null, resume: null,
  onPickResume: vi.fn(), resumeError: "", reasons: ["", "", ""], onReasonChange: vi.fn(), reasonsError: "",
  work: { pieces: [], state: "ready", selected: [], limit: 3, notice: "", reload: vi.fn(), toggle: vi.fn() }, watch: null,
  cost: { line: "Uses 1 referral from your plan.", detail: "Nothing is used until a verified employee can see it.", blockedReason: null },
  topUp: null, sendLabel: "Send referral request", sendBusyLabel: "Sending your referral request…", sending: false, onSend: vi.fn(), onSaveDraft: null, draftState: "idle", error: null, sent, onAnother: vi.fn(),
};

const renderDrawer = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AskDrawer {...props} /></QueryClientProvider>);
afterEach(() => { cleanup(); share.enabled = true; });

describe("drawer sent state share action", () => {
  it("keeps Track primary and offers Share this request as a secondary action", () => {
    renderDrawer();
    const track = screen.getByRole("link", { name: "Track this referral" });
    expect(track.getAttribute("href")).toBe("/conversation/501");
    expect(track.className).toMatch(/bg-g-primary|variant/);
    const shareButton = screen.getByRole("button", { name: "Share this request" });
    expect(shareButton.className).not.toMatch(/bg-g-primary/);
  });

  it("renders no share action when sharing is off", () => {
    share.enabled = false;
    renderDrawer();
    expect(screen.getByRole("link", { name: "Track this referral" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Share this request" })).toBeNull();
  });
});
