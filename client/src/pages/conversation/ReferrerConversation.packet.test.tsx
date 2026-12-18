// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReferrerConversation, type ReferrerConversationProps } from "./ReferrerConversation";

const state = vi.hoisted(() => ({ enabled: true, online: true }));
vi.mock("@shared/referralPacket", async () => ({
  ...await vi.importActual<typeof import("@shared/referralPacket")>("@shared/referralPacket"),
  get REFERRAL_PACKET_ENABLED() { return state.enabled; },
}));
vi.mock("@/components/goal", async () => ({
  ...await vi.importActual<typeof import("@/components/goal")>("@/components/goal"),
  GoalAppShell: ({ children }: { children: React.ReactNode }) => <main className="g-scope">{children}</main>,
  useOnlineStatus: () => state.online,
}));
const careers = vi.fn();
vi.mock("@/pages/explore/CareersPageLink", () => ({ CareersPageLink: () => { careers(); return null; } }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: false, userId: null, getToken: async () => null, openSignIn: vi.fn() }),
  useUser: () => ({ user: null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("wouter", () => ({ Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));

const request: NonNullable<ReferrerConversationProps["request"]> = {
  id: 601, title: "Platform Engineer", pitch: "I build reliable systems.", candidateName: "Avery Lee",
  targetRoleUrl: "https://careers.example.com/jobs/1", companyDomain: "example.com", companyName: "Example Works",
  companyInitials: "EW", jobFunction: "Engineering", status: "approved", referrerId: 77, referrerMessage: null,
  createdAt: null, attachments: [{ id: 9, fileName: "Avery_CV.pdf", url: "/api/documents/9" }], attachmentCount: 1,
};
const props: ReferrerConversationProps = {
  request, role: "referrer-claimed", viewerId: 77, failure: "", loading: false,
  onReload: vi.fn(), returnPath: "/queue", passed: false, ownName: "Referrer",
  messages: [], messageError: "", referenceId: null, canMessage: true, draft: "", setDraft: vi.fn(),
  sending: false, onSend: vi.fn(), onAccept: async () => {}, onPass: async () => {},
  onMarkReferred: async () => {}, onExtendReferredDeadline: async () => {}, onStepBack: async () => {},
};
afterEach(() => { cleanup(); state.enabled = true; state.online = true; careers.mockClear(); });

describe("referral packet in the accepted conversation", () => {
  it("mounts beside Mark as referred with one commit and no extra private read", () => {
    render(<ReferrerConversation {...props} />);
    const nextStep = screen.getByRole("region", { name: "Your next step" });
    expect(within(nextStep).getByRole("heading", { name: "Referral packet" })).toBeTruthy();
    expect(within(nextStep).getByRole("button", { name: "Mark as referred" })).toBeTruthy();
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    expect(careers).toHaveBeenCalled();
  });

  it("carries the portal kit inside the packet, pointing the missing email to this thread's messages (D-556)", () => {
    const { rerender } = render(<ReferrerConversation {...props} />);
    const nextStep = screen.getByRole("region", { name: "Your next step" });
    expect(within(nextStep).getByRole("button", { name: "Copy all details" })).toBeTruthy();
    expect(within(nextStep).getByText(/ask them for it in the messages below/)).toBeTruthy();
    rerender(<ReferrerConversation {...props} canMessage={false} />);
    expect(screen.queryByText(/messages below/)).toBeNull();
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("is absent with the production switch off", () => {
    state.enabled = false;
    render(<ReferrerConversation {...props} />);
    expect(screen.queryByRole("heading", { name: "Referral packet" })).toBeNull();
    expect(careers).not.toHaveBeenCalled();
  });

  it.each([
    { passed: true }, { steppedBack: true }, { loading: true }, { failure: "Access refused" },
    { messageError: "Access refused" }, { role: "referrer-pending" as const }, { viewerId: undefined }, { viewerId: 78 },
    { request: { ...request, status: "pending" as const } }, { request: { ...request, status: "withdrawn" as const } },
    { request: { ...request, attachments: [{ ...request.attachments[0], url: null }] } },
  ])("fails closed when access is no longer proven (%j)", change => {
    render(<ReferrerConversation {...props} {...change} />);
    expect(screen.queryByRole("heading", { name: "Referral packet" })).toBeNull();
    expect(careers).not.toHaveBeenCalled();
  });

  it("hides cached details offline and after a revoked-access reload", () => {
    const { rerender } = render(<ReferrerConversation {...props} />);
    expect(screen.getByRole("heading", { name: "Referral packet" })).toBeTruthy();
    state.online = false;
    rerender(<ReferrerConversation {...props} />);
    expect(screen.queryByRole("heading", { name: "Referral packet" })).toBeNull();
    state.online = true;
    rerender(<ReferrerConversation {...props} failure="This thread is no longer available" />);
    expect(screen.queryByRole("heading", { name: "Referral packet" })).toBeNull();
  });
});
