// @vitest-environment jsdom
// Goal inbox (D-048-p3-inbox): the page contract (one goal line, one next-step
// block with the page's only black commit), the waiting-on-you hierarchy,
// dot+text status, the /thread list alias, pre-acceptance privacy (no seeker
// identity before a referrer's own acceptance), loading, empty, error, partial,
// filtered and offline states. The data contract is the shared inboxThreads
// model, so these tests pin exactly the API calls the kit page makes.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import UnifiedInbox from "./UnifiedInbox";
import { ThreadListAlias } from "./ThreadAlias";
import { assertGoalPage } from "@/test/goalPageContract";
// Resolve the route's dependencies before testing inbox behavior through its lazy wrapper.
import "./goal/inbox/GoalInbox";

const { authState, accessState, go } = vi.hoisted(() => ({
  authState: { isSignedIn: true },
  accessState: { status: "unverified" as string },
  go: vi.fn(),
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: authState.isSignedIn, userId: "u1", getToken: vi.fn().mockResolvedValue("t"), openSignIn: vi.fn() }),
  useUser: () => ({ user: { id: "u1", emailAddresses: [{ emailAddress: "seeker@example.com" }] } }),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/inbox", go],
  useRoute: () => [false, {}],
  Redirect: () => null,
}));
vi.mock("@/hooks/useReferrerAccess", async () => {
  const { useQuery } = await import("@tanstack/react-query");
  // Same query key as the real hook, so the step-up's invalidation re-reads the verdict and the inbox opens in place.
  const key = (userId: string | null) => ["referrer-access", userId] as const;
  return {
    referrerAccessKey: key,
    useReferrerAccess: () => {
      // Observe the same query key the step-up invalidates (so confirming the code re-renders the page), and read
      // the verdict from the mutable accessState this test controls.
      useQuery({ queryKey: key("u1"), queryFn: async () => accessState.status, staleTime: 0 });
      const status = accessState.status;
      return status === "verified"
        ? { status: "verified", access: { verified: true, domain: "quillmint.com", companyName: "Quillmint", companyInitials: "QU" } }
        : status === "code_required"
          ? { status: "code_required", access: { verified: true, domain: "quillmint.com", companyName: "Quillmint", companyInitials: "QU", codeRequired: true } }
          : status === "checking"
            ? { status: "checking" }
            : status === "error"
              ? { status: "error", error: new Error("verification check failed"), retrying: false, retry: vi.fn() }
              : { status: "unverified", access: { verified: false } };
    },
  };
});
vi.mock("@/components/AppShell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <div data-testid="app-shell">{children}</div> }));

const GOAL_LINE = "Keep your referrals moving.";
const queryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const Page = () => <QueryClientProvider client={queryClient()}><UnifiedInbox /></QueryClientProvider>;

const now = new Date().toISOString();
const askingRow = (id: number, extra: Record<string, unknown> = {}) => ({ id, title: `Product Designer ${id}`, companyDomain: "quillmint.com", companyName: "Quillmint", companyInitials: "QU", status: "approved", referrerId: 42, unreadMessageCount: 0, updatedAt: now, ...extra });
const referringRow = (id: number, extra: Record<string, unknown> = {}) => ({ id, companyDomain: "quillmint.com", companyName: "Quillmint", companyInitials: "QU", status: "pending", unreadMessageCount: 0, jobTitle: "Backend Engineer", updatedAt: now, ...extra });

function stubFetch(handler: (url: string, init?: RequestInit) => unknown) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    // BUG-2077: the referring side's one call, answered from the same handler as the two separate lists; a list the
    // handler fails is missing from it, so the page reads that list separately.
    if (String(url).includes("/api/referrer/home-bundle")) {
      const list = (scope: string) => { const body = handler(`/api/company-referrals/inbox?scope=${scope}`, init); return body && typeof body === "object" && "__status" in body ? null : body ?? null; };
      const verified = accessState.status === "verified";
      return { ok: true, status: 200, json: async () => ({ access: { verifiedCompanyAccess: verified, workEmailDomain: verified ? "quillmint.com" : null }, inboxNew: verified ? list("new") : null, inboxSaved: verified ? list("saved") : null, inboxCompleted: verified ? list("completed") : null, failed: [] }) };
    }
    const body = handler(String(url), init) as { __status?: number } | undefined;
    if (body && typeof body === "object" && "__status" in body) return { ok: false, status: body.__status, json: async () => ({ error: (body as { error?: string }).error }) };
    return { ok: true, status: 200, json: async () => body ?? {} };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** jsdom's navigator.onLine is a getter; the page reads it through useOnlineStatus. */
function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => value });
}

const nextStepBlock = () => screen.getByRole("heading", { name: "Your next step" }).closest("section") as HTMLElement;

beforeEach(() => { authState.isSignedIn = true; accessState.status = "unverified"; go.mockClear(); setOnline(true); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("goal inbox", () => {
  it("meets the goal page contract and puts the unread conversation first", async () => {
    stubFetch((url) => {
      if (url.includes("/api/company-referrals/mine")) return { requests: [askingRow(5, { unreadMessageCount: 2 }), askingRow(7, { status: "pending", referrerId: null, queueStatus: "available_for_review" })] };
      return { requests: [] };
    });
    const { container } = render(<Page />);
    const reply = await screen.findByRole("link", { name: "Reply" });
    expect(reply.getAttribute("href")).toBe("/conversation/5");
    // One h1 with the goal line, one next-step block, one black commit inside it, no kit classes.
    expect(() => assertGoalPage(container, { goalLine: GOAL_LINE })).not.toThrow();
    // Review finding 3: the target is named once; the detail carries the count.
    expect(within(nextStepBlock()).getAllByText(/Quillmint/).length).toBe(1);
    expect(within(nextStepBlock()).getByText("2 unread messages.")).toBeTruthy();
    // Waiting-on-you hierarchy and dot+text status, never kit pills.
    expect(screen.getByRole("heading", { name: /Waiting on you/ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Waiting on them/ })).toBeTruthy();
    expect(screen.getByText("Accepted")).toBeTruthy();
    expect(screen.getByText("Waiting")).toBeTruthy();
    expect(screen.getByRole("link", { name: /2 unread/ })).toBeTruthy();
  });

  it("keeps withdrawn, closed, declined and expired requests out of the active inbox groups", async () => {
    stubFetch((url) => {
      if (url.includes("/api/company-referrals/mine")) return {
        requests: [
          askingRow(1, { status: "withdrawn", referrerId: null }),
          askingRow(2, { status: "closed", referrerId: null }),
          askingRow(3, { status: "declined", referrerId: 42 }),
          askingRow(4, { status: "pending", referrerId: null, queueStatus: "available_for_review" }),
        ],
      };
      return { requests: [] };
    });
    render(<Page />);
    expect(await screen.findByText(/Product Designer 4/)).toBeTruthy();
    expect(screen.queryByText("Withdrawn")).toBeNull();
    expect(screen.queryByText("Closed")).toBeNull();
    expect(screen.queryByText("Declined")).toBeNull();
    expect(screen.queryByRole("link", { name: /Product Designer 1/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Product Designer 2/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^All.*1/ }) ?? screen.getByRole("button", { name: /^All/ })).toBeTruthy();
  });

  it("gives a verified referrer with no conversations a role-aware empty state that never says Find a referrer", async () => {
    accessState.status = "verified";
    stubFetch(() => ({ requests: [] }));
    render(<Page />);
    expect(await screen.findByText("No conversations yet.")).toBeTruthy();
    const cta = screen.getByRole("link", { name: "Review new referral requests" });
    expect(cta.getAttribute("href")).toBe("/queue");
    expect(screen.queryByRole("link", { name: "Find a referrer" })).toBeNull();
  });

  it("shows the loading skeleton while the lists are still in flight, never an empty inbox", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(<Page />);
    const status = await screen.findByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(within(status).getByText("Loading your conversations…")).toBeTruthy();
    expect(screen.queryByText("No conversations yet.")).toBeNull();
  });

  it("gives a verified referrer the fresh ask to review and never shows seeker identity pre-acceptance", async () => {
    accessState.status = "verified";
    stubFetch((url) => {
      if (url.includes("/api/company-referrals/mine")) return { requests: [] };
      if (url.includes("scope=new")) return { requests: [referringRow(9)] };
      return { requests: [] };
    });
    render(<Page />);
    expect((await screen.findAllByText("Seeker · identity hidden")).length).toBeGreaterThan(0);
    expect(screen.getByText("New referral request")).toBeTruthy();
    const review = screen.getByRole("link", { name: "Review the request" });
    expect(review.getAttribute("href")).toBe("/conversation/9?from=inbox");
    // The list payload carries no seeker identity and the UI invents none.
    expect(screen.queryByText(/candidate/i)).toBeNull();
    expect(screen.getByRole("button", { name: /Referring/ })).toBeTruthy();
  });

  it("shows a saved pending request in the Inbox and its review next step, never 'Nothing needs you right now.'", async () => {
    accessState.status = "verified";
    stubFetch((url) => {
      if (url.includes("/api/company-referrals/mine")) return { requests: [] };
      if (url.includes("scope=saved")) return { requests: [referringRow(12)] };
      return { requests: [] };
    });
    render(<Page />);
    const review = await screen.findByRole("link", { name: "Review the request" });
    expect(review.getAttribute("href")).toBe("/conversation/12?from=inbox");
    expect(screen.getByRole("heading", { name: /Waiting on you/ })).toBeTruthy();
    expect(screen.getAllByTestId("goal-list-row").length).toBe(1);
    expect(screen.getByText("New referral request")).toBeTruthy();
    expect(screen.queryByText("Nothing needs you right now.")).toBeNull();
    // The saved ask is still identity-hidden until the referrer accepts it.
    expect(screen.queryByText(/candidate/i)).toBeNull();
  });

  it("shows fresh and saved pending requests together, deduplicated by id", async () => {
    accessState.status = "verified";
    stubFetch((url) => {
      if (url.includes("/api/company-referrals/mine")) return { requests: [] };
      if (url.includes("scope=new")) return { requests: [referringRow(9), referringRow(12)] };
      if (url.includes("scope=saved")) return { requests: [referringRow(12), referringRow(13)] };
      return { requests: [] };
    });
    render(<Page />);
    expect(await screen.findByRole("heading", { name: /Waiting on you/ })).toBeTruthy();
    expect(screen.getAllByTestId("goal-list-row").length).toBe(3);
    expect(screen.getAllByRole("link", { name: /Backend Engineer/ }).map(link => link.getAttribute("href")).sort()).toEqual(["/conversation/12?from=inbox", "/conversation/13?from=inbox", "/conversation/9?from=inbox"]);
  });

  it("gives the true empty state one black commit inside the next-step block", async () => {
    stubFetch(() => ({ requests: [] }));
    const { container } = render(<Page />);
    expect(await screen.findByText("No conversations yet.")).toBeTruthy();
    // Review finding 2: the empty state follows the one-black-commit pattern.
    expect(() => assertGoalPage(container, { goalLine: GOAL_LINE })).not.toThrow();
    const block = nextStepBlock();
    expect(block.className).toContain("border");
    const cta = screen.getByRole("link", { name: "Find a referrer" });
    expect(cta.getAttribute("href")).toBe("/explore");
    expect(block.contains(cta)).toBe(true);
    expect(container.querySelectorAll("[data-g-primary]").length).toBe(1);
  });

  it("turns a load failure into a visible retry, never an empty inbox", async () => {
    let calls = 0;
    const fetchMock = stubFetch((url) => {
      if (url.includes("/api/company-referrals/mine")) { calls += 1; return calls <= 2 ? { __status: 500, error: "boom" } : { requests: [askingRow(5)] }; }
      return { requests: [] };
    });
    const { container } = render(<Page />);
    expect(await screen.findByText(/We couldn't load your inbox/)).toBeTruthy();
    expect(screen.queryByText("No conversations yet.")).toBeNull();
    // Review finding 2 (#815): one honest reason plus the preserved-data line, never the server's sentence appended.
    expect(within(nextStepBlock()).getByText("We couldn't load your inbox.")).toBeTruthy();
    expect(within(nextStepBlock()).getByText("Your conversations are still there — nothing was lost.")).toBeTruthy();
    expect(within(nextStepBlock()).queryByText(/boom/)).toBeNull();
    // The failure still offers exactly one commitment: retry.
    expect(() => assertGoalPage(container, { goalLine: GOAL_LINE })).not.toThrow();
    const retry = screen.getByRole("button", { name: "Try again" });
    expect(nextStepBlock().contains(retry)).toBe(true);
    fireEvent.click(retry);
    expect(await screen.findByText(/Quillmint/)).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/mine")).length).toBeGreaterThanOrEqual(2);
  });

  it("keeps loaded rows visible when one source fails", async () => {
    accessState.status = "verified";
    stubFetch((url) => {
      if (url.includes("/api/company-referrals/mine")) return { requests: [askingRow(5)] };
      if (url.includes("scope=new")) return { __status: 500, error: "down" };
      return { requests: [] };
    });
    render(<Page />);
    expect(await screen.findByText("Some conversations could not load.")).toBeTruthy();
    expect(screen.getByText(/Quillmint/)).toBeTruthy();
    expect(screen.queryByText(/We couldn't load your inbox/)).toBeNull();
  });

  it("names a dropped connection on one source in plain words and keeps the loaded rows", async () => {
    // REFER-inbox-impact-net (red first): the partial alert never shows the browser's raw "Failed to fetch".
    accessState.status = "verified";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/api/company-referrals/mine")) return { ok: true, status: 200, json: async () => ({ requests: [askingRow(5)] }) };
      throw new TypeError("Failed to fetch");
    }));
    render(<Page />);
    expect(await screen.findByText("Some conversations could not load.")).toBeTruthy();
    expect(screen.getByText("Unable to reach the server. Please check your connection and try again.")).toBeTruthy();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    expect(screen.getByText(/Quillmint/)).toBeTruthy();
  });

  it("does not retry an old referrer failure after verified access is lost", async () => {
    accessState.status = "verified";
    let mineReady = false;
    const fetchMock = stubFetch((url) => {
      if (url.includes("/api/company-referrals/mine")) return mineReady ? { requests: [askingRow(5)] } : { __status: 503, error: "Requests unavailable" };
      if (url.includes("scope=new")) return { __status: 503, error: "Referrer inbox unavailable" };
      return { requests: [] };
    });
    const client = queryClient();
    const { rerender } = render(<QueryClientProvider client={client}><UnifiedInbox /></QueryClientProvider>);
    await screen.findByText("We couldn't load your inbox.");
    const beforeRetry = fetchMock.mock.calls.filter(([url]) => /home-bundle|inbox\?scope=/.test(String(url))).length;
    expect(beforeRetry).toBeGreaterThan(0);
    accessState.status = "unverified";
    rerender(<QueryClientProvider client={client}><UnifiedInbox /></QueryClientProvider>);
    mineReady = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Quillmint/)).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => /home-bundle|inbox\?scope=/.test(String(url))).length).toBe(beforeRetry);
    expect(screen.queryByRole("button", { name: /^Referring/ })).toBeNull();
  });

  it("gates a signed-out visitor on one sign-in commit, offers the referrer work-email sign-in and fetches nothing", async () => {
    authState.isSignedIn = false;
    const fetchMock = stubFetch(() => ({ requests: [] }));
    const { container } = render(<Page />);
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy();
    const workEmail = screen.getByRole("link", { name: /sign in with your work email/i });
    expect(workEmail.getAttribute("href")).toBe("/refer?returnTo=%2Finbox");
    expect(() => assertGoalPage(container, { goalLine: GOAL_LINE })).not.toThrow();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/company-referrals")).length).toBe(0);
  });

  it("filters by search text and offers one honest next step when nothing matches", async () => {
    stubFetch((url) => {
      if (url.includes("/api/company-referrals/mine")) return { requests: [askingRow(5), askingRow(7, { companyDomain: "nordisk.io", companyName: "Nordisk", companyInitials: "NO" })] };
      return { requests: [] };
    });
    const { container } = render(<Page />);
    expect(await screen.findByText(/Nordisk/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search conversations"), { target: { value: "zzz" } });
    expect(await screen.findByText("No matching conversations.")).toBeTruthy();
    expect(() => assertGoalPage(container, { goalLine: GOAL_LINE })).not.toThrow();
    fireEvent.click(screen.getByRole("button", { name: "Show all conversations" }));
    expect(await screen.findByText(/Nordisk/)).toBeTruthy();
  });

  it("narrows the rendered rows to the search match, like the kit list (review finding 1 on #815)", async () => {
    stubFetch((url) => {
      if (url.includes("/api/company-referrals/mine")) return { requests: [askingRow(5), askingRow(7, { companyDomain: "nordisk.io", companyName: "Nordisk", companyInitials: "NO" })] };
      return { requests: [] };
    });
    render(<Page />);
    expect(await screen.findByText(/Nordisk/)).toBeTruthy();
    expect(screen.getAllByTestId("goal-list-row").length).toBe(2);
    fireEvent.change(screen.getByLabelText("Search conversations"), { target: { value: "Nordisk" } });
    await waitFor(() => expect(screen.getAllByTestId("goal-list-row").length).toBe(1));
    expect(screen.queryByText(/Quillmint/)).toBeNull();
  });

  it("never claims nothing needs you while the referrer's queue is still loading (review finding 2 on #815)", async () => {
    accessState.status = "verified";
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (String(url).includes("/api/company-referrals/mine")) return Promise.resolve({ ok: true, json: async () => ({ requests: [askingRow(5)] }) });
      return new Promise(() => {});
    }));
    render(<Page />);
    expect(await screen.findByText(/Quillmint/)).toBeTruthy();
    expect(screen.queryByText("Nothing needs you right now.")).toBeNull();
    expect(screen.getByText("Still checking for replies and new referral requests.")).toBeTruthy();
  });

  it("says it is offline and clears the notice on reconnect", async () => {
    stubFetch((url) => (url.includes("/api/company-referrals/mine") ? { requests: [askingRow(5)] } : { requests: [] }));
    render(<Page />);
    expect(await screen.findByText(/Quillmint/)).toBeTruthy();
    expect(screen.queryByText(/You're offline/)).toBeNull();

    setOnline(false);
    fireEvent(window, new Event("offline"));
    expect(await screen.findByText(/You're offline/)).toBeTruthy();
    // Reading still works offline: the loaded conversation stays.
    expect(screen.getByText(/Quillmint/)).toBeTruthy();

    setOnline(true);
    fireEvent(window, new Event("online"));
    await waitFor(() => expect(screen.queryByText(/You're offline/)).toBeNull());
  });

  it("uses referral-only words in every state it renders (D-180, review finding 1 on #815)", async () => {
    const retired = /\basks?\b/i;
    const states: Array<() => void> = [
      () => stubFetch((url) => (url.includes("/api/company-referrals/mine") ? { requests: [askingRow(5, { unreadMessageCount: 2 })] } : { requests: [] })),
      () => stubFetch(() => ({ requests: [] })),
      () => stubFetch((url) => (url.includes("/api/company-referrals/mine") ? { requests: [askingRow(5)] } : { requests: [] })),
      () => { accessState.status = "verified"; stubFetch((url) => (url.includes("scope=new") ? { requests: [referringRow(9)] } : { requests: [] })); },
    ];
    for (const arrange of states) {
      arrange();
      const { container, unmount } = render(<Page />);
      await screen.findByRole("heading", { name: "Your next step" });
      expect(container.textContent ?? "").not.toMatch(retired);
      unmount();
      accessState.status = "unverified";
    }
  });

  it("keeps the retired noun out of the owned source strings (D-180)", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    for (const file of ["goal/inbox/GoalInbox.tsx", "goal/inbox/inboxRows.tsx"]) {
      const source = readFileSync(resolve(__dirname, file), "utf8");
      const pattern = /"([^"\\]*)"|>([^<>{}]+)</g;
      const strings: string[] = [];
      for (let m = pattern.exec(source); m !== null; m = pattern.exec(source)) strings.push((m[1] ?? m[2] ?? "").trim());
      const visible = strings.filter(Boolean).filter(text => /\s/.test(text) || /^[A-Z]/.test(text));
      expect(visible.filter(text => /\basks?\b/i.test(text))).toEqual([]);
    }
  });

  it("renders the released inbox without a surface override", async () => {
    stubFetch((url) => (url.includes("/api/company-referrals/mine") ? { requests: [askingRow(5)] } : { requests: [] }));
    render(<Page />);
    const row = await screen.findByRole("link", { name: /^Your referrer · Quillmint\s*Accepted\s*Product Designer 5/ });
    expect(row.getAttribute("href")).toBe("/conversation/5");
    // WCAG 2.5.3 label in name (#1950, #2065): the row is named by the text a person sees, never a different aria-label.
    expect(row.hasAttribute("aria-label")).toBe(false);
    expect(screen.getByRole("heading", { level: 1, name: GOAL_LINE })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Your next step" })).toBeTruthy();
  });

  it("renders the same goal inbox through the /thread list alias", async () => {
    stubFetch((url) => (url.includes("/api/company-referrals/mine") ? { requests: [askingRow(5, { unreadMessageCount: 1 })] } : { requests: [] }));
    render(<QueryClientProvider client={queryClient()}><ThreadListAlias /></QueryClientProvider>);
    expect(await screen.findByText(GOAL_LINE)).toBeTruthy();
    expect(screen.getByTestId("app-shell")).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Reply" })).toBeTruthy();
  });

  it("says a row's unread count to screen readers inside the row's own name (#1950)", async () => {
    stubFetch((url) => (url.includes("/api/company-referrals/mine") ? { requests: [askingRow(5, { unreadMessageCount: 2 })] } : { requests: [] }));
    render(<Page />);
    const row = await screen.findByRole("link", { name: /^Your referrer · Quillmint.*2 unread$/ });
    expect(row.hasAttribute("aria-label")).toBe(false);
  });
});

// D-057 / D-901: a verified referrer signed in with a personal login (Google, personal email or password) has no
// work-email proof in this session. Every other referrer surface shows the in-session step-up; /inbox must too,
// never the seeker empty state, and the Referring side opens in place once the code is confirmed.
describe("goal inbox in a personal-login session", () => {
  it("shows the work-email step-up instead of the seeker empty state and fetches no referring data", async () => {
    accessState.status = "code_required";
    const fetchMock = stubFetch(() => ({ requests: [] }));
    render(<Page />);
    expect(await screen.findByText("Confirm you still work at Quillmint with a code to your work email.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Find a referrer" })).toBeNull();
    expect(screen.queryByText("No conversations yet.")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Referring/ })).toBeNull();
    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls.some(url => url.includes("/api/referrer/home-bundle") || url.includes("/api/company-referrals/inbox"))).toBe(false);
    expect(urls.some(url => url.includes("/api/auth/otp") || url.includes("/sign-in"))).toBe(false);
  });

  it("opens the Referring side in place after the work-email code is confirmed", async () => {
    accessState.status = "code_required";
    const fetchMock = stubFetch((url) => {
      if (url.endsWith("/api/referrer/step-up/send")) return { sent: true, challengeId: "c".repeat(43), expiresAt: "2026-12-20T12:10:00.000Z" };
      if (url.endsWith("/api/referrer/step-up/verify")) return { verified: true, expiresAt: "2026-12-21T00:00:00.000Z" };
      if (url.includes("/api/company-referrals/mine")) return { requests: [] };
      if (url.includes("scope=new")) return { requests: [referringRow(9)] };
      return { requests: [] };
    });
    render(<Page />);
    fireEvent.change(await screen.findByLabelText("Work email"), { target: { value: "ref@quillmint.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: "123456" } });
    accessState.status = "verified";
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("button", { name: /Referring/ })).toBeTruthy();
    expect(await screen.findByText("New referral request")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/auth/otp"))).toBe(false);
  });
});
