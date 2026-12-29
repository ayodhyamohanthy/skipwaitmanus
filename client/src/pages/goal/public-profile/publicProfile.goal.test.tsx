// @vitest-environment jsdom
// D-048-p3-public-profile (packet docs/plans/D-048-marketing.md §3-§5): /p/:handle
// through the unforced route entrypoint (D-332). This surface is
// privacy (Tier 1), so the tests pin the visibility contract hard: a private
// page says only that it is private (never a name, headline or piece), a
// missing handle is not called private, a failed read says so and retries, and
// the owner keeps the page's one real control - who can see it.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const authState = { isLoaded: true, isSignedIn: false };
const getToken = async () => "tok";
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ ...authState, getToken }),
  SignInButton: ({ children }: { children: React.ReactNode }) => <div data-testid="sign-in-button">{children}</div>,
}));
const routeState = { handle: "asha-r" };
vi.mock("wouter", () => ({
  useRoute: () => [true, { handle: routeState.handle }],
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a>,
}));

type Reply = { status: number; body: unknown } | "network";
const server = {
  calls: [] as { url: string; method: string; body: unknown; auth: string | undefined }[],
  profile: null as unknown,
  profileReply: null as Reply | null,
  putReply: null as Reply | null,
};

function respond(reply: { status: number; body: unknown }) {
  return { ok: reply.status >= 200 && reply.status < 300, status: reply.status, json: async () => reply.body } as Response;
}
function resolveReply(reply: Reply) {
  if (reply === "network") throw new TypeError("Failed to fetch");
  return respond(reply);
}

vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = (init?.method ?? "GET").toUpperCase();
  server.calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined, auth: (init?.headers as Record<string, string> | undefined)?.Authorization });
  if (url.startsWith("/api/p/") && method === "GET") return resolveReply(server.profileReply ?? { status: 200, body: { profile: server.profile } });
  if (url === "/api/profile/me" && method === "PUT") {
    if (server.putReply) return resolveReply(server.putReply);
    // The write stores profileVisibility; the public read returns it as `visibility`.
    const { profileVisibility, ...rest } = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    server.profile = { ...(server.profile as Record<string, unknown>), ...rest, ...(profileVisibility ? { visibility: profileVisibility } : {}) };
    return respond({ status: 200, body: { profile: server.profile } });
  }
  throw new Error(`unexpected fetch ${method} ${url}`);
}));

import PublicProfile from "@/pages/PublicProfile";
import { GOAL_PAGE } from "@/pages/goal/public-profile/GoalPublicProfile";
import { assertGoalPage } from "@/test/goalPageContract";

const primaries = () => document.querySelectorAll("[data-g-primary]");
const putCalls = () => server.calls.filter(call => call.method !== "GET");

const PIECES = [
  { id: 3, title: "Checkout redesign", kind: "case_study", source: "Behance", url: "https://example.com/checkout", pinned: true, visibleOnProfile: true },
  { id: 4, title: "Design system", kind: "project", source: "GitHub", url: null, pinned: false, visibleOnProfile: true },
];
const VISITOR = { visible: true, visibility: "public", isOwner: false, displayName: "Asha R.", headline: "Senior product designer", location: "Bengaluru", openTo: ["Product Designer", "UX Lead"], company: "Wipro", verifiedWork: { domain: "wipro.com", verifiedAt: "2026-01-01" }, handle: "asha-r", workItems: PIECES };

beforeAll(async () => { await import("@/pages/goal/public-profile/GoalPublicProfile"); }, 60_000);

beforeEach(() => {
  routeState.handle = "asha-r";
  server.calls = []; server.profile = VISITOR; server.profileReply = null; server.putReply = null;
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
});
afterEach(() => { cleanup(); Reflect.deleteProperty(navigator, "clipboard"); document.head.querySelectorAll('meta[name="robots"]').forEach(tag => tag.remove()); });

function setClipboard(value: unknown) {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const OWNER_PROFILE_URL = "https://skipwait.me/p/asha-r";

describe("goal /p/:handle", () => {
  it("renders the released page without a surface override", async () => {
    const { container } = render(<PublicProfile />);
    expect(await screen.findByRole("heading", { level: 1, name: "See Asha R.'s work." })).toBeTruthy();
    expect(container.querySelectorAll('[data-goal-page="public-profile"]')).toHaveLength(1);
  });

  it("opens with the person's goal line, their verified work and one black commit", async () => {
    const { container } = render(<PublicProfile />);
    expect(await screen.findByRole("heading", { level: 1, name: "See Asha R.'s work." })).toBeTruthy();
    expect(screen.getByTestId("goal-verified-mark").textContent).toBe("Verified at wipro.com via work email");
    expect(screen.getByText("Checkout redesign")).toBeTruthy();
    expect(screen.getByText("Design system")).toBeTruthy();
    expect(screen.getByText("Open to: Product Designer")).toBeTruthy();
    expect(container.querySelector('[data-goal-page="public-profile"]')).toBeTruthy();
    expect(primaries()).toHaveLength(1);
    expect(primaries()[0]?.textContent).toContain("Explore companies");
    expect(within(container.querySelector('section[aria-labelledby="goal-next-step-heading"]') as HTMLElement).getByText("Explore companies")).toBeTruthy();
    assertGoalPage(container, { goalLine: "See Asha R.'s work." });
  });

  it("never guesses a name when the name is a personal one: it uses the server's displayName only", async () => {
    server.profile = { ...VISITOR, displayName: undefined, headline: null, verifiedWork: null, workItems: [] };
    render(<PublicProfile />);
    expect(await screen.findByRole("heading", { level: 1, name: GOAL_PAGE.goalLine })).toBeTruthy();
    expect(document.body.textContent ?? "").not.toMatch(/undefined/);
  });

  it("private page: plain words, no name, headline, company or piece", async () => {
    server.profile = { visible: false, visibility: "private" };
    const { container } = render(<PublicProfile />);
    expect(await screen.findByRole("heading", { level: 1, name: "This profile is private." })).toBeTruthy();
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("Asha");
    expect(text).not.toContain("Checkout redesign");
    expect(text).not.toContain("wipro.com");
    expect(primaries()).toHaveLength(1);
    expect(primaries()[0]?.textContent).toContain("Explore companies");
    assertGoalPage(container, { goalLine: "This profile is private." });
  });

  it("an unknown handle says the link is not available, never that the profile is private", async () => {
    server.profileReply = { status: 404, body: { error: "This profile isn't available" } };
    render(<PublicProfile />);
    expect(await screen.findByRole("heading", { level: 1, name: "This profile isn't available." })).toBeTruthy();
    expect(screen.queryByText("This profile is private.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("a server error is an error with a retry, not a private page", async () => {
    server.profileReply = { status: 500, body: { error: "We couldn't load this profile" } };
    render(<PublicProfile />);
    expect((await screen.findByRole("alert")).textContent).toContain("We couldn't load this profile");
    expect(screen.queryByText("This profile is private.")).toBeNull();
  });

  it("an unreachable server says so in plain words and retries the read", async () => {
    server.profileReply = "network";
    render(<PublicProfile />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not reach skipwait\.me/);
    server.profileReply = null;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "See Asha R.'s work." })).toBeTruthy();
  });

  it("owner: changes who can see the page in place through the partial update", async () => {
    server.profile = { ...VISITOR, isOwner: true, visibility: "link" };
    const { container } = render(<PublicProfile />);
    expect(await screen.findByRole("heading", { level: 2, name: "Who can see this page" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Link only" })).toHaveProperty("ariaChecked", "true");
    fireEvent.click(screen.getByRole("radio", { name: "Private" }));
    await waitFor(() => expect(putCalls()).toHaveLength(1));
    expect(putCalls()[0]).toMatchObject({ url: "/api/profile/me", method: "PUT", body: { profileVisibility: "private" }, auth: "Bearer tok" });
    await waitFor(() => expect(screen.getByRole("radio", { name: "Private" })).toHaveProperty("ariaChecked", "true"));
    expect(primaries()).toHaveLength(1);
    expect(primaries()[0]?.textContent).toContain("Copy your link");
    assertGoalPage(container, { goalLine: "See Asha R.'s work." });
  });

  it("owner: a failed visibility save says so and keeps the saved choice", async () => {
    server.profile = { ...VISITOR, isOwner: true, visibility: "link" };
    server.putReply = { status: 500, body: { error: "We could not update who can see this page" } };
    render(<PublicProfile />);
    await screen.findByRole("radio", { name: "Link only" });
    fireEvent.click(screen.getByRole("radio", { name: "Private" }));
    expect((await screen.findByRole("alert")).textContent).toContain("We could not update who can see this page");
    expect(screen.getByRole("radio", { name: "Link only" })).toHaveProperty("ariaChecked", "true");
  });

  it("owner preview: Visitor hides the owner controls and only then shows the gate on a private page", async () => {
    server.profile = { ...VISITOR, isOwner: true, visibility: "private" };
    render(<PublicProfile />);
    expect(await screen.findByRole("heading", { level: 2, name: "Who can see this page" })).toBeTruthy();
    expect(screen.getByText("Checkout redesign")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Visitor" }));
    expect(await screen.findByRole("heading", { level: 1, name: "This profile is private." })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2, name: "Who can see this page" })).toBeNull();
    expect(document.body.textContent ?? "").not.toContain("Checkout redesign");
  });

  it("owner: a piece marked only-me stays off the page for visitors", async () => {
    server.profile = { ...VISITOR, isOwner: true, visibility: "link", workItems: [...PIECES, { id: 5, title: "Private sketchbook", kind: "project", source: null, url: null, pinned: false, visibleOnProfile: false }] };
    render(<PublicProfile />);
    expect(await screen.findByText("Private sketchbook")).toBeTruthy();
    expect(screen.getByText("Only you can see this")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Visitor" }));
    expect(await screen.findByText("Checkout redesign")).toBeTruthy();
    expect(screen.queryByText("Private sketchbook")).toBeNull();
  });

  it("offers native sharing only in the owner view when the browser supports it", async () => {
    const share = vi.fn(async () => undefined);
    const previous = Object.getOwnPropertyDescriptor(navigator, "share");
    Object.defineProperty(navigator, "share", { configurable: true, value: share });
    try {
      server.profile = { ...VISITOR, isOwner: true, visibility: "link" };
      render(<PublicProfile />);
      fireEvent.click(await screen.findByRole("button", { name: "Share…" }));
      expect(share).toHaveBeenCalledExactlyOnceWith({ title: "Asha R. on skipwait.me", url: "https://skipwait.me/p/asha-r" });
      fireEvent.click(screen.getByRole("tab", { name: "Visitor" }));
      expect(screen.queryByRole("button", { name: "Share…" })).toBeNull();
    } finally {
      if (previous) Object.defineProperty(navigator, "share", previous);
      else Reflect.deleteProperty(navigator, "share");
    }
  });

  it("offline: says edits are held and sends no visibility change", async () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    server.profile = { ...VISITOR, isOwner: true, visibility: "link" };
    render(<PublicProfile />);
    await screen.findByRole("radio", { name: "Link only" });
    expect(screen.getByTestId("goal-offline-state").textContent).toMatch(/offline/);
    fireEvent.click(screen.getByRole("radio", { name: "Private" }));
    expect(putCalls()).toHaveLength(0);
  });

  it("empty work is stated honestly for a visitor", async () => {
    server.profile = { ...VISITOR, workItems: [] };
    render(<PublicProfile />);
    expect(await screen.findByText("No work shared yet.")).toBeTruthy();
  });

  it("a link-only page asks search engines to stay away", async () => {
    server.profile = { ...VISITOR, visibility: "link" };
    render(<PublicProfile />);
    await screen.findByRole("heading", { level: 1, name: "See Asha R.'s work." });
    await waitFor(() => expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex"));
  });

  it("never names the retired nouns", async () => {
    server.profile = { ...VISITOR, isOwner: true, visibility: "link" };
    render(<PublicProfile />);
    await screen.findByRole("heading", { level: 2, name: "Who can see this page" });
    expect(document.body.textContent ?? "").not.toMatch(/\bcredits?\b|\bask\b/i);
  });

  // PUBLIC-frame-brand-target (D-13000): the frame's 26px brand home link is 44px tall on a phone.
  it("gives the brand home link a 44px phone target", async () => {
    render(<PublicProfile />);
    await screen.findByRole("heading", { level: 1, name: "See Asha R.'s work." });
    const home = screen.getByRole("link", { name: "skipwait.me home" });
    expect(home.getAttribute("href")).toBe("/");
    expect(home.className.split(/\s+/)).toContain("g-hit");
  });

  // PUBLIC-profile-copy-feedback (D-019/D-153): the owner's copy control reports success only after the clipboard write resolves.
  describe("owner copy link feedback", () => {
    const ownerProfile = () => { server.profile = { ...VISITOR, isOwner: true, visibility: "link" }; };

    it("shows manual-copy guidance when the clipboard is missing", async () => {
      Reflect.deleteProperty(navigator, "clipboard");
      ownerProfile();
      render(<PublicProfile />);
      const button = await screen.findByRole("button", { name: "Copy your link" });
      fireEvent.click(button);
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toMatch(/couldn't copy your link/i);
      expect(alert.textContent).toContain(OWNER_PROFILE_URL);
      expect(button.textContent).toBe("Copy your link");
      expect(screen.queryByRole("button", { name: "Link copied" })).toBeNull();
      expect(screen.queryByText("Your profile link is copied.")).toBeNull();
    });

    it("shows manual-copy guidance when the clipboard write is rejected", async () => {
      const writeText = vi.fn().mockRejectedValue(new Error("denied"));
      setClipboard({ writeText });
      ownerProfile();
      render(<PublicProfile />);
      fireEvent.click(await screen.findByRole("button", { name: "Copy your link" }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(OWNER_PROFILE_URL));
      expect((await screen.findByRole("alert")).textContent).toMatch(/couldn't copy your link/i);
      expect(screen.queryByRole("button", { name: "Link copied" })).toBeNull();
      expect(screen.queryByText("Your profile link is copied.")).toBeNull();
    });

    it("waits for the clipboard write to resolve before announcing success", async () => {
      const pending = deferred<void>();
      const writeText = vi.fn(() => pending.promise);
      setClipboard({ writeText });
      ownerProfile();
      render(<PublicProfile />);
      fireEvent.click(await screen.findByRole("button", { name: "Copy your link" }));
      expect(writeText).toHaveBeenCalledWith(OWNER_PROFILE_URL);
      await act(async () => { await Promise.resolve(); });
      expect(screen.queryByRole("button", { name: "Link copied" })).toBeNull();
      expect(screen.queryByText("Your profile link is copied.")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      await act(async () => { pending.resolve(); await pending.promise; });
      expect(await screen.findByRole("button", { name: "Link copied" })).toBeTruthy();
      expect(screen.getByText("Your profile link is copied.")).toBeTruthy();
    });

    it("confirms a resolved copy and clears the confirmation after 1.5 seconds", async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      setClipboard({ writeText });
      ownerProfile();
      render(<PublicProfile />);
      await screen.findByRole("button", { name: "Copy your link" });
      vi.useFakeTimers();
      try {
        fireEvent.click(screen.getByRole("button", { name: "Copy your link" }));
        await act(async () => { await Promise.resolve(); });
        expect(screen.getByRole("button", { name: "Link copied" })).toBeTruthy();
        expect(screen.getByText("Your profile link is copied.")).toBeTruthy();
        await act(async () => { vi.advanceTimersByTime(1500); });
        expect(screen.getByRole("button", { name: "Copy your link" })).toBeTruthy();
        expect(screen.queryByText("Your profile link is copied.")).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("clears the failed-copy notice on a successful retry", async () => {
      const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValueOnce(undefined);
      setClipboard({ writeText });
      ownerProfile();
      render(<PublicProfile />);
      fireEvent.click(await screen.findByRole("button", { name: "Copy your link" }));
      expect(await screen.findByRole("alert")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Copy your link" }));
      expect(await screen.findByRole("button", { name: "Link copied" })).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByText("Your profile link is copied.")).toBeTruthy();
    });
  });

  // PUBLIC-frame-brand-target (D-13000): the owner's You | Visitor tabs are 36px tall; on a phone they get 44px.
  it("gives the ViewAsToggle tabs a 44px phone height and keeps the 36px desktop height", async () => {
    server.profile = { ...VISITOR, isOwner: true, visibility: "link" };
    render(<PublicProfile />);
    await screen.findByRole("heading", { level: 2, name: "Who can see this page" });
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(2);
    for (const tab of tabs) {
      expect(tab.className.split(/\s+/)).toEqual(expect.arrayContaining(["min-h-9", "max-gdesk:min-h-11"]));
    }
  });
});
