// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Referrer, { ReferralCoverageInviteBanner } from "./Referrer";
// Warm the real chunk; assertions still exercise the lazy route entrypoint.
import "./goal/referrer/GoalReferrer";
import { REFERRER_OTP_LANDING_KEY } from "@/components/referrer/ReferrerSignInDialog";
import { clearPrivateReferralBrowserData } from "@/lib/logoutPrivacy";
import { GoalReferrerCodeForm } from "./goal/sign-in/GoalReferrerCodeForm";

const authState = vi.hoisted(() => {
  const emailAddress = {
    id: "work-email-id",
    emailAddress: "employee@acme.com",
    verification: { status: "unverified" },
    prepareVerification: vi.fn().mockResolvedValue(undefined),
    attemptVerification: vi.fn(async () => {
      emailAddress.verification.status = "verified";
      return { verification: { status: "verified" } };
    }),
  };
  return {
    emailAddress,
    createEmailAddress: vi.fn().mockResolvedValue(emailAddress),
    reload: vi.fn().mockResolvedValue(undefined),
    isSignedIn: true,
    // Session email, exposed as user.primaryEmailAddress.emailAddress. The
    // fixed Referrer screen derives OTP enrollment from this; "" means the
    // mock session has no email.
    sessionEmail: "",
    // useAuth().signOut — both the "Continue with work email" escape
    // hatch and the AccountMenu sign-out route through it.
    signOut: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: authState.isSignedIn, userId: "12", getToken: vi.fn().mockResolvedValue("test-token"), signOut: authState.signOut }),
  useUser: () => ({
    isLoaded: true,
    isSignedIn: true,
    user: {
      emailAddresses: [authState.emailAddress],
      createEmailAddress: authState.createEmailAddress,
      reload: authState.reload,
      // Compat sessions expose the verified session email here; Referrer treats
      // a company domain as "enrolled server-side during /api/auth/otp/verify".
      primaryEmailAddress: { emailAddress: authState.sessionEmail, verification: { status: "verified" } },
    },
  }),
  SignInButton: ({ children }: { children: React.ReactNode }) => children,
}));

function resetReferrerState() {
  localStorage.clear();
  // jsdom sessionStorage persists across tests in this file; each test opts in
  // to the legacy "skipwait:employee-sign-in-email" key explicitly instead.
  sessionStorage.clear();
  authState.isSignedIn = true;
  authState.sessionEmail = "";
  authState.signOut.mockClear();
  authState.emailAddress.verification.status = "unverified";
  authState.createEmailAddress.mockClear(); authState.reload.mockClear(); authState.emailAddress.prepareVerification.mockClear(); authState.emailAddress.attemptVerification.mockClear();
}

const renderWithQuery = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{ui}</QueryClientProvider>);
const preferences = (preferAreas: string[] = []) => ({ preferences: { referralCapacity: 3, preferAreas, preferLevels: [], referrerVisibility: "anon", notifyNewAsk: true, paused: false } });
const verifiedAccess = { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A" };

function stubReferrerFetch() {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = String(input);
    if (url.endsWith("/access")) return { ok: true, json: async () => verifiedAccess };
    if (url.endsWith("/inbox")) return { ok: true, json: async () => ({ requests: [] }) };
    if (url.endsWith("/verify-work-email")) return { ok: true, json: async () => ({ verified: true, workEmailDomain: "acme.com" }) };
    return { ok: true, json: async () => ({}) };
  }));
}

describe("Referrer work-email OTP verification", () => {
  beforeEach(() => {
    resetReferrerState();
    stubReferrerFetch();
  });

  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("sends a signed-in personal account to /verify from the setup dialog instead of adding a potentially taken company address", async () => {
    authState.sessionEmail = "employee@gmail.com";
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith("/inbox")) return { ok: false, status: 403, json: async () => ({ error: "Verify your company email" }) };
      if (url.endsWith("/access")) return { ok: true, json: async () => ({ verifiedCompanyAccess: false, workEmailDomain: null }) };
      if (url.endsWith("/referrer-preferences")) return { ok: true, json: async () => preferences() };
      return { ok: true, json: async () => ({}) };
    }));
    renderWithQuery(<Referrer />);
    // An unverified personal session stays behind the server verdict without enrollment or sign-out.
    expect(screen.queryByRole("button", { name: "Continue with work email" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Set up as a referrer/ }));
    const setupDialog = screen.getByRole("dialog", { name: "Your private profile." });
    expect(setupDialog.textContent).toContain("REFERRER SETUP · 1 OF 3");
    expect(within(setupDialog).getByRole("button", { name: "Close setup" })).toBeTruthy();
    expect(within(setupDialog).queryByRole("button", { name: /^Close sign[ -]in$/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect((await screen.findByRole("link", { name: /Verify with a one-time code/ })).getAttribute("href")).toBe("/verify");
    expect(screen.queryByText(/DESIGN PREVIEW/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(authState.createEmailAddress).not.toHaveBeenCalled();
    expect(authState.signOut).not.toHaveBeenCalled();
  });

  it("shows verification as done and saves the chosen lane through the real preferences contract", async () => {
    authState.sessionEmail = "employee@acme.com";
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/inbox")) return { ok: true, json: async () => ({ requests: [] }) };
      if (url.endsWith("/access")) return { ok: true, json: async () => ({ verifiedCompanyAccess: true, workEmailDomain: "acme.com" }) };
      if (url.endsWith("/referrer-preferences") && init?.method === "PUT") return { ok: true, json: async () => preferences(JSON.parse(String(init.body)).preferAreas) };
      if (url.endsWith("/referrer-preferences")) return { ok: true, json: async () => preferences(["Design", "Data"]) };
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    fireEvent.click(await screen.findByRole("button", { name: /Set up as a referrer/ }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(await screen.findByText("Verified · acme.com")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Verify with a one-time code/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    const select = screen.getByRole("combobox", { name: "Function" }) as HTMLSelectElement;
    expect(select.value).toBe("Design");
    fireEvent.change(select, { target: { value: "Data" } });
    fireEvent.click(screen.getByRole("button", { name: /Finish/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/referrer-preferences", expect.objectContaining({ method: "PUT", body: JSON.stringify({ preferAreas: ["Data", "Design"], referralCapacity: 3 }) })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("shows the settings error with Try again instead of the verify link when the setup dialog's settings read fails", async () => {
    authState.sessionEmail = "employee@acme.com";
    window.history.pushState({}, "", "/referrer");
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith("/inbox")) return { ok: true, json: async () => ({ requests: [] }) };
      if (url.endsWith("/access")) return { ok: true, json: async () => ({ verifiedCompanyAccess: true, workEmailDomain: "acme.com" }) };
      if (url.endsWith("/referrer-preferences")) return { ok: false, status: 500, json: async () => ({ error: "We could not load your referrer settings" }) };
      return { ok: true, json: async () => ({}) };
    }));
    renderWithQuery(<Referrer />);
    fireEvent.click(await screen.findByRole("button", { name: /Set up as a referrer/ }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not load your referrer settings");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Verify with a one-time code/ })).toBeNull();
    window.history.pushState({}, "", "/");
  });

  it("retries the failed settings read from the setup dialog and shows the verified card when it answers", async () => {
    authState.sessionEmail = "employee@acme.com";
    window.history.pushState({}, "", "/referrer");
    let failed = false;
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith("/inbox")) return { ok: true, json: async () => ({ requests: [] }) };
      if (url.endsWith("/access")) return { ok: true, json: async () => ({ verifiedCompanyAccess: true, workEmailDomain: "acme.com" }) };
      if (url.endsWith("/referrer-preferences")) {
        if (!failed) { failed = true; return { ok: false, status: 500, json: async () => ({ error: "We could not load your referrer settings" }) }; }
        return { ok: true, json: async () => preferences(["Design", "Data"]) };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    fireEvent.click(await screen.findByRole("button", { name: /Set up as a referrer/ }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    const before = fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/referrer-preferences")).length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Verified · acme.com")).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/referrer-preferences")).length).toBeGreaterThan(before));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("link", { name: /Verify with a one-time code/ })).toBeNull();
    window.history.pushState({}, "", "/");
  });

  it("opens no sign-in dialog for signed-out visitors and sends the next step to the door (D-973)", async () => {
    authState.isSignedIn = false;
    window.history.pushState({}, "", "/referrer");
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("Help when the fit feels right.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByLabelText("Work email")).toBeNull();
    expect(screen.getByRole("link", { name: /Preview incoming referral requests/ }).getAttribute("href")).toBe("/refer?returnTo=%2Freferrer");
    expect(screen.getByRole("link", { name: /Set up as a referrer/ }).getAttribute("href")).toBe("/refer?returnTo=%2Freferrer");
    window.history.pushState({}, "", "/");
  });

  it("keeps ?setup=work-email on the door return target for signed-out visitors (D-973)", async () => {
    authState.isSignedIn = false;
    window.history.pushState({}, "", "/referrer?setup=work-email");
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("Help when the fit feels right.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("link", { name: /Set up as a referrer/ }).getAttribute("href"))
      .toBe(`/refer?returnTo=${encodeURIComponent("/referrer?setup=work-email")}`);
    window.history.pushState({}, "", "/");
  });

  it("enrolls the legacy company-email sign-in, then lands in the inbox without an example request on the overview", async () => {
    window.history.pushState({}, "", "/referrer");
    sessionStorage.setItem("skipwait:employee-sign-in-email", "employee@acme.com");
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith("/access")) return { ok: true, json: async () => verifiedAccess };
      if (url.endsWith("/inbox")) return { ok: true, json: async () => ({ requests: [] }) };
      if (url.endsWith("/verify-work-email")) return { ok: true, json: async () => ({ verified: true, workEmailDomain: "acme.com" }) };
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    expect(screen.queryByText(/Here is how a request will arrive/i)).toBeNull();
    expect(screen.queryByText(/Example only/i)).toBeNull();
    expect(document.querySelector('[data-skipwait-empty-preview="referrer"]')).toBeNull();
    await waitFor(() => expect(window.location.pathname).toBe("/inbox"));
    expect(fetchMock.mock.calls.some(call => String(call[0]).endsWith("/verify-work-email"))).toBe(true);
    window.history.pushState({}, "", "/");
  });

  it("never tells a referrer who joined from a coverage invite that they earned a credit (D-055)", async () => {
    window.history.pushState({}, "", "/referrer");
    sessionStorage.setItem("skipwait:employee-sign-in-email", "employee@acme.com");
    sessionStorage.setItem("skipwait:company-coverage-invite", "cov-acme-1");
    const fetchMock = vi.fn(async (input: string, _init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/access")) return { ok: true, json: async () => verifiedAccess };
      if (url.endsWith("/inbox")) return { ok: true, json: async () => ({ requests: [] }) };
      if (url.endsWith("/verify-work-email")) return { ok: true, json: async () => ({ verified: true, workEmailDomain: "acme.com", reward: { rewarded: true, tokenCount: 1 } }) };
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("You joined from an invite. The person who invited you gets one referral after their next referral request reaches a referrer. skipwait.me never pays referrers.")).toBeTruthy();
    expect(screen.queryByText(/each received one referral credit|Welcome credit added/)).toBeNull();
    const enroll = fetchMock.mock.calls.find(call => String(call[0]).endsWith("/verify-work-email"));
    expect(JSON.parse(String(enroll?.[1]?.body))).toEqual({ email: "employee@acme.com", inviteCode: "cov-acme-1" });
    window.history.pushState({}, "", "/");
  });

  it("keeps the Referrer approval free and offers a direct private-message handoff after approval", async () => {
    window.history.pushState({}, "", "/referrer?request=901");
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/access")) return { ok: true, json: async () => verifiedAccess };
      if (url.endsWith("/901") && !init?.method) return { ok: true, json: async () => ({ request: { id: 901, candidateName: "Avery", companyDomain: "acme.com", targetRoleUrl: "https://careers.acme.com/jobs/design", attachments: [{ id: "doc-1", fileName: "avery-resume.pdf", mimeType: "application/pdf", fileSize: 8, key: "private/doc-1", url: "https://signed.example/avery-resume.pdf" }] } }) };
      if (url.endsWith("/901/review") && init?.method === "POST") return { ok: true, json: async () => ({ status: "approved", vouchBasis: "known_work", replayed: false }) };
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Approve referral" })).toBeTruthy());
    expect(screen.getByText("Reviewing costs you nothing.")).toBeTruthy();
    expect(screen.queryByText(/token per approved referral/i)).toBeNull();
    // D-511: approving asks how the referrer knows the person first.
    expect(screen.getByRole("button", { name: "Approve referral" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "I know their work" }));
    // D-970: accepting also needs the official-process confirmation.
    fireEvent.click(screen.getByRole("checkbox", { name: /official process/ }));
    fireEvent.click(screen.getByRole("button", { name: "Approve referral" }));
    await waitFor(() => expect(screen.getByText("Referral approved.")).toBeTruthy());
    const review = fetchMock.mock.calls.find(call => String(call[0]).endsWith("/901/review"));
    expect(JSON.parse(String(review?.[1]?.body))).toMatchObject({ decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" });
    expect(screen.getByRole("button", { name: "Message Job Seeker" })).toBeTruthy();
    // The colleague invite is informational, next to the handoff — never a gate.
    expect(screen.getByRole("region", { name: "Strengthen private coverage at acme.com" })).toBeTruthy();
    window.history.pushState({}, "", "/");
  });

  // D-021: declining a claimed request passes privately and reopens the ask for
  // the rest of the company, so the recorded state must never read as "ended".
  it("records a decline as a private pass and tells the referrer the ask stays open to colleagues", async () => {
    window.history.pushState({}, "", "/referrer?request=901");
    const posts: Array<{ url: string; body?: string }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/access")) return { ok: true, json: async () => verifiedAccess };
      if (url.endsWith("/901") && !init?.method) return { ok: true, json: async () => ({ request: { id: 901, candidateName: "Avery", companyDomain: "acme.com", targetRoleUrl: "https://careers.acme.com/jobs/design", attachments: [{ id: "doc-1", fileName: "avery-resume.pdf", mimeType: "application/pdf", fileSize: 8, key: "private/doc-1", url: "https://signed.example/avery-resume.pdf" }] } }) };
      if (url.endsWith("/901/review") && init?.method === "POST") { posts.push({ url, body: String(init.body) }); return { ok: true, json: async () => ({ status: "passed", reopened: true }) }; }
      return { ok: true, json: async () => ({}) };
    }));
    renderWithQuery(<Referrer />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Decline respectfully" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Decline respectfully" }));
    await waitFor(() => expect(screen.getByText("You passed privately.")).toBeTruthy());
    expect(posts).toEqual([{ url: "/api/company-referrals/901/review", body: JSON.stringify({ decision: "declined" }) }]);
    expect(screen.getByText("Your name was never shown. Their request stays open and costs nothing; if another verified employee there joins, they can see it.")).toBeTruthy();
    expect(screen.queryByText(/Their ask is open again/)).toBeNull();
    expect(screen.queryByText("Request declined.")).toBeNull();
    window.history.pushState({}, "", "/");
  });

  // REFER-claimed-review-rules (D-7100, D-517 (4)): a rules request opened at /referrer?request=<id> shows the
  // poster's rules beside the seeker's answers and sends the chosen declineRuleIndex to the existing /review route.
  it("shows the poster's rules on the claimed review and sends declineRuleIndex for the chosen rule (D-7100)", async () => {
    window.history.pushState({}, "", "/referrer?request=902");
    const rules = [
      { kind: "check", text: "Meet every must-have in the job post" },
      { kind: "ask", text: "Tell me in one line why this role" },
    ];
    const ruleAnswers = [
      { kind: "check", met: true },
      { kind: "ask", answer: "I have shipped two payments platforms." },
    ];
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/access")) return { ok: true, json: async () => verifiedAccess };
      if (url.endsWith("/902") && !init?.method) return { ok: true, json: async () => ({ request: { id: 902, status: "pending", candidateName: "Avery", companyDomain: "acme.com", targetRoleUrl: "https://careers.acme.com/jobs/design", rules, ruleAnswers, rulesStillMatch: true, attachments: [] } }) };
      if (url.endsWith("/902/review") && init?.method === "POST") return { ok: true, json: async () => ({ status: "declined", line: "Didn't follow: Tell me in one line why this role", ruleIndex: 1, replayed: false }) };
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Decline respectfully" })).toBeTruthy());
    expect(screen.getByTestId("post-rules-review").textContent).toContain("Meet every must-have in the job post");
    expect(screen.getByTestId("post-rules-review").textContent).toContain("I have shipped two payments platforms.");
    fireEvent.click(screen.getByRole("button", { name: "Didn't follow: Tell me in one line why this role" }));
    await waitFor(() => expect(screen.getByText("You passed privately.")).toBeTruthy());
    const review = fetchMock.mock.calls.find(call => String(call[0]).endsWith("/902/review"));
    expect(JSON.parse(String(review?.[1]?.body))).toEqual({ decision: "declined", declineRuleIndex: 1 });
    // D-9998 (REFER-rules-decline-closed-copy): a declined rules request is closed, not reopened.
    expect(screen.getByText("Your name was never shown. Their referral request is closed, and the job seeker was told the rule you named - or that it was not a fit for this role.")).toBeTruthy();
    expect(screen.queryByText(/open again to other verified employees/)).toBeNull();
    window.history.pushState({}, "", "/");
  });

  it("sends declineRuleIndex null when Not a fit for this role is chosen on a rules request (D-7100)", async () => {
    window.history.pushState({}, "", "/referrer?request=903");
    const rules = [{ kind: "check", text: "Meet every must-have in the job post" }];
    const ruleAnswers = [{ kind: "check", met: true }];
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/access")) return { ok: true, json: async () => verifiedAccess };
      if (url.endsWith("/903") && !init?.method) return { ok: true, json: async () => ({ request: { id: 903, status: "pending", candidateName: "Avery", companyDomain: "acme.com", targetRoleUrl: "https://careers.acme.com/jobs/design", rules, ruleAnswers, rulesStillMatch: true, attachments: [] } }) };
      if (url.endsWith("/903/review") && init?.method === "POST") return { ok: true, json: async () => ({ status: "declined", line: "Not a fit for this role", ruleIndex: null, replayed: false }) };
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Not a fit for this role" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Not a fit for this role" }));
    await waitFor(() => expect(screen.getByText("You passed privately.")).toBeTruthy());
    const review = fetchMock.mock.calls.find(call => String(call[0]).endsWith("/903/review"));
    expect(JSON.parse(String(review?.[1]?.body))).toEqual({ decision: "declined", declineRuleIndex: null });
    expect(screen.getByText("Your name was never shown. Their referral request is closed, and the job seeker was told the rule you named - or that it was not a fit for this role.")).toBeTruthy();
    expect(screen.queryByText(/open again to other verified employees/)).toBeNull();
    window.history.pushState({}, "", "/");
  });

  it("shows the coverage invitation banner and the company next step for a signed-out invite link, keeping the deep link on the door (D-973, D-2200)", async () => {
    resetReferrerState();
    stubReferrerFetch();
    authState.isSignedIn = false;
    window.history.pushState({}, "", "/referrer?company=acme.com&source=coverage&invite=abc123");
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("Help at acme.com, on your terms.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("region", { name: "Strengthen private coverage at acme.com" })).toBeTruthy();
    const expected = `/refer?returnTo=${encodeURIComponent("/referrer?company=acme.com&source=coverage&invite=abc123")}`;
    expect(screen.getByRole("link", { name: /Verify your work email at acme.com/ }).getAttribute("href")).toBe(expected);
    expect(screen.getByRole("link", { name: /Set up as a referrer/ }).getAttribute("href")).toBe(expected);
    window.history.pushState({}, "", "/");
  });

  it("renders the coverage banner for google.com without claiming a waiting request or reading demand", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(<ReferralCoverageInviteBanner companyDomain="google.com" />);
    const banner = screen.getByRole("region", { name: "Strengthen private coverage at google.com" });
    expect(banner.textContent).toContain("A colleague at google.com invited you to verify your work email and choose whether to help. Your work email never appears to job seekers; they see your name and title only after you accept.");
    expect(banner.textContent).not.toMatch(/has a waiting private referral request/i);
    expect(banner.textContent).not.toMatch(/A private referral request is waiting/i);
    const emailBody = decodeURIComponent(screen.getByRole("link", { name: "Share by email" }).getAttribute("href") ?? "");
    expect(emailBody).toContain("If you work at google.com, verify a work email and choose whether to help:");
    expect(emailBody).not.toMatch(/waiting/i);
    expect(decodeURIComponent(screen.getByRole("link", { name: "Share on WhatsApp" }).getAttribute("href") ?? "")).toContain("/referrer?company=google.com");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("builds the coverage banner link with the company and invite code only", () => {
    render(<ReferralCoverageInviteBanner companyDomain="acme.com" inviteCode="abc123" />);
    expect(screen.getByRole("link", { name: "Share on WhatsApp" }).getAttribute("href")).toContain(encodeURIComponent("invite=abc123"));
    expect(screen.getByText("Strengthen private coverage").tagName).toBe("P");
  });
});

// D-064 / D-1002: a signed-in colleague who opens a coverage invite link keeps the invite context.
// The unverified gate shows the existing banner, the /verify link carries the company, and the
// invite code waits in the existing session key for /verify to send once on enrollment.
describe("REFER-coverage-invite-signed-in: the signed-in unverified gate keeps the coverage invite", () => {
  const unverifiedAccess = { verifiedCompanyAccess: false, workEmailDomain: null };

  function stubUnverifiedAccess() {
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith("/access")) return { ok: true, json: async () => unverifiedAccess };
      return { ok: true, json: async () => ({}) };
    }));
  }

  afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.pushState({}, "", "/"); });

  it("shows the invite banner and carries the company and invite code to /verify for a signed-in unverified colleague", async () => {
    resetReferrerState();
    authState.isSignedIn = true;
    window.history.pushState({}, "", "/referrer?company=tcs.com&invite=cov-tcs-1");
    stubUnverifiedAccess();
    renderWithQuery(<Referrer />);
    const banner = await screen.findByRole("region", { name: "Strengthen private coverage at tcs.com" });
    expect(banner.textContent).toContain("A colleague at tcs.com invited you to verify your work email and choose whether to help.");
    expect(screen.getByRole("link", { name: /Verify your work email/ }).getAttribute("href")).toBe("/verify?company=tcs.com");
    expect(sessionStorage.getItem("skipwait:company-coverage-invite")).toBe("cov-tcs-1");
  });

  it("stores no invite code when the signed-in link has no invite", async () => {
    resetReferrerState();
    authState.isSignedIn = true;
    window.history.pushState({}, "", "/referrer?company=tcs.com");
    stubUnverifiedAccess();
    renderWithQuery(<Referrer />);
    await screen.findByRole("region", { name: "Strengthen private coverage at tcs.com" });
    expect(screen.getByRole("link", { name: /Verify your work email/ }).getAttribute("href")).toBe("/verify?company=tcs.com");
    expect(sessionStorage.getItem("skipwait:company-coverage-invite")).toBeNull();
  });

  it("ignores an unsafe company param and keeps the plain /verify link", async () => {
    resetReferrerState();
    authState.isSignedIn = true;
    window.history.pushState({}, "", "/referrer?company=not%20a%20domain&invite=cov-tcs-1");
    stubUnverifiedAccess();
    renderWithQuery(<Referrer />);
    expect(await screen.findByRole("link", { name: /Verify your work email/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Verify your work email/ }).getAttribute("href")).toBe("/verify");
    expect(screen.queryByRole("region", { name: /Strengthen private coverage/ })).toBeNull();
  });
});

describe("Referrer compat OTP session (no legacy sessionStorage enrollment key)", () => {
  beforeEach(() => {
    resetReferrerState();
    window.history.pushState({}, "", "/");
    stubReferrerFetch();
  });

  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("skips the work-email enrollment card and opens the loaded company inbox when the compat session email is a verified company address", async () => {
    authState.sessionEmail = "employee@acme.com";
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith("/access")) return { ok: true, json: async () => verifiedAccess };
      if (url.endsWith("/api/company-referrals/inbox")) return { ok: true, json: async () => ({ requests: [{ id: 12, targetRoleUrl: "https://careers.acme.com/jobs/physics", companyDomain: "acme.com", createdAt: "2026-01-01T00:00:00.000Z", attachmentCount: 2 }] }) };
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    // ReferrerOtpSignIn reloads after verification; the dialog left this one-shot landing marker.
    sessionStorage.setItem(REFERRER_OTP_LANDING_KEY, "1");
    renderWithQuery(<Referrer />);
    // The redirect effect calls wouter's go("/inbox"), which pushStates the URL.
    await waitFor(() => expect(window.location.pathname).toBe("/inbox"));
    expect(fetchMock.mock.calls.some(call => String(call[0]).endsWith("/api/company-referrals/inbox"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Continue with work email" })).toBeNull();
    expect(fetchMock.mock.calls.some(call => String(call[0]).endsWith("/verify-work-email"))).toBe(false);
    expect(sessionStorage.getItem(REFERRER_OTP_LANDING_KEY)).toBeNull();
  });

  it("keeps later server-verified visits on the goal overview; the request list stays in the queue", async () => {
    authState.sessionEmail = "employee@acme.com";
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith("/access")) return { ok: true, json: async () => verifiedAccess };
      if (url.endsWith("/api/company-referrals/inbox")) return { ok: true, json: async () => ({ requests: [{ id: 12, targetRoleUrl: "https://careers.acme.com/jobs/physics", companyDomain: "acme.com", createdAt: "2026-01-01T00:00:00.000Z", attachmentCount: 2 }] }) };
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    await waitFor(() => expect(fetchMock.mock.calls.some(call => String(call[0]).endsWith("/api/company-referrals/inbox"))).toBe(true));
    expect(screen.getByRole("button", { name: /Preview incoming referral requests/ })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Private requests at your company" })).toBeNull();
    expect(screen.queryByRole("link", { name: "https://careers.acme.com/jobs/physics" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Review candidate" })).toBeNull();
    expect(window.location.pathname).toBe("/");
  });

  it("surfaces the inbox error verbatim for the compat session without the enrollment card and without signing out", async () => {
    authState.sessionEmail = "employee@acme.com";
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith("/access")) return { ok: true, json: async () => verifiedAccess };
      if (url.endsWith("/api/company-referrals/inbox")) return { ok: false, status: 403, json: async () => ({ error: "Your company's private referral inbox is paused." }) };
      return { ok: true, json: async () => ({}) };
    }));
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("Your company's private referral inbox is paused.")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Your company's private referral inbox is paused.");
    expect(screen.queryByRole("button", { name: "Continue with work email" })).toBeNull();
    expect(authState.signOut).not.toHaveBeenCalled();
    // The redirect effect is suppressed while inboxError is set.
    expect(window.location.pathname).toBe("/");
  });

  it("keeps the goal overview when the company has no private requests yet", async () => {
    authState.sessionEmail = "employee@acme.com";
    renderWithQuery(<Referrer />);
    await waitFor(() => expect(screen.getByRole("button", { name: /Preview incoming referral requests/ })).toBeTruthy());
    expect(document.querySelector('[data-skipwait-empty-preview="referrer"]')).toBeNull();
    expect(screen.queryByRole("link", { name: "Share on WhatsApp" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue with work email" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens setup at its verify step for a signed-in ?setup=work-email link", async () => {
    authState.sessionEmail = "employee@gmail.com";
    window.history.pushState({}, "", "/referrer?setup=work-email");
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith("/access")) return { ok: true, json: async () => ({ verifiedCompanyAccess: false, workEmailDomain: null }) };
      if (url.endsWith("/referrer-preferences")) return { ok: true, json: async () => preferences() };
      return { ok: false, status: 403, json: async () => ({ error: "Verify your company email" }) };
    }));
    renderWithQuery(<Referrer />);
    expect(await screen.findByRole("dialog", { name: "Verify work email." })).toBeTruthy();
    expect(screen.getByText("REFERRER SETUP · 2 OF 3")).toBeTruthy();
    expect((await screen.findByRole("link", { name: /Verify with a one-time code/ })).getAttribute("href")).toBe("/verify");
    window.history.pushState({}, "", "/");
  });
});

// D-990 / D-064 / D-973: the door hands /sign-in a safe returnTo that keeps the coverage invite;
// the goal work-email sign-in carries the verified work email and invite code to /referrer's
// enrollment effect, which POSTs /api/company-referrals/verify-work-email once, removes the invite
// key and shows the join-from-invite line. No invite in the link means no invite code and no reward line.
describe("REFER-coverage-invite-goal-otp: the goal work-email sign-in carries the coverage invite", () => {
  const JOINED = "You joined from an invite. The person who invited you gets one referral after their next referral request reaches a referrer. skipwait.me never pays referrers.";
  const JOINED_PENDING = "You joined from an invite. Your first decision on a referral request unlocks 3 extra referral requests for the person who invited you. skipwait.me never pays referrers.";

  function stubGoalSignInEnrollment({ reward, failFirst = false, failFirstInbox = false }: {
    reward?: { rewarded: boolean; tokenCount?: number; reason?: string };
    failFirst?: boolean;
    failFirstInbox?: boolean;
  } = {}) {
    const enrollBodies: unknown[] = [];
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/auth/otp/send")) return { ok: true, json: async () => ({ sent: true }) };
      if (url.endsWith("/api/auth/otp/verify")) return { ok: true, json: async () => ({ signedIn: true }) };
      if (url.endsWith("/api/auth/password/referrer/sign-in")) return { ok: true, json: async () => ({ ok: true, step: "signed_in", redirectTo: "/referrer-home" }) };
      if (url.endsWith("/api/auth/passkey/referrer/availability")) return { ok: true, json: async () => ({ enabled: false }) };
      if (url.endsWith("/access")) return { ok: true, json: async () => verifiedAccess };
      if (failFirstInbox && url.endsWith("/inbox")) {
        failFirstInbox = false;
        return { ok: false, json: async () => ({ error: "Inbox unavailable." }) };
      }
      if (url.endsWith("/inbox")) return { ok: true, json: async () => ({ requests: [] }) };
      if (url.endsWith("/verify-work-email")) {
        enrollBodies.push(JSON.parse(String(init?.body ?? "{}")));
        if (failFirst && enrollBodies.length === 1) return { ok: false, json: async () => ({ error: "Enrollment failed." }) };
        return { ok: true, json: async () => ({ verified: true, workEmailDomain: "acme.com", ...(reward ? { reward } : {}) }) };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    return { fetchMock, enrollBodies };
  }

  async function completeGoalCodeSignIn(email: string) {
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: email } });
    fireEvent.click(screen.getByRole("button", { name: "Send my code" }));
    fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify & sign in" }));
  }

  afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.pushState({}, "", "/"); });

  it("stores the verified work email and invite code on a goal work-email code sign-in, then redeems the invite once on the next load", async () => {
    resetReferrerState();
    authState.isSignedIn = false;
    window.history.pushState({}, "", `/sign-in?intent=referrer&returnTo=${encodeURIComponent("/referrer?company=acme.com&invite=cov-acme-1")}`);
    const { fetchMock, enrollBodies } = stubGoalSignInEnrollment({ reward: { rewarded: true, tokenCount: 1 } });
    render(<GoalReferrerCodeForm compact />);

    await completeGoalCodeSignIn("employee@acme.com");
    await waitFor(() => expect(sessionStorage.getItem("skipwait:employee-sign-in-email")).toBe("employee@acme.com"));
    expect(sessionStorage.getItem("skipwait:company-coverage-invite")).toBe("cov-acme-1");
    const verify = fetchMock.mock.calls.find(call => String(call[0]).endsWith("/api/auth/otp/verify"));
    expect(JSON.parse(String(verify?.[1]?.body))).toEqual({ email: "employee@acme.com", code: "123456" });
    expect(enrollBodies).toEqual([]);

    // The reload after sign-in: the existing enrollment effect redeems the invite once.
    cleanup();
    authState.isSignedIn = true;
    window.history.pushState({}, "", "/referrer?company=acme.com&invite=cov-acme-1");
    renderWithQuery(<Referrer />);
    await waitFor(() => expect(enrollBodies).toEqual([{ email: "employee@acme.com", inviteCode: "cov-acme-1" }]));
    expect(await screen.findByText(JOINED)).toBeTruthy();
    expect(sessionStorage.getItem("skipwait:company-coverage-invite")).toBeNull();
    expect(enrollBodies).toHaveLength(1);
  });

  it("shows the v2 pending-first-decision line for a pending supply reward and not the v1 line", async () => {
    resetReferrerState();
    window.history.pushState({}, "", "/referrer?company=acme.com&invite=cov-acme-1");
    sessionStorage.setItem("skipwait:employee-sign-in-email", "employee@acme.com");
    sessionStorage.setItem("skipwait:company-coverage-invite", "cov-acme-1");
    const { enrollBodies } = stubGoalSignInEnrollment({ reward: { rewarded: false, reason: "pending_first_decision" } });
    renderWithQuery(<Referrer />);
    expect(await screen.findByText(JOINED_PENDING)).toBeTruthy();
    expect(screen.queryByText(JOINED)).toBeNull();
    expect(enrollBodies).toEqual([{ email: "employee@acme.com", inviteCode: "cov-acme-1" }]);
    expect(sessionStorage.getItem("skipwait:company-coverage-invite")).toBeNull();
  });

  it("keeps the v1 rewarded line and shows no pending line for a rewarded supply reward", async () => {
    resetReferrerState();
    window.history.pushState({}, "", "/referrer?company=acme.com&invite=cov-acme-1");
    sessionStorage.setItem("skipwait:employee-sign-in-email", "employee@acme.com");
    sessionStorage.setItem("skipwait:company-coverage-invite", "cov-acme-1");
    const { enrollBodies } = stubGoalSignInEnrollment({ reward: { rewarded: true, tokenCount: 1 } });
    renderWithQuery(<Referrer />);
    expect(await screen.findByText(JOINED)).toBeTruthy();
    expect(screen.queryByText(JOINED_PENDING)).toBeNull();
    expect(enrollBodies).toEqual([{ email: "employee@acme.com", inviteCode: "cov-acme-1" }]);
  });

  it("shows no join-from-invite line for an ineligible supply reward", async () => {
    resetReferrerState();
    window.history.pushState({}, "", "/referrer?company=acme.com&invite=cov-acme-1");
    sessionStorage.setItem("skipwait:employee-sign-in-email", "employee@acme.com");
    sessionStorage.setItem("skipwait:company-coverage-invite", "cov-acme-1");
    const { enrollBodies } = stubGoalSignInEnrollment({ reward: { rewarded: false, reason: "ineligible" } });
    renderWithQuery(<Referrer />);
    await waitFor(() => expect(enrollBodies).toEqual([{ email: "employee@acme.com", inviteCode: "cov-acme-1" }]));
    await waitFor(() => expect(sessionStorage.getItem("skipwait:company-coverage-invite")).toBeNull());
    expect(screen.queryByText(JOINED)).toBeNull();
    expect(screen.queryByText(JOINED_PENDING)).toBeNull();
    expect(screen.queryByText(/You joined from an invite/)).toBeNull();
  });

  it("stores no invite code and posts no reward when the goal work-email code sign-in has no invite", async () => {
    resetReferrerState();
    authState.isSignedIn = false;
    window.history.pushState({}, "", `/sign-in?intent=referrer&returnTo=${encodeURIComponent("/referrer?setup=work-email")}`);
    const { enrollBodies } = stubGoalSignInEnrollment();
    render(<GoalReferrerCodeForm compact />);

    await completeGoalCodeSignIn("employee@acme.com");
    await waitFor(() => expect(sessionStorage.getItem("skipwait:employee-sign-in-email")).toBe("employee@acme.com"));
    expect(sessionStorage.getItem("skipwait:company-coverage-invite")).toBeNull();

    cleanup();
    authState.isSignedIn = true;
    window.history.pushState({}, "", "/referrer");
    renderWithQuery(<Referrer />);
    await waitFor(() => expect(enrollBodies).toEqual([{ email: "employee@acme.com" }]));
    expect(screen.queryByText(JOINED)).toBeNull();
    expect(screen.queryByText(/You joined from an invite/)).toBeNull();
  });

  it("carries the invite code through the goal work-email password sign-in", async () => {
    resetReferrerState();
    authState.isSignedIn = false;
    window.history.pushState({}, "", `/sign-in?intent=referrer&returnTo=${encodeURIComponent("/referrer?company=acme.com&invite=cov-acme-pw")}`);
    stubGoalSignInEnrollment();
    render(<GoalReferrerCodeForm compact />);

    fireEvent.click(screen.getByRole("button", { name: "Sign in with password instead" }));
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "employee@acme.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "hunter2pass" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(sessionStorage.getItem("skipwait:employee-sign-in-email")).toBe("employee@acme.com"));
    expect(sessionStorage.getItem("skipwait:company-coverage-invite")).toBe("cov-acme-pw");
  });

  // D-1062: an enrollment handoff belongs to one sign-in, not every visit in the tab.
  it.each([
    ["/referrer", "/inbox", false],
    ["/referrer", "/inbox", true],
    ["/referrer?returnTo=/post-opportunity", "/post-opportunity", true],
  ] as const)("lands once from %s on %s (legacy dialog marker: %s) and keeps Overview reachable", async (start, destination, dialog) => {
    resetReferrerState();
    window.history.pushState({}, "", start);
    sessionStorage.setItem("skipwait:employee-sign-in-email", "employee@acme.com");
    if (dialog) sessionStorage.setItem(REFERRER_OTP_LANDING_KEY, "1");
    const { fetchMock, enrollBodies } = stubGoalSignInEnrollment();
    const first = renderWithQuery(<Referrer />);
    await waitFor(() => expect(window.location.pathname).toBe(destination));
    expect(enrollBodies).toEqual([{ email: "employee@acme.com" }]);
    expect(sessionStorage.getItem(REFERRER_OTP_LANDING_KEY)).toBeNull();
    first.unmount();

    window.history.pushState({}, "", "/referrer");
    renderWithQuery(<Referrer />);
    expect(await screen.findByRole("button", { name: /Preview incoming referral requests/ })).toBeTruthy();
    expect(screen.getByText("Help when the fit feels right.")).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/api/company-referrals/inbox"))).toHaveLength(2));
    expect(window.location.pathname).toBe("/referrer");
    expect(enrollBodies).toEqual([{ email: "employee@acme.com" }]);
    // DeferredChrome can mount WebPushOffer after the landing. It checks presence, not the address.
    const signal = sessionStorage.getItem("skipwait:employee-sign-in-email");
    expect(signal).toBeTruthy();
    expect(signal).not.toContain("@");
  });

  it("enrolls the same address after sign-out through /sign-in without a signed-out Overview mount", async () => {
    resetReferrerState();
    window.history.pushState({}, "", "/referrer");
    sessionStorage.setItem("skipwait:employee-sign-in-email", "employee@acme.com");
    const { enrollBodies } = stubGoalSignInEnrollment();
    const first = renderWithQuery(<Referrer />);
    await waitFor(() => expect(window.location.pathname).toBe("/inbox"));
    first.unmount();
    await clearPrivateReferralBrowserData();
    expect(sessionStorage.getItem("skipwait:employee-sign-in-email")).toBeNull();

    authState.isSignedIn = false;
    window.history.pushState({}, "", "/sign-in?intent=referrer&returnTo=%2Freferrer");
    render(<GoalReferrerCodeForm compact />);
    await completeGoalCodeSignIn("employee@acme.com");
    await waitFor(() => expect(sessionStorage.getItem("skipwait:employee-sign-in-email")).toBe("employee@acme.com"));
    cleanup();
    authState.isSignedIn = true;
    window.history.pushState({}, "", "/referrer");
    renderWithQuery(<Referrer />);
    await waitFor(() => expect(window.location.pathname).toBe("/inbox"));
    expect(enrollBodies).toEqual([{ email: "employee@acme.com" }, { email: "employee@acme.com" }]);
  });

  it("retries a failed inbox load without repeating enrollment or losing the one-time landing", async () => {
    resetReferrerState();
    window.history.pushState({}, "", "/referrer");
    const enrollment = { email: "employee@acme.com", inviteCode: "cov-acme-1" };
    sessionStorage.setItem("skipwait:employee-sign-in-email", enrollment.email);
    sessionStorage.setItem("skipwait:company-coverage-invite", enrollment.inviteCode);
    const { fetchMock, enrollBodies } = stubGoalSignInEnrollment({ failFirstInbox: true });
    const first = renderWithQuery(<Referrer />);
    expect((await screen.findByRole("alert")).textContent).toBe("Inbox unavailable.");
    expect(window.location.pathname).toBe("/referrer");
    expect(enrollBodies).toEqual([enrollment]);
    expect(fetchMock).toHaveBeenCalledWith("/api/company-referrals/verify-work-email", expect.objectContaining({ method: "POST" }));
    expect(sessionStorage.getItem("skipwait:company-coverage-invite")).toBeNull();
    const pending = sessionStorage.getItem("skipwait:employee-sign-in-email");
    first.unmount();

    const retry = renderWithQuery(<Referrer />);
    await waitFor(() => expect(window.location.pathname).toBe("/inbox"));
    expect(enrollBodies).toEqual([enrollment]);
    expect(pending).toBeTruthy();
    expect(pending).not.toContain("@");
    retry.unmount();

    window.history.pushState({}, "", "/referrer");
    renderWithQuery(<Referrer />);
    expect(await screen.findByRole("button", { name: /Preview incoming referral requests/ })).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/api/company-referrals/inbox"))).toHaveLength(3));
    expect(window.location.pathname).toBe("/referrer");
    expect(enrollBodies).toEqual([enrollment]);
  });

  it("keeps the invitation and shows a failed enrollment until a successful retry", async () => {
    resetReferrerState();
    window.history.pushState({}, "", "/referrer");
    sessionStorage.setItem("skipwait:employee-sign-in-email", "employee@acme.com");
    sessionStorage.setItem("skipwait:company-coverage-invite", "cov-acme-1");
    sessionStorage.setItem(REFERRER_OTP_LANDING_KEY, "1");
    const { fetchMock, enrollBodies } = stubGoalSignInEnrollment({ failFirst: true });
    const first = renderWithQuery(<Referrer />);
    expect(await screen.findByText("Enrollment failed.")).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url.endsWith("/inbox"))).toBe(true));
    expect(window.location.pathname).toBe("/referrer");
    expect(sessionStorage.getItem(REFERRER_OTP_LANDING_KEY)).toBe("1");
    expect(sessionStorage.getItem("skipwait:employee-sign-in-email")).toBe("employee@acme.com");
    expect(sessionStorage.getItem("skipwait:company-coverage-invite")).toBe("cov-acme-1");
    first.unmount();
    renderWithQuery(<Referrer />);
    await waitFor(() => expect(window.location.pathname).toBe("/inbox"));
    const enrollment = { email: "employee@acme.com", inviteCode: "cov-acme-1" };
    expect(enrollBodies).toEqual([enrollment, enrollment]);
    expect(sessionStorage.getItem(REFERRER_OTP_LANDING_KEY)).toBeNull();
    expect(sessionStorage.getItem("skipwait:company-coverage-invite")).toBeNull();
  });
});
