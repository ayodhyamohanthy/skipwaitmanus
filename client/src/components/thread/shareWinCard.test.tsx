// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHARE_WIN_COPY, winCardLinkedIn, winCardText } from "@shared/shareWinCard";

const flag = vi.hoisted(() => ({ on: true }));
const auth = vi.hoisted(() => ({ getToken: vi.fn().mockResolvedValue("test-token") }));
const clarity = vi.hoisted(() => ({ trackClarityEvent: vi.fn() }));
const copyToast = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("@/lib/shareFlags", () => ({ get SHARE_WIN_CARD() { return flag.on; } }));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("@/lib/clarity", () => clarity);
vi.mock("sonner", () => copyToast);
import { ShareWinCard } from "./ShareWinCard";

const SHARE_URL = "https://skipwait.me/share-card/0123456789abcdef0123456789abcdef";
const input = { roleTitle: "Product Designer", companyName: "Quillmint", status: "approved" };
const requestId = 601;

const ok = (json: unknown, status = 200) => ({ ok: true, status, url: "", json: async () => json });
const fail = (status: number, error: string) => ({ ok: false, status, url: "", json: async () => ({ error }) });

function stubFetch(handler: (url: string, init?: RequestInit) => unknown) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => handler(String(input), init));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function clipboard(online = true) {
  const writeText = vi.fn(async (_text: string) => undefined);
  vi.stubGlobal("navigator", { ...navigator, onLine: online, clipboard: { writeText } });
  return writeText;
}

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><ShareWinCard {...input} requestId={requestId} /></QueryClientProvider>);
}

beforeEach(() => {
  flag.on = true;
  auth.getToken.mockResolvedValue("test-token");
  clarity.trackClarityEvent.mockReset();
  copyToast.toast.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ShareWinCard share link", () => {
  it("off: explains the link, makes it on copy, then copies LinkedIn text ending in the seeker's link", async () => {
    const writeText = clipboard();
    const fetchMock = stubFetch((url, init) => {
      if (url === `/api/referral-share-cards/${requestId}` && init?.method === "POST") return ok({ shareUrl: SHARE_URL, shareToken: "t".repeat(32), companyDomain: "acme.com", status: "accepted" }, 201);
      if (url === `/api/referral-share-cards/${requestId}`) return ok({ active: false, shareUrl: null });
      return fail(404, "not found");
    });
    renderCard();
    expect(await screen.findByText(SHARE_WIN_COPY.linkNote)).toBeTruthy();
    expect(screen.queryByText(SHARE_WIN_COPY.linkOn)).toBeNull();
    expect(screen.getByRole("button", { name: SHARE_WIN_COPY.copyLink })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: SHARE_WIN_COPY.copyLinkedIn }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toBe(winCardLinkedIn(input, SHARE_URL));
    expect(String(writeText.mock.calls[0][0]).endsWith(SHARE_URL)).toBe(true);
    await waitFor(() => expect(screen.getByText(SHARE_WIN_COPY.linkOn)).toBeTruthy());
    expect(screen.getByRole("button", { name: SHARE_WIN_COPY.turnOffLink })).toBeTruthy();
    expect(clarity.trackClarityEvent).toHaveBeenCalledWith("journey_share_link_copied");
    expect(JSON.stringify(clarity.trackClarityEvent.mock.calls)).not.toMatch(/Quillmint|Product Designer|0123456789abcdef|601/);
    expect(fetchMock.mock.calls.filter(([url]) => String(url) === `/api/referral-share-cards/${requestId}`)).toHaveLength(2);
  });

  it("on: shows the link is on, turns it off through the DELETE, and says so", async () => {
    const writeText = clipboard();
    const fetchMock = stubFetch((url, init) => {
      if (url === `/api/referral-share-cards/${requestId}` && init?.method === "DELETE") return ok({ revoked: true });
      if (url === `/api/referral-share-cards/${requestId}`) return ok({ active: true, shareUrl: SHARE_URL });
      return fail(404, "not found");
    });
    renderCard();
    expect(await screen.findByText(SHARE_WIN_COPY.linkOn)).toBeTruthy();
    expect(screen.queryByText(SHARE_WIN_COPY.linkNote)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: SHARE_WIN_COPY.turnOffLink }));
    expect(await screen.findByText(SHARE_WIN_COPY.linkTurnedOff)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: SHARE_WIN_COPY.turnOffLink })).toBeNull());
    expect(fetchMock.mock.calls.some(([url, init]) => String(url) === `/api/referral-share-cards/${requestId}` && init?.method === "DELETE")).toBe(true);
    expect(screen.getByText(SHARE_WIN_COPY.linkNote)).toBeTruthy();
    expect(clarity.trackClarityEvent).toHaveBeenCalledWith("journey_share_link_turned_off");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("error: says the reason in words, offers a retry, and copying still falls back to the homepage text", async () => {
    const writeText = clipboard();
    let getAttempts = 0;
    stubFetch((url, init) => {
      if (url === `/api/referral-share-cards/${requestId}` && init?.method === "POST") return fail(500, "We could not make your link right now");
      if (url === `/api/referral-share-cards/${requestId}`) { getAttempts += 1; return getAttempts === 1 ? fail(500, "We could not check your share link") : ok({ active: false, shareUrl: null }); }
      return fail(404, "not found");
    });
    renderCard();
    expect(await screen.findByText("We could not check your share link")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(SHARE_WIN_COPY.linkNote)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: SHARE_WIN_COPY.copyLinkedIn }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toBe(winCardLinkedIn(input));
    expect(String(writeText.mock.calls[0][0]).endsWith("https://skipwait.me")).toBe(true);
    expect((await screen.findByRole("alert")).textContent).toContain("We could not make your link right now");
    expect(clarity.trackClarityEvent).not.toHaveBeenCalled();
  });

  it("offline: says reconnect to make a link while the plain text copy still works", async () => {
    const writeText = clipboard(false);
    const fetchMock = stubFetch(() => { throw new Error("offline"); });
    renderCard();
    expect(screen.getByRole("status").textContent).toBe("Reconnect to make a link");
    const copyLink = screen.getByRole("button", { name: SHARE_WIN_COPY.copyLink });
    expect(copyLink.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: SHARE_WIN_COPY.copyText }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toBe(winCardText(input));
    fireEvent.click(copyLink);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows no card when the flag is off", () => {
    flag.on = false;
    stubFetch(() => ok({ active: false, shareUrl: null }));
    renderCard();
    expect(screen.queryByTestId("share-win-card")).toBeNull();
  });

  it("every control has an accessible name", async () => {
    clipboard();
    stubFetch(url => ok({ active: false, shareUrl: null }));
    renderCard();
    const card = await screen.findByTestId("share-win-card");
    for (const button of within(card).getAllByRole("button")) {
      expect((button.getAttribute("aria-label") ?? button.textContent ?? "").trim().length).toBeGreaterThan(0);
    }
  });
});
