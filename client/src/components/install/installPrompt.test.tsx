// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InstallPrompt, MOBILE_INSTALL_PROMPT, notifyInstallSuccess } from "./InstallPrompt";
import { InstalledAppBadge } from "./InstalledAppBadge";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { decideReview } from "@/lib/threadApi";
import { takePendingInstallSuccess } from "@/lib/appBadge";
import { attachInstallCapture, INSTALL_OFFERED_KEY } from "./installSupport";
import { resetInstallCapture } from "./installCapture";
import { useInstallMenuItem } from "./InstallMenuOffer";
const captureRace = vi.hoisted(() => ({ beforeSubscribe: null as null | (() => void) }));
vi.mock("./installCapture", async importOriginal => {
  const actual = await importOriginal<typeof import("./installCapture")>();
  return {
    ...actual,
    subscribeInstallPrompt: (listener: () => void) => {
      const hook = captureRace.beforeSubscribe;
      captureRace.beforeSubscribe = null;
      hook?.();
      return actual.subscribeInstallPrompt(listener);
    },
  };
});
const auth = vi.hoisted(() => ({ isSignedIn: true, userId: "1", getToken: vi.fn(async () => null) }));
const reads = vi.hoisted(() => ({ access: vi.fn(), asking: vi.fn(), referring: vi.fn() }));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("@/components/referrer-home/referrerData", () => ({ fetchCompanyAccess: reads.access }));
vi.mock("@/components/inbox/inboxThreads", () => ({ fetchAskingRows: reads.asking, fetchReferringRows: reads.referring }));

function device(width = 390, ios = false, installed = false) {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: query.includes("display-mode") ? installed : width < 641, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ios ? "iPhone AppleWebKit Safari/604.1" : "Android Chrome/140");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
}
function installEvent(prompt = vi.fn(async () => undefined)) {
  const event = new Event("beforeinstallprompt", { cancelable: true });
  Object.defineProperties(event, { prompt: { value: prompt }, userChoice: { value: Promise.resolve({ outcome: "accepted" }) } });
  act(() => { window.dispatchEvent(event); });
  return { event, prompt };
}
const success = () => act(() => { notifyInstallSuccess(); });
/** The phone More menu's install item, as GoalShell's bottom bar mounts it on every page. */
function MenuInstallItem() { useInstallMenuItem(true); return null; }
beforeEach(() => { localStorage.clear(); takePendingInstallSuccess(); captureRace.beforeSubscribe = null; device(); });
afterEach(() => { cleanup(); resetInstallCapture(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("install after a successful referral action", () => {
  it("is released on (MOBILE-install-release, D-459); the default mount offers it after a success", () => {
    expect(MOBILE_INSTALL_PROMPT).toBe(true);
    render(<InstallPrompt />);
    const { event } = installEvent(); success();
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByRole("dialog", { name: "Keep SkipWait one tap away" })).toBeTruthy();
  });
  it("switched back off (the rollback), does not suppress the browser or offer anything", () => {
    render(<InstallPrompt enabled={false} />);
    const { event } = installEvent(); success();
    expect(event.defaultPrevented).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("never offers installation on a first visit or before success", () => {
    render(<InstallPrompt enabled />); installEvent();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("calls the Android prompt only on a deliberate tap, once", async () => {
    render(<InstallPrompt enabled />);
    const { prompt } = installEvent(); success();
    expect(screen.getByRole("dialog", { name: "Keep SkipWait one tap away" })).toBeTruthy();
    expect(prompt).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Add to home screen" }));
    await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
  it("waits for browser eligibility when success arrives first", () => {
    render(<InstallPrompt enabled />); success();
    expect(screen.queryByRole("dialog")).toBeNull();
    installEvent(); expect(screen.getByRole("dialog")).toBeTruthy();
  });
  it("remembers dismissal across mounts and later successes", () => {
    const view = render(<InstallPrompt enabled />); installEvent(); success();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    view.unmount(); render(<InstallPrompt enabled />); installEvent(); success();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("gives iOS Safari two concrete steps and an easy dismissal", () => {
    device(320, true); render(<InstallPrompt enabled />); success();
    expect(screen.getByText("Tap Share in Safari’s toolbar.")).toBeTruthy();
    expect(screen.getByText("Choose Add to Home Screen, then Add.")).toBeTruthy();
    // The glyph people actually tap in Safari: a box with an arrow up, not the three-node share mark.
    const glyph = screen.getByText("Tap Share in Safari’s toolbar.").querySelector("svg");
    expect(glyph?.getAttribute("class")).toMatch(/\blucide-share\b(?!-)/);
    expect(glyph?.getAttribute("aria-hidden")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it.each([[1280, false], [390, true]])("does not offer on desktop or in an installed app (%s)", (width, installed) => {
    device(width, false, installed); render(<InstallPrompt enabled />); installEvent(); success();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("fails closed when persistence cannot remember the choice", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Blocked", "SecurityError"); });
    render(<InstallPrompt enabled />); installEvent(); success();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("shows a recoverable message if the browser prompt fails", async () => {
    render(<InstallPrompt enabled />); installEvent(vi.fn(async () => { throw new Error("Unavailable"); })); success();
    fireEvent.click(screen.getByRole("button", { name: "Add to home screen" }));
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Installation didn’t open. You can add SkipWait later from your browser’s menu.");
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  // #5167 (D-1179): the prompt mounts late (DeferredChrome), so a referrer can accept before it listens.
  it("offers the sheet for a success that arrived before it mounted", () => {
    success();
    render(<InstallPrompt enabled />); installEvent();
    expect(screen.getByRole("dialog", { name: "Keep SkipWait one tap away" })).toBeTruthy();
  });
  it("offers an early success once, not again on a later mount", () => {
    success();
    const view = render(<InstallPrompt enabled />); installEvent();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    view.unmount(); render(<InstallPrompt enabled />); installEvent();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("keeps every offer guard for an early success: already offered, desktop, installed", () => {
    localStorage.setItem(INSTALL_OFFERED_KEY, "shown");
    success(); const first = render(<InstallPrompt enabled />); installEvent();
    expect(screen.queryByRole("dialog")).toBeNull();
    first.unmount(); localStorage.clear();
    for (const [width, installed] of [[1280, false], [390, true]] as const) {
      device(width, false, installed); success();
      const view = render(<InstallPrompt enabled />); installEvent();
      expect(screen.queryByRole("dialog")).toBeNull();
      view.unmount();
    }
  });
  it("does not offer when no success came before or after it mounted", () => {
    render(<InstallPrompt enabled />); installEvent();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("does not put a second sheet over an existing dialog", async () => {
    const other = document.createElement("div"); other.setAttribute("role", "dialog"); document.body.append(other);
    render(<InstallPrompt enabled />); installEvent(); success();
    expect(screen.queryByRole("dialog", { name: "Keep SkipWait one tap away" })).toBeNull();
    act(() => { other.remove(); });
    await screen.findByRole("dialog", { name: "Keep SkipWait one tap away" });
  });
  // Refs #5167: the prompt can mount while the browser fires beforeinstallprompt; subscribing after the
  // read missed the event and the deferred prompt never reached the ref.
  it("does not miss a beforeinstallprompt that fires while the prompt is subscribing", () => {
    attachInstallCapture();
    captureRace.beforeSubscribe = () => {
      const event = new Event("beforeinstallprompt", { cancelable: true });
      Object.defineProperties(event, { prompt: { value: vi.fn(async () => undefined) }, userChoice: { value: Promise.resolve({ outcome: "accepted" }) } });
      window.dispatchEvent(event);
    };
    render(<InstallPrompt enabled />);
    success();
    expect(screen.getByRole("dialog", { name: "Keep SkipWait one tap away" })).toBeTruthy();
  });
  // Refs #5167: /queue -> /conversation/:id remounts the More menu's install item (each page has its own shell)
  // before the lazy install UI subscribes; that last unsubscribe used to throw the boot-held event away.
  it("offers the install after a route change that happened before the prompt mounted", () => {
    attachInstallCapture();
    const menuItemOnQueue = render(<MenuInstallItem />);
    installEvent();
    menuItemOnQueue.unmount();
    success();
    render(<InstallPrompt enabled />);
    expect(screen.getByRole("dialog", { name: "Keep SkipWait one tap away" })).toBeTruthy();
  });
  // Refs #5167: a dialog that closes without a mutation the observer sees must not strand the offer.
  it("retries the offer when a dialog closes without a DOM mutation the observer sees", () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal("MutationObserver", class { observe() {} disconnect() {} });
      const other = document.createElement("div"); other.setAttribute("role", "dialog"); document.body.append(other);
      render(<InstallPrompt enabled />); installEvent(); success();
      expect(screen.queryByRole("dialog", { name: "Keep SkipWait one tap away" })).toBeNull();
      other.remove();
      act(() => { vi.advanceTimersByTime(300); });
      expect(screen.getByRole("dialog", { name: "Keep SkipWait one tap away" })).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });
});


describe("confirmed success integration", () => {
  it("announces an accepted review only after the server succeeds", async () => {
    const listener = vi.fn(); window.addEventListener("skipwait:install-success", listener);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ status: "approved" }), { headers: { "Content-Type": "application/json" } })));
    await decideReview(1, "approved", undefined, async () => null);
    expect(listener).toHaveBeenCalledTimes(1);
    await decideReview(1, "declined", undefined, async () => null);
    expect(listener).toHaveBeenCalledTimes(1);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Unavailable" }), { status: 409, headers: { "Content-Type": "application/json" } })));
    await expect(decideReview(1, "approved", undefined, async () => null)).rejects.toThrow("Unavailable");
    expect(listener).toHaveBeenCalledTimes(1);
    window.removeEventListener("skipwait:install-success", listener);
  });
});

describe("installed badge reader", () => {
  function badgeReader() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    return render(<QueryClientProvider client={client}><InstalledAppBadge /></QueryClientProvider>);
  }
  beforeEach(() => {
    device(390, false, true); auth.isSignedIn = true;
    reads.access.mockReset().mockResolvedValue({ verified: false });
    reads.asking.mockReset().mockResolvedValue([{ id: 1, unreadMessageCount: 2 }]);
    reads.referring.mockReset().mockResolvedValue({ fresh: [], completed: [] });
  });
  it("uses inbox counts and clears after sign-out", async () => {
    const set = vi.fn(async () => undefined), clear = vi.fn(async () => undefined);
    Object.defineProperties(navigator, { setAppBadge: { value: set, configurable: true }, clearAppBadge: { value: clear, configurable: true } });
    const view = badgeReader();
    await waitFor(() => expect(set).toHaveBeenCalledWith(2));
    auth.isSignedIn = false; view.rerender(<QueryClientProvider client={new QueryClient()}><InstalledAppBadge /></QueryClientProvider>);
    await waitFor(() => expect(clear).toHaveBeenCalled());
  });
  it("does not make badge reads on an ordinary browser visit", () => {
    device(); badgeReader(); expect(reads.asking).not.toHaveBeenCalled(); expect(reads.access).not.toHaveBeenCalled();
  });
  it("waits for the verified referrer's complete unread sources", async () => {
    const set = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "setAppBadge", { value: set, configurable: true });
    reads.access.mockResolvedValue({ verified: true, codeRequired: false });
    reads.referring.mockResolvedValue({ fresh: [{ id: 2, unreadMessageCount: 4 }], completed: [{ id: 2, unreadMessageCount: 4 }] });
    badgeReader();
    await waitFor(() => expect(set).toHaveBeenCalledWith(6));
    expect(set).not.toHaveBeenCalledWith(2);
  });
  it("keeps a failed inbox read unknown instead of setting zero", async () => {
    const set = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "setAppBadge", { value: set, configurable: true });
    reads.asking.mockRejectedValue(new Error("Offline"));
    badgeReader();
    await waitFor(() => expect(reads.asking).toHaveBeenCalled());
    expect(set).not.toHaveBeenCalled();
  });
});
