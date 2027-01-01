// @vitest-environment jsdom
// SEEKER-request-inline-touch-targets (D-1422, D-1311, DEVICE_PRINCIPLES §1 rule 2): the
// seeker conversation's Thank <referrer>, Share proof and Report or block links are plain
// inline anchors under the 44x44 phone target rule, while the referrer conversation's twins
// already carry max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center (D-1311).
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SeekerConversation } from "./SeekerConversation";
import type { ThreadRequest } from "@/lib/threadApi";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: 4106, getToken: vi.fn().mockResolvedValue("test-token"), openSignIn: vi.fn() }),
  useUser: () => ({ user: { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/conversation/601", vi.fn()],
}));

const base: ThreadRequest = {
  id: 601,
  title: "Product Designer",
  pitch: "I have led two end-to-end redesigns.",
  candidateName: null,
  targetRoleUrl: "https://careers.acme.com/jobs/design",
  companyDomain: "acme.com",
  companyName: "Acme",
  companyInitials: "A",
  jobFunction: null,
  status: "pending",
  referrerId: null,
  referrerMessage: null,
  createdAt: "2026-09-01T08:00:00.000Z",
  attachments: [],
  attachmentCount: 0,
  queueStatus: null,
};

function renderConversation(request: ThreadRequest, extra: Record<string, unknown> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props = {
    request,
    failure: "",
    loading: false,
    onReload: vi.fn(),
    returnPath: "/requests",
    referrerLabel: "Your referrer",
    referrerName: null,
    messages: [],
    messageError: "",
    referenceId: null,
    canMessage: false,
    draft: "",
    setDraft: vi.fn(),
    sending: false,
    onSend: vi.fn(),
    onWithdraw: vi.fn().mockResolvedValue(undefined),
    onProgress: vi.fn().mockResolvedValue(undefined),
    onConfirmReferredEmail: vi.fn().mockResolvedValue(undefined),
    ...extra,
  };
  return render(<QueryClientProvider client={client}><SeekerConversation {...props} /></QueryClientProvider>);
}

const phoneBox = (link: HTMLElement) => (link.getAttribute("class") ?? "").split(/\s+/);
const expectPhoneBox = (link: HTMLElement) => {
  expect(phoneBox(link)).toEqual(expect.arrayContaining(["max-gdesk:inline-flex", "max-gdesk:min-h-11", "max-gdesk:items-center"]));
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ summary: { totalAvailable: 4 } }) })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("SEEKER-request-inline-touch-targets: seeker conversation links carry a 44px phone box", () => {
  it("gives Share proof and Report or block the phone box on an accepted request", async () => {
    renderConversation({ ...base, status: "approved", referrerId: 77 });
    const share = await screen.findByRole("link", { name: "Share proof" });
    const report = screen.getByRole("link", { name: "Report or block" });
    expectPhoneBox(share);
    expectPhoneBox(report);
    expect(share.getAttribute("href")).toBe("/referral-proof");
    expect(report.getAttribute("href")).toBe("/report?request=601");
  });

  it("gives Thank <referrer> the phone box on a hired request", async () => {
    renderConversation({ ...base, status: "closed", referrerId: 77 }, { canMessage: true, referrerName: "Maya Rao" });
    const thank = await screen.findByRole("link", { name: "Thank Maya" });
    expectPhoneBox(thank);
    expect(thank.getAttribute("href")).toBe("/landed?request=601");
  });

  it("gives the accepted conversation's Message field the 48px phone height (SEEKER-conversation-message-field)", async () => {
    renderConversation({ ...base, status: "approved", referrerId: 77 }, { canMessage: true });
    const field = await screen.findByLabelText("Message");
    expect(field.className).toContain("max-gdesk:h-12");
  });
});
