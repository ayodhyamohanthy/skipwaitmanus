// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReferrerConversation, type ReferrerConversationProps } from "./ReferrerConversation";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "77", getToken: async () => null }),
  useUser: () => ({ user: { fullName: "Asha Rao", primaryEmailAddress: { emailAddress: "asha@example.com" } } }),
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "verified", access: { verified: true } }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => ({ state: "ready", count: 3 }) }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <button type="button">Account menu</button> }));
vi.mock("wouter", () => ({
  useLocation: () => ["/conversation/601"],
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

const entry = readFileSync(resolve(process.cwd(), "client/src/pages/ReferralConversation.tsx"), "utf8");

const base: ReferrerConversationProps = {
  request: { id: 601, title: "Platform Engineer", pitch: "I build reliable systems.", candidateName: null, targetRoleUrl: null, companyDomain: "example.com", companyName: "Example Works", companyInitials: "EW", jobFunction: "Engineering", status: "pending", referrerId: null, referrerMessage: null, createdAt: null, attachments: [], attachmentCount: 0 },
  role: "referrer-pending", viewerId: 77, failure: "", loading: false,
  onReload: vi.fn(), returnPath: "/inbox", passed: false, ownName: null,
  messages: [], messageError: "", referenceId: null, canMessage: false,
  draft: "", setDraft: vi.fn(), sending: false, onSend: vi.fn(),
  onAccept: async () => {}, onPass: async () => {}, onMarkReferred: async () => {},
  onExtendReferredDeadline: async () => {}, onStepBack: async () => {},
};

function renderConversation(props: ReferrerConversationProps) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><ReferrerConversation {...props} /></QueryClientProvider>);
}

afterEach(cleanup);

describe("released conversation retirement (D-048-K-conversation)", () => {
  it("renders only the released conversation pages, without an old/new design switch", () => {
    expect(entry).not.toMatch(/goalSurfaceOn|@\/lib\/goalSurfaces/);
    expect(entry).toContain("<SeekerConversation");
    expect(entry).toContain("<ReferrerConversation");
  });

  it("cannot reach the retired referrer body or its kit frame from the route entry", () => {
    expect(entry).not.toMatch(/components\/kit|ThreadMain|ReferrerPanel|components\/AppShell/);
  });
});

describe("referrer conversation proof link (ENTRY-live-pages)", () => {
  it("offers Share proof to an accepted or referred referrer and not on a pending request", () => {
    renderConversation({ ...base, role: "referrer-claimed", request: { ...base.request!, status: "approved", referrerId: 77 } });
    const link = screen.getByRole("link", { name: "Share proof" });
    expect(link.getAttribute("href")).toBe("/referral-proof");
    cleanup();
    renderConversation(base);
    expect(screen.queryByRole("link", { name: "Share proof" })).toBeNull();
  });
});

describe("accepted on a phone (#5484, D-1260)", () => {
  it("keeps Mark as referred in the next step at phone width", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(max-width: 640px)", media: query, addEventListener() {}, removeEventListener() {} }));
    renderConversation({ ...base, role: "referrer-claimed", request: { ...base.request!, status: "approved", referrerId: 77, candidateName: "Avery Lee" } });
    expect(screen.getByRole("heading", { name: "Submit through your company." })).toBeTruthy();
    const nextStep = screen.getByRole("region", { name: "Your next step" });
    const mark = within(nextStep).getByRole("button", { name: "Mark as referred" });
    expect(mark.getAttribute("aria-disabled")).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("resume removed by the seeker (ASK-resume-remove, D-1263)", () => {
  it("says the resume is gone instead of showing a dead link", () => {
    const { container } = renderConversation({
      ...base,
      role: "referrer-claimed",
      request: { ...base.request!, status: "approved", referrerId: 77, candidateName: "Avery Lee", attachments: [], attachmentCount: 0, resumeRemoved: true },
    });
    expect(screen.getByText("Resume removed by the seeker.")).toBeTruthy();
    expect(container.querySelector('a[href^="/api/documents/"]')).toBeNull();
  });

  it("keeps the existing access-ended line when document access has ended", () => {
    renderConversation({
      ...base,
      role: "referrer-claimed",
      request: { ...base.request!, status: "approved", referrerId: 77, candidateName: "Avery Lee", attachments: [{ id: 9, fileName: "Avery_CV.pdf", url: null }], attachmentCount: 1 },
    });
    expect(screen.getByText(/Resume access has ended/)).toBeTruthy();
    expect(screen.queryByText("Resume removed by the seeker.")).toBeNull();
  });
});
