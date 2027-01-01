// @vitest-environment jsdom
// REFER-conversation-stepup (D-923; red first): /conversation/:id shows the in-session
// work-email step-up for a referrer whose session is code_required, opens the same thread
// in place after the code is confirmed, and keeps the seeker and ordinary error paths unchanged.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReferralConversation from "../ReferralConversation";

const { authState, userState, meState, go } = vi.hoisted(() => ({
  authState: { isSignedIn: true, userId: "12", getToken: vi.fn().mockResolvedValue("test-token") },
  userState: { user: { fullName: "Rahul K." as string | null } },
  meState: { data: { id: 9 } as { id: number } | undefined },
  go: vi.fn(),
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => authState,
  useUser: () => userState,
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/trpc", () => ({ trpc: { profile: { mine: { useQuery: () => ({ data: undefined }) } }, auth: { me: { useQuery: () => meState } } } }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/conversation/601", go],
  useRoute: () => [true, { requestId: "601" }],
}));
vi.mock("@/lib/sentry", async importOriginal => ({ ...(await importOriginal<typeof import("@/lib/sentry")>()), captureClientError: vi.fn() }));

const ACCESS_CODE_REQUIRED = { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "AC", codeRequired: true };
const ACCESS_VERIFIED = { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "AC" };
const CODE_REQUIRED_MESSAGE = "Confirm your work email with a code to continue.";
const seekerPending = {
  id: 601, title: "Product Designer", pitch: "I have led two end-to-end redesigns.", targetRoleUrl: "https://careers.acme.com/jobs/design",
  companyDomain: "acme.com", status: "pending", referrerId: null, queueStatus: null, referrerMessage: null, unreadMessageCount: 0,
  createdAt: "2026-09-01T08:00:00.000Z", updatedAt: "2026-09-01T08:00:00.000Z", attachmentCount: 0,
};
const referrerPreview = { id: 601, title: "Product Designer", targetRoleUrl: "https://careers.acme.com/jobs/design", companyDomain: "acme.com", candidateName: "Asha R.", candidateMessage: "I have led two end-to-end redesigns.", status: "pending", attachments: [] };

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const fail = (status: number, error: string, code?: string) => ({ ok: false, status, json: async () => ({ error, ...(code ? { code } : {}) }) });
const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReferralConversation /></QueryClientProvider>);

beforeEach(() => {
  authState.isSignedIn = true;
  authState.getToken = vi.fn().mockResolvedValue("test-token");
  meState.data = { id: 9 };
  go.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ReferralConversation work-email step-up (REFER-conversation-stepup)", () => {
  it("shows the in-session step-up when preview and detail answer work_email_code_required", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const path = String(url);
      if (path.endsWith("/api/company-referrals/access")) return ok(ACCESS_CODE_REQUIRED);
      if (path.endsWith("/api/company-referrals/mine")) return ok({ requests: [] });
      if (path.endsWith("/api/referrer/work-email/renewal")) return ok({ renewalRequired: false });
      if (path.endsWith("/preview")) return fail(403, CODE_REQUIRED_MESSAGE, "work_email_code_required");
      if (path.endsWith("/601")) return fail(403, CODE_REQUIRED_MESSAGE, "work_email_code_required");
      return fail(404, "gone");
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();
    expect(await screen.findByRole("heading", { name: "Confirm you still work at Acme with a code to your work email." })).toBeTruthy();
    expect(document.querySelector('[data-skipwait-screen="referrer-step-up"]')).toBeTruthy();
    expect(screen.queryByText("This thread isn’t available.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(document.querySelector('a[href*="intent=referrer"], a[href*="/api/auth/otp"], a[href^="/sign-in"]')).toBeNull();
  });

  it("opens the same conversation in place after the step-up confirms", async () => {
    let codeRequired = true;
    const fetchMock = vi.fn(async (url: string) => {
      const path = String(url);
      if (path.endsWith("/api/company-referrals/access")) return ok(codeRequired ? ACCESS_CODE_REQUIRED : ACCESS_VERIFIED);
      if (path.endsWith("/api/company-referrals/mine")) return ok({ requests: [] });
      if (path.endsWith("/api/referrer/work-email/renewal")) return ok({ renewalRequired: false });
      if (path.endsWith("/api/referrer/step-up/send")) return ok({ sent: true, challengeId: "c".repeat(43), expiresAt: "2026-12-21T10:10:00.000Z" });
      if (path.endsWith("/api/referrer/step-up/verify")) { codeRequired = false; return ok({ verified: true, expiresAt: "2026-12-21T22:00:00.000Z" }); }
      if (path.endsWith("/preview")) return codeRequired ? fail(403, CODE_REQUIRED_MESSAGE, "work_email_code_required") : ok({ request: referrerPreview });
      if (path.endsWith("/601")) return codeRequired ? fail(403, CODE_REQUIRED_MESSAGE, "work_email_code_required") : ok({ request: referrerPreview });
      if (path.includes("/pre-accept-question")) return ok({ state: "unavailable" });
      if (path.includes("/evidence")) return ok({ requestId: 601, pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } });
      if (path.includes("/conversation")) return ok({ messages: [] });
      return fail(404, "gone");
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();
    await screen.findByRole("heading", { name: "Confirm you still work at Acme with a code to your work email." });
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "ref@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Would you refer this person?" })).toBeTruthy();
    expect(screen.getByTestId("goal-referrer-conversation")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Accept & connect/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Pass privately/ })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Confirm you still work/ })).toBeNull();
    expect(go).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/auth/otp"))).toBe(false);
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/api/company-referrals/601/preview"))).toBe(true));
  });

  it("keeps a two-role person's own seeker request as the seeker even when access reports codeRequired", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const path = String(url);
      if (path.endsWith("/api/company-referrals/access")) return ok(ACCESS_CODE_REQUIRED);
      if (path.endsWith("/api/company-referrals/mine")) return ok({ requests: [seekerPending] });
      if (path.includes("/pre-approval")) return ok({ state: "unavailable" });
      if (path.includes("/conversation")) return ok({ messages: [] });
      return fail(404, "gone");
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();
    expect(await screen.findByText(/Product Designer/)).toBeTruthy();
    expect(screen.getByText(/Waiting for a verified/)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Confirm you still work/ })).toBeNull();
    expect(document.querySelector('[data-skipwait-screen="referrer-step-up"]')).toBeNull();
    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls.some(url => url.includes("/preview"))).toBe(false);
    expect(urls.some(url => url.endsWith("/api/company-referrals/601"))).toBe(false);
  });

  it("keeps the existing retryable error card for a failure that is not work_email_code_required", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const path = String(url);
      if (path.endsWith("/api/company-referrals/access")) return ok(ACCESS_VERIFIED);
      if (path.endsWith("/api/company-referrals/mine")) return ok({ requests: [] });
      if (path.endsWith("/preview")) return fail(404, "This private request is not assigned to your verified employee account");
      if (path.endsWith("/601")) return fail(404, "This private request is not assigned to your verified employee account");
      return fail(404, "gone");
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();
    expect(await screen.findByText("This thread isn’t available.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Confirm you still work/ })).toBeNull();
    expect(document.querySelector('[data-skipwait-screen="referrer-step-up"]')).toBeNull();
  });
});

// REFER-conversation-action-stepup (D-1361; red first): a referrer action on a loaded thread refused with 403
// work_email_code_required switches the page to the same in-session step-up the first-load refusal shows, and
// the same thread opens in place once the code confirms.
describe("ReferralConversation mid-thread action step-up (REFER-conversation-action-stepup)", () => {
  const referrerAccepted = {
    id: 601, title: "Product Designer", targetRoleUrl: "https://careers.acme.com/jobs/design", companyDomain: "acme.com",
    candidateName: "Asha R.", candidateMessage: "I have led two end-to-end redesigns.", status: "approved", referrerId: 9, attachments: [],
  };
  const stepUpHeading = "Confirm you still work at Acme with a code to your work email.";

  it("shows the in-session step-up in place when the inline Accept is refused with work_email_code_required", async () => {
    let codeRequired = false;
    const fetchMock = vi.fn(async (url: string) => {
      const path = String(url);
      if (path.endsWith("/api/company-referrals/access")) return ok(codeRequired ? ACCESS_CODE_REQUIRED : ACCESS_VERIFIED);
      if (path.endsWith("/api/company-referrals/mine")) return ok({ requests: [] });
      if (path.endsWith("/api/referrer/work-email/renewal")) return ok({ renewalRequired: false });
      if (path.includes("/pre-accept-question")) return ok({ state: "unavailable" });
      if (path.includes("/evidence")) return ok({ requestId: 601, pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } });
      if (path.endsWith("/one-click-review")) { codeRequired = true; return fail(403, CODE_REQUIRED_MESSAGE, "work_email_code_required"); }
      if (path.endsWith("/601/preview")) return ok({ request: referrerPreview });
      if (path.endsWith("/601")) return codeRequired ? fail(403, CODE_REQUIRED_MESSAGE, "work_email_code_required") : fail(404, "gone");
      return fail(404, "gone");
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();
    expect(await screen.findByRole("heading", { name: "Would you refer this person?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Accept & connect/ }));
    fireEvent.click(screen.getByRole("radio", { name: "I know their work" }));
    fireEvent.click(screen.getByLabelText(/refer only through/));
    fireEvent.click(await screen.findByRole("button", { name: "Accept" }));

    expect(await screen.findByRole("heading", { name: stepUpHeading })).toBeTruthy();
    expect(document.querySelector('[data-skipwait-screen="referrer-step-up"]')).toBeTruthy();
    expect(document.querySelector("#conversation-accept-step")).toBeNull();
    expect(screen.queryByRole("group", { name: "Accept this request" })).toBeNull();
    expect(screen.queryByText(CODE_REQUIRED_MESSAGE)).toBeNull();
  });

  it("reopens the same thread for decision after the mid-thread step-up confirms the code", async () => {
    let codeRequired = false;
    const fetchMock = vi.fn(async (url: string) => {
      const path = String(url);
      if (path.endsWith("/api/company-referrals/access")) return ok(codeRequired ? ACCESS_CODE_REQUIRED : ACCESS_VERIFIED);
      if (path.endsWith("/api/company-referrals/mine")) return ok({ requests: [] });
      if (path.endsWith("/api/referrer/work-email/renewal")) return ok({ renewalRequired: false });
      if (path.endsWith("/api/referrer/step-up/send")) return ok({ sent: true, challengeId: "c".repeat(43), expiresAt: "2026-12-21T10:10:00.000Z" });
      if (path.endsWith("/api/referrer/step-up/verify")) { codeRequired = false; return ok({ verified: true, expiresAt: "2026-12-21T22:00:00.000Z" }); }
      if (path.includes("/pre-accept-question")) return ok({ state: "unavailable" });
      if (path.includes("/evidence")) return ok({ requestId: 601, pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } });
      if (path.endsWith("/one-click-review")) { codeRequired = true; return fail(403, CODE_REQUIRED_MESSAGE, "work_email_code_required"); }
      if (path.endsWith("/601/preview")) return ok({ request: referrerPreview });
      if (path.endsWith("/601")) return fail(404, "gone");
      return fail(404, "gone");
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();
    await screen.findByRole("heading", { name: "Would you refer this person?" });
    fireEvent.click(screen.getByRole("button", { name: /Accept & connect/ }));
    fireEvent.click(screen.getByRole("radio", { name: "I know their work" }));
    fireEvent.click(screen.getByLabelText(/refer only through/));
    fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
    await screen.findByRole("heading", { name: stepUpHeading });
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "ref@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Would you refer this person?" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Accept & connect/ })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Confirm you still work/ })).toBeNull();
    expect(document.querySelector('[data-skipwait-screen="referrer-step-up"]')).toBeNull();
  });

  it("shows the in-session step-up in place when sending a message is refused with work_email_code_required", async () => {
    let codeRequired = false;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.endsWith("/api/company-referrals/access")) return ok(codeRequired ? ACCESS_CODE_REQUIRED : ACCESS_VERIFIED);
      if (path.endsWith("/api/company-referrals/mine")) return ok({ requests: [] });
      if (path.endsWith("/api/referrer/work-email/renewal")) return ok({ renewalRequired: false });
      if (path.includes("/601/conversation")) {
        if (init?.method === "POST") { codeRequired = true; return fail(403, CODE_REQUIRED_MESSAGE, "work_email_code_required"); }
        return ok({ messages: [] });
      }
      if (path.endsWith("/601/preview")) return fail(404, "claimed");
      if (path.endsWith("/601")) return ok({ request: referrerAccepted });
      return fail(404, "gone");
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();
    const composer = await screen.findByLabelText("Message");
    fireEvent.change(composer, { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByRole("heading", { name: stepUpHeading })).toBeTruthy();
    expect(document.querySelector('[data-skipwait-screen="referrer-step-up"]')).toBeTruthy();
    expect(screen.queryByLabelText("Message")).toBeNull();
    expect(screen.queryByText(CODE_REQUIRED_MESSAGE)).toBeNull();
  });
});
