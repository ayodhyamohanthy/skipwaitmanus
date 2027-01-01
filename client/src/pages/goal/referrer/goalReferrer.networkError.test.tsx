// @vitest-environment jsdom
// REFER-claimed-review-network-error-copy (D-900000000000000000000000000000000000000000000000000000000000000000000000000000000):
// on /referrer?request=<id> a dropped connection during the decision, auto-claim, enrollment, inbox read or
// access check shows the same plain offline/network sentences the initial read already uses (D-1345), never
// the browser's raw "Failed to fetch"; a server refusal keeps its own words.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Page from "./GoalReferrer";

type AccessState = {
  status: string;
  access?: { verified: boolean; domain: string; companyName: string; companyInitials: string };
  error?: Error;
  retrying?: boolean;
  retry?: () => void;
};
const VERIFIED: AccessState = { status: "verified", access: { verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "AC" } };
const { accessState, searchState } = vi.hoisted(() => ({
  accessState: { current: null as AccessState | null },
  searchState: { value: "request=77" },
}));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));
vi.mock("@/hooks/useReferrerAccess", () => ({
  referrerAccessKey: (userId: string | null) => ["referrer-access", userId],
  useReferrerAccess: () => accessState.current,
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "12", getToken: vi.fn().mockResolvedValue("t") }),
  useUser: () => ({ user: { id: "12", emailAddresses: [{ emailAddress: "p@acme.com", verification: { status: "verified" } }] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <button type="button">{children}</button>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer", vi.fn()],
  useSearch: () => searchState.value,
  Redirect: () => null,
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const pending = { id: 77, status: "pending", targetRoleUrl: "https://careers.acme.com/jobs/1", companyDomain: "acme.com", candidateName: null, attachments: [{ mimeType: "application/pdf", fileSize: 10 }] };
const NETWORK = "Unable to reach the server. Please check your connection and try again.";
const OFFLINE = "You are currently offline. Check your connection and try again.";

const setOnline = (online: boolean) => Object.defineProperty(window.navigator, "onLine", { configurable: true, value: online });
const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>);

function stubFetch(handlers: Record<string, (init?: RequestInit) => Response | Promise<Response>>) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    for (const [suffix, handler] of Object.entries(handlers)) {
      if (path.endsWith(suffix)) return handler(init);
    }
    if (path.includes("/api/notifications")) return reply({ notifications: [] });
    return new Promise<never>(() => undefined);
  }));
}

const claimedPage = (review: (init?: RequestInit) => Response | Promise<Response>, extra: Record<string, (init?: RequestInit) => Response | Promise<Response>> = {}) => stubFetch({
  "/api/company-referrals/77/review": review,
  "/api/company-referrals/77/pre-accept-question": () => reply({ state: "unavailable" }),
  "/api/company-referrals/77": () => reply({ request: pending }),
  ...extra,
});

beforeEach(() => {
  accessState.current = VERIFIED;
  searchState.value = "request=77";
  window.sessionStorage.clear();
  setOnline(true);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("claimed review decision on a dropped connection (REFER-claimed-review-network-error-copy)", () => {
  it("Approve referral with a fetch TypeError shows the plain network sentence, not Failed to fetch", async () => {
    claimedPage(() => { throw new TypeError("Failed to fetch"); });
    renderPage();
    fireEvent.click(await screen.findByRole("radio", { name: "I know their work" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /official process/ }));
    fireEvent.click(screen.getByRole("button", { name: /Approve referral/ }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(NETWORK);
    expect(alert.textContent).not.toContain("Failed to fetch");
  });

  it("Decline respectfully with a fetch TypeError shows the plain network sentence, not Failed to fetch", async () => {
    claimedPage(() => { throw new TypeError("Failed to fetch"); });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Decline respectfully" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(NETWORK);
    expect(alert.textContent).not.toContain("Failed to fetch");
  });

  it("the same action while offline shows the offline sentence", async () => {
    setOnline(false);
    claimedPage(() => { throw new TypeError("Failed to fetch"); });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Decline respectfully" }));
    expect((await screen.findByRole("alert")).textContent).toBe(OFFLINE);
  });

  it("a 409 server refusal keeps the server's own words", async () => {
    claimedPage(() => reply({ error: "This referral request can no longer be reviewed" }, 409));
    renderPage();
    fireEvent.click(await screen.findByRole("radio", { name: "I know their work" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /official process/ }));
    fireEvent.click(screen.getByRole("button", { name: /Approve referral/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("This referral request can no longer be reviewed");
  });
});

describe("claimed review claim and enrollment on a dropped connection", () => {
  it("a dropped auto-claim POST shows the plain network sentence, not Failed to fetch", async () => {
    claimedPage(() => { throw new TypeError("Failed to fetch"); }, {
      "/api/company-referrals/77/claim": () => { throw new TypeError("Failed to fetch"); },
    });
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(NETWORK);
    expect(alert.textContent).not.toContain("Failed to fetch");
    expect(screen.getByRole("button", { name: /Approve referral/ })).toBeTruthy();
  });

  it("a dropped enrollment POST shows the plain network sentence", async () => {
    searchState.value = "";
    window.sessionStorage.setItem("skipwait:employee-sign-in-email", "p@acme.com");
    stubFetch({
      "/api/company-referrals/verify-work-email": () => { throw new TypeError("Failed to fetch"); },
      "/api/company-referrals/inbox": () => reply({ requests: [] }),
    });
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(NETWORK);
    expect(alert.textContent).not.toContain("Failed to fetch");
  });

  it("a dropped inbox read on the workspace shows the plain network sentence", async () => {
    searchState.value = "";
    stubFetch({
      "/api/company-referrals/inbox": () => { throw new TypeError("Failed to fetch"); },
    });
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(NETWORK);
    expect(alert.textContent).not.toContain("Failed to fetch");
  });
});

describe("access check error body on a dropped connection", () => {
  it("shows the plain network sentence in the workspace and setup-dialog access error bodies", async () => {
    accessState.current = { status: "error", error: new TypeError("Failed to fetch"), retrying: false, retry: vi.fn() };
    vi.stubGlobal("fetch", vi.fn(async () => new Promise<never>(() => undefined)));
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not check your verification.");
    expect(alert.textContent).toContain(NETWORK);
    expect(alert.textContent).not.toContain("Failed to fetch");
    fireEvent.click(screen.getByRole("button", { name: /Set up as a referrer/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(NETWORK)).toBeTruthy();
    expect(within(dialog).queryByText(/Failed to fetch/)).toBeNull();
  });

  it("shows the offline sentence when the access check fails while offline", async () => {
    setOnline(false);
    accessState.current = { status: "error", error: new TypeError("Failed to fetch"), retrying: false, retry: vi.fn() };
    vi.stubGlobal("fetch", vi.fn(async () => new Promise<never>(() => undefined)));
    renderPage();
    expect((await screen.findByRole("alert")).textContent).toContain(OFFLINE);
  });
});
