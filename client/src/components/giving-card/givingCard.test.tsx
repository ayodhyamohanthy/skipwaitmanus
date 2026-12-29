// @vitest-environment jsdom
// GIVING-card (D-557): the public card, owner settings and beside-name states.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { GivingCard } from "./GivingCard";
import { GivingCardBesideName, GivingCardPublic, givingCardSourcePath } from "./GivingCardPublic";
import { GivingCardSettings } from "./GivingCardSettings";
import { GivingCardShareLine } from "./GivingCardShareLine";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue("test-token") }),
}));

const CARD = {
  counts: {
    referred: { total: 30, verified: 12, reported: 18 },
    interviews: { total: 12, verified: 4, reported: 8 },
    hired: { total: 5, verified: 0, reported: 5 },
  },
  asOf: "2026-12-18",
};
const OWNER = {
  settings: { enabled: true, showOnLink: true, showOnLinkedIn: true, showBesideName: true },
  card: CARD,
  shareUrl: "https://skipwait.me/refer/acme/asia",
};
const ok = (payload: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => payload });

beforeEach(() => {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => undefined) } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("GivingCard (D-557)", () => {
  it("renders the D-557 headline and each count's verified/reported backing, never a rank or badge", () => {
    render(<GivingCard card={CARD} showPrivacyLine />);
    expect(screen.getByText("Referred 30 \u00b7 12 interviews \u00b7 5 hired")).toBeTruthy();
    expect(screen.getByText(/12 verified, 18 reported/)).toBeTruthy();
    expect(screen.getByText(/4 verified, 8 reported/)).toBeTruthy();
    expect(screen.getByText("reported")).toBeTruthy();
    expect(screen.getByText(/Never ranked, sorted or badged/)).toBeTruthy();
    expect(screen.getByRole("region", { name: "Giving record" }).textContent).not.toMatch(/leaderboard|\bscore\b|\brank\s*#/i);
  });

  it("keeps an honest zero card", () => {
    render(<GivingCard card={{ counts: { referred: { total: 0, verified: 0, reported: 0 }, interviews: { total: 0, verified: 0, reported: 0 }, hired: { total: 0, verified: 0, reported: 0 } }, asOf: "2026-12-18" }} />);
    expect(screen.getByText("Referred 0 \u00b7 0 interviews \u00b7 0 hired")).toBeTruthy();
    expect(screen.queryByText(/\b\d+ verified\b/)).toBeNull();
  });
});

describe("GivingCardShareLine (D-557)", () => {
  it("shows the truthful LinkedIn line and copies it", async () => {
    render(<GivingCardShareLine card={CARD} shareUrl="https://skipwait.me/refer/acme/asia" />);
    const line = screen.getByText(/My SkipWait giving record:/).textContent ?? "";
    expect(line).toContain("Referred 30 (12 verified, 18 reported)");
    expect(line).toContain("5 hired (reported)");
    expect(screen.getByRole("link", { name: "Share on LinkedIn" }).getAttribute("href")).toBe(`https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(line)}`);
    fireEvent.click(screen.getByRole("button", { name: "Copy LinkedIn line" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Copied"));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(line);
  });

  it("says the copy is unavailable when the clipboard write is refused (D-3502)", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => { throw new Error("denied"); }) } });
    render(<GivingCardShareLine card={CARD} shareUrl="https://skipwait.me/refer/acme/asia" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy LinkedIn line" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Copy is unavailable in this browser. Select the line above and copy it.");
    expect(screen.queryByText("Copied")).toBeNull();
    expect(screen.queryByText("Copied to your clipboard.")).toBeNull();
    expect(screen.getByRole("button", { name: "Copy LinkedIn line" })).toBeTruthy();
  });

  it("shows the same failure sentence when navigator.clipboard is missing (D-3502)", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    render(<GivingCardShareLine card={CARD} shareUrl="https://skipwait.me/refer/acme/asia" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy LinkedIn line" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Copy is unavailable in this browser. Select the line above and copy it.");
    expect(screen.queryByText("Copied")).toBeNull();
    expect(screen.getByRole("button", { name: "Copy LinkedIn line" })).toBeTruthy();
  });

  it("clears the failure sentence when a later copy succeeds (D-3502)", async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValueOnce(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<GivingCardShareLine card={CARD} shareUrl="https://skipwait.me/refer/acme/asia" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy LinkedIn line" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy LinkedIn line" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Copied"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("says what is missing when there is no link yet", () => {
    render(<GivingCardShareLine card={CARD} shareUrl={null} />);
    expect(screen.getByText(/Create your referral link or public page/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy LinkedIn line" })).toBeNull();
  });
});

describe("GivingCardPublic / GivingCardBesideName (D-557)", () => {
  it("builds encoded read paths for every placement", () => {
    expect(givingCardSourcePath({ kind: "link", linkCode: "abc" })).toBe("/api/giving-card/link/abc");
    expect(givingCardSourcePath({ kind: "vanity", companySlug: "acme", vanityAlias: "asia" })).toBe("/api/giving-card/vanity/acme/asia");
    expect(givingCardSourcePath({ kind: "handle", handle: "asha-r" })).toBe("/api/giving-card/profile/asha-r");
    expect(givingCardSourcePath({ kind: "request", requestId: 9 })).toBe("/api/giving-card/request/9");
  });

  it("renders the card on the referrer's link when the API returns it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ card: CARD })));
    render(<GivingCardPublic source={{ kind: "link", linkCode: "abc" }} />);
    expect(await screen.findByText("Referred 30 \u00b7 12 interviews \u00b7 5 hired")).toBeTruthy();
    expect(vi.mocked(fetch)).toHaveBeenCalledWith("/api/giving-card/link/abc", expect.objectContaining({ credentials: "include" }));
  });

  it("renders nothing for a non-opted-in referrer (404) so nobody is shown or compared", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ error: "This giving card is not available." }, 404)));
    const { container } = render(<GivingCardPublic source={{ kind: "vanity", companySlug: "acme", vanityAlias: "asia" }} />);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("shows a retryable status on an outage, never a fabricated card", async () => {
    let fail = true;
    vi.stubGlobal("fetch", vi.fn(async () => fail ? ok({ error: "down" }, 503) : ok({ card: CARD })));
    render(<GivingCardPublic source={{ kind: "handle", handle: "asia" }} />);
    expect(await screen.findByText(/The giving record is unavailable/)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Referred 30 \u00b7 12 interviews \u00b7 5 hired")).toBeTruthy();
  });

  it("beside the referrer's name in a conversation sends the session token", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ card: CARD })));
    render(<GivingCardBesideName requestId={42} />);
    expect(await screen.findByText("Referred 30 \u00b7 12 interviews \u00b7 5 hired")).toBeTruthy();
    const call = vi.mocked(fetch).mock.calls[0];
    expect(call[0]).toBe("/api/giving-card/request/42");
    expect(call[1]).toMatchObject({ credentials: "include", headers: { Authorization: "Bearer test-token" } });
  });
});

describe("GivingCardSettings (D-557)", () => {
  it("shows a loading state, then opt-in controls, the preview and the share line", async () => {
    let resolve: (value: unknown) => void = () => {};
    const fetchMock = vi.fn(() => new Promise(r => { resolve = r; }));
    vi.stubGlobal("fetch", fetchMock);
    render(<GivingCardSettings />);
    expect(screen.getByText("GIVING CARD")).toBeTruthy();
    expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    resolve(ok(OWNER));
    expect(await screen.findByRole("checkbox", { name: "Share my giving card publicly" })).toHaveProperty("checked", true);
    expect(screen.getByText(/Off by default\. Turn it off at any time\./)).toBeTruthy();
    expect(screen.getByText("Referred 30 \u00b7 12 interviews \u00b7 5 hired")).toBeTruthy();
    expect(screen.getByText(/My SkipWait giving record:/)).toBeTruthy();
  });

  it("saves the chosen places through PUT and reports the saved state", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    let current = OWNER;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (init?.method === "PUT") {
        current = { ...OWNER, settings: JSON.parse(String(init.body)) };
        return ok(current);
      }
      return ok(current);
    }));
    render(<GivingCardSettings />);
    const publicCheck = await screen.findByRole("checkbox", { name: "Share my giving card publicly" });
    fireEvent.click(screen.getByRole("checkbox", { name: "In my LinkedIn share line" }));
    fireEvent.click(publicCheck);
    fireEvent.click(screen.getByRole("button", { name: "Save giving card" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Your card is hidden."));
    const put = calls.find(call => call.init?.method === "PUT");
    expect(put?.url).toBe("/api/giving-card/me");
    expect(JSON.parse(String(put?.init?.body))).toEqual({ enabled: false, showOnLink: true, showOnLinkedIn: false, showBesideName: true });
  });

  it("shows an honest error and retries, keeping no stale card", async () => {
    let fail = true;
    vi.stubGlobal("fetch", vi.fn(async () => fail ? ok({ error: "Verify your company email to share your giving card." }, 403) : ok(OWNER)));
    render(<GivingCardSettings />);
    expect(await screen.findByText(/We could not load your giving card\./)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Referred 30 \u00b7 12 interviews \u00b7 5 hired")).toBeTruthy();
  });

  it("shows an offline state without stale figures and reloads on reconnect", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok(OWNER)));
    render(<GivingCardSettings />);
    expect(await screen.findByText("Referred 30 \u00b7 12 interviews \u00b7 5 hired")).toBeTruthy();
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    fireEvent(window, new Event("offline"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/offline/i));
    expect(screen.queryByText("Referred 30 \u00b7 12 interviews \u00b7 5 hired")).toBeNull();
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
    fireEvent(window, new Event("online"));
    expect(await screen.findByText("Referred 30 \u00b7 12 interviews \u00b7 5 hired")).toBeTruthy();
  });

  it("treats a malformed payload as an error instead of rendering invented fields", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ settings: { enabled: true }, card: {} })));
    render(<GivingCardSettings />);
    expect((await screen.findByRole("alert")).textContent).toContain("We could not load your giving card.");
  });

  it("gives all four checkbox labels a 44px phone target (D-4602)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok(OWNER)));
    render(<GivingCardSettings />);
    const boxes = await screen.findAllByRole("checkbox");
    expect(boxes).toHaveLength(4);
    for (const box of boxes) {
      expect(box.closest("label")?.className ?? "").toContain("max-gdesk:min-h-11");
    }
  });
});
