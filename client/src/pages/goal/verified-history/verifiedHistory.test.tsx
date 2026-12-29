// @vitest-environment jsdom
// VERIFIED-history (D-553): /verified-history owner page and /history/:token public page.
// Fictional data only; every fetch is stubbed.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import GoalVerifiedHistory, { GOAL_PAGE } from "./GoalVerifiedHistory";
import GoalVerifiedHistoryPublic from "./GoalVerifiedHistoryPublic";

const { auth, routeParams } = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: true },
  routeParams: { token: "a".repeat(32) },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useRoute: () => [true, routeParams],
}));

const TOKEN = "a".repeat(32);
const URL_VALUE = `https://skipwait.me/history/${TOKEN}`;
const ENTRIES = [
  { companyName: "Acme Example", verifiedFrom: "2023-01-10", verifiedUntil: null },
  { companyName: "Beta Works", verifiedFrom: "2021-04-01", verifiedUntil: "2022-12-31" },
];
const ME_NONE = { entries: ENTRIES, share: { status: "none", url: null, expiresAt: null } };
const ME_ACTIVE = { entries: ENTRIES, share: { status: "active", url: URL_VALUE, expiresAt: "2027-01-17T10:00:00.000Z" } };
const ME_REVOKED = { entries: ENTRIES, share: { status: "revoked", url: null, expiresAt: null } };
const ME_EXPIRED = { entries: ENTRIES, share: { status: "expired", url: null, expiresAt: "2026-12-16T10:00:00.000Z" } };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  auth.isLoaded = true; auth.isSignedIn = true;
  routeParams.token = TOKEN;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("/verified-history (VERIFIED-history owner page)", () => {
  it("signed out keeps its goal line, one next step and one black commit and fetches nothing", () => {
    auth.isSignedIn = false;
    const { container } = render(<GoalVerifiedHistory />);
    assertGoalPage(container, GOAL_PAGE);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Your verified work history.");
    expect(screen.getByRole("link", { name: "Sign in with your work email" }).getAttribute("href")).toBe("/refer?returnTo=%2Fverified-history");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows an honest empty state with the verify action when no work email is proved", async () => {
    fetchMock.mockResolvedValueOnce(json({ entries: [], share: { status: "none", url: null, expiresAt: null } }));
    const { container } = render(<GoalVerifiedHistory />);
    await screen.findByText("No verified work history yet.");
    assertGoalPage(container, GOAL_PAGE);
    expect(screen.getByRole("link", { name: "Verify your work email" }).getAttribute("href")).toBe("/verify?returnTo=%2Fverified-history");
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/verified-history/me");
  });

  it("keeps the goal contract while loading and recovers through Try again", async () => {
    let resolveFirst: ((value: Response) => void) | undefined;
    fetchMock.mockReturnValueOnce(new Promise<Response>(resolve => { resolveFirst = resolve; }));
    const { container } = render(<GoalVerifiedHistory />);
    await screen.findByText("Checking the companies you proved with a work-email code.");
    assertGoalPage(container, GOAL_PAGE);
    cleanup();
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(json({ error: "temporarily_unavailable" }, 503));
    fetchMock.mockResolvedValueOnce(json(ME_NONE));
    render(<GoalVerifiedHistory />);
    await screen.findByRole("alert");
    expect(screen.getByText("We could not load your verified work history. Check your connection and try again.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "Acme Example" });
    expect(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/verified-history/me")).toHaveLength(2);
    void resolveFirst;
  });

  it("lists verified companies with date ranges, creates an expiring link, copies it and revokes it", async () => {
    let active = false;
    let revoked = false;
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/verified-history/share" && init?.method === "POST") {
        expect(JSON.parse(String(init.body))).toEqual({ expiresInDays: 7 });
        active = true;
        return json(ME_ACTIVE);
      }
      if (url === "/api/verified-history/share/revoke" && init?.method === "POST") {
        revoked = true;
        return json(ME_REVOKED);
      }
      if (url === "/api/verified-history/me") return json(active && !revoked ? ME_ACTIVE : ME_NONE);
      throw new Error(`unexpected fetch ${url}`);
    });
    const { container } = render(<GoalVerifiedHistory />);
    await screen.findByRole("heading", { name: "Acme Example" });
    assertGoalPage(container, GOAL_PAGE);
    expect(screen.getByText("Jan 2023 – present")).toBeTruthy();
    expect(screen.getByText("Apr 2021 – Dec 2022")).toBeTruthy();
    expect(screen.getByText(/Only you can see this page/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Link expires after"), { target: { value: "7" } });
    fireEvent.click(screen.getByRole("button", { name: "Create share link" }));
    await screen.findByLabelText("Share link");
    assertGoalPage(container, GOAL_PAGE);
    expect((screen.getByLabelText("Share link") as HTMLInputElement).value).toBe(URL_VALUE);
    expect(screen.getByText(/active until 17 Jan 2027/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the shared page" }).getAttribute("href")).toBe(URL_VALUE);
    expect(screen.getByText(/never your email, colleagues, requests or outcomes/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await screen.findByText("Link copied.");
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(URL_VALUE);

    fireEvent.click(screen.getByRole("button", { name: "Revoke link" }));
    await screen.findByRole("button", { name: "Create share link" });
    expect(screen.getByText(/revoked and no longer works/)).toBeTruthy();
    expect(screen.queryByLabelText("Share link")).toBeNull();
  });

  it("gives the Open the shared page link a 44px phone hit area", async () => {
    fetchMock.mockResolvedValueOnce(json(ME_ACTIVE));
    render(<GoalVerifiedHistory />);
    await screen.findByLabelText("Share link");
    const link = screen.getByRole("link", { name: "Open the shared page" });
    expect(link.className.split(/\s+/)).toContain("g-hit");
    expect(link.getAttribute("href")).toBe(URL_VALUE);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("shows an expired link as expired with a fresh create action", async () => {
    fetchMock.mockResolvedValueOnce(json(ME_EXPIRED));
    render(<GoalVerifiedHistory />);
    await screen.findByText(/expired on 16 Dec 2026/);
    expect(screen.getByRole("button", { name: "Create share link" })).toBeTruthy();
  });

  it("names the offline state and keeps a retry available", async () => {
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    fetchMock.mockResolvedValueOnce(json({ error: "temporarily_unavailable" }, 503));
    render(<GoalVerifiedHistory />);
    await screen.findByRole("alert");
    expect(screen.getByText(/You’re offline/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("/history/:token (public verified work history page)", () => {
  it("shows only employer names and verified date ranges, with no personal data", async () => {
    fetchMock.mockResolvedValueOnce(json({ entries: ENTRIES }));
    render(<GoalVerifiedHistoryPublic />);
    await screen.findByRole("heading", { name: "Verified work history." });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/verified-history/public/${TOKEN}`);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
    expect(screen.getByRole("heading", { name: "Acme Example" })).toBeTruthy();
    expect(screen.getByText("Jan 2023 – present")).toBeTruthy();
    expect(screen.getByText("Apr 2021 – Dec 2022")).toBeTruthy();
    expect(screen.getByText(/Only the employer names and verified date ranges are shared/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/@|acme\.com|userId|@acme/i);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("shows one honest unavailable state for an unknown, revoked, expired or malformed link", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "not_available" }, 404));
    render(<GoalVerifiedHistoryPublic />);
    await screen.findByRole("heading", { name: "This work history link is not available." });
    expect(screen.getByText(/revoked, expired or mistyped/)).toBeTruthy();
    cleanup();
    fetchMock.mockClear();
    routeParams.token = "nope";
    render(<GoalVerifiedHistoryPublic />);
    await screen.findByRole("heading", { name: "This work history link is not available." });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("gives the What is SkipWait? link a 44px phone hit area in the loaded state", async () => {
    fetchMock.mockResolvedValueOnce(json({ entries: ENTRIES }));
    render(<GoalVerifiedHistoryPublic />);
    await screen.findByRole("heading", { name: "Verified work history." });
    const link = screen.getByRole("link", { name: "What is SkipWait?" });
    expect(link.className.split(/\s+/)).toContain("g-hit");
    expect(link.getAttribute("href")).toBe("/");
  });

  it("gives the What is SkipWait? link a 44px phone hit area in the unavailable state", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "not_available" }, 404));
    render(<GoalVerifiedHistoryPublic />);
    await screen.findByRole("heading", { name: "This work history link is not available." });
    const link = screen.getByRole("link", { name: "What is SkipWait?" });
    expect(link.className.split(/\s+/)).toContain("g-hit");
    expect(link.getAttribute("href")).toBe("/");
  });

  it("retries a network error and reports offline", async () => {
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    fetchMock.mockResolvedValueOnce(json({ error: "temporarily_unavailable" }, 503));
    fetchMock.mockResolvedValueOnce(json({ entries: ENTRIES }));
    render(<GoalVerifiedHistoryPublic />);
    await screen.findByRole("heading", { name: "We could not load this shared work history." });
    expect(screen.getByText(/You’re offline/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Verified work history." })).toBeTruthy());
  });
});
