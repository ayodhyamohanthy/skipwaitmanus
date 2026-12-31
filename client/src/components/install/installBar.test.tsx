// @vitest-environment jsdom
// MOBILE-install-everyone (D-488): the slim phone bar offers the home-screen save after
// the first search that shows results or at the start of the second visit, never on the
// first paint, over a commit button, during sign-in/code/checkout or over an open dialog.
// It keeps its 30-day close, fails closed when storage is blocked, tracks the four
// consent-respecting events, and the after-success sheet stays suppressed while the bar
// is dismissed. The phone menu carries the permanent fallback item.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InstallBar, MOBILE_INSTALL_BAR } from "./InstallBar";
import { INSTALL_COPY, type InstallCopy } from "./installCopy";
import { InstallPrompt } from "./InstallPrompt";
import { useInstallMenuItem } from "./InstallMenuOffer";
import { GoalMoreMenu } from "@/components/goal/GoalMoreMenu";
import { trackClarityEvent } from "@/lib/clarity";

vi.mock("@/lib/clarity", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/clarity")>(),
  trackClarityEvent: vi.fn(),
}));

const BAR_NAME = "Save SkipWait to your home screen";
const DISMISSED_KEY = "skipwait-install-bar-dismissed-v1";
const SEARCH_SEEN_KEY = "skipwait-install-search-seen-v1";
const DAY_MS = 24 * 60 * 60 * 1000;

function setDevice({ width = 390, ios = false, installed = false } = {}) {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: query.includes("display-mode") ? installed : query.includes("min-width: 641px") ? width >= 641 : width <= 640,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  const userAgent = ios
    ? "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
    : "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
}

function installEvent(outcome: "accepted" | "dismissed" = "accepted") {
  const prompt = vi.fn(async () => undefined);
  const event = new Event("beforeinstallprompt", { cancelable: true });
  Object.defineProperties(event, {
    prompt: { value: prompt },
    userChoice: { value: Promise.resolve({ outcome }) },
  });
  act(() => { window.dispatchEvent(event); });
  return { event, prompt };
}

const bar = () => screen.queryByRole("region", { name: BAR_NAME });

async function flushPaint() {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 80)); });
}

/** First visit records the visit; clearing the session marker opens the browser's second visit. */
function beginSecondVisit(viewport = {}) {
  const first = render(<InstallBar />);
  first.unmount();
  sessionStorage.clear();
  return render(<InstallBar />);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/explore");
  setDevice();
  vi.mocked(trackClarityEvent).mockClear();
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

describe("MOBILE_INSTALL_BAR", () => {
  it("reserves its own height in the page while it shows, so it never covers content, and gives it back on close", async () => {
    // SCORECARD-install-bar-space: a fixed bar over the page hid whatever sat under it, including the page's own
    // bottom bar on /jobs. The page now carries the space, and the space goes away with the bar.
    const before = document.body.style.paddingBottom;
    beginSecondVisit();
    installEvent();
    await flushPaint();
    expect(bar()).not.toBeNull();
    expect(document.body.style.paddingBottom).toContain("2.75rem");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(bar()).toBeNull());
    expect(document.body.style.paddingBottom).toBe(before);
  });

  it("ships on in its PR, and false is the rollback that leaves the after-success sheet alone", () => {
    expect(MOBILE_INSTALL_BAR).toBe(true);
    function MenuProbe() {
      const item = useInstallMenuItem(true, false);
      return item.available ? <button type="button">menu add</button> : null;
    }
    render(<><InstallBar enabled={false} /><MenuProbe /></>);
    const { event } = installEvent();
    expect(event.defaultPrevented).toBe(false);
    expect(bar()).toBeNull();
    expect(screen.queryByRole("button", { name: "menu add" })).toBeNull();
  });

  it("is never on the first paint or the first visit, and appears at the start of the second visit", async () => {
    const first = render(<InstallBar />);
    installEvent();
    await flushPaint();
    expect(bar(), "first visit, no search yet").toBeNull();
    first.unmount();
    sessionStorage.clear();
    render(<InstallBar />);
    expect(bar(), "never painted on the first frame").toBeNull();
    installEvent();
    expect(await screen.findByRole("region", { name: BAR_NAME })).toBeTruthy();
    await flushPaint();
    expect(bar()).toBeTruthy();
  });

  it("never shows on desktop, in an installed app, or in a browser with neither install path", async () => {
    setDevice({ width: 1280 });
    beginSecondVisit();
    installEvent();
    await flushPaint();
    expect(bar(), "desktop").toBeNull();
    cleanup();

    setDevice({ width: 390, installed: true });
    beginSecondVisit();
    installEvent();
    await flushPaint();
    expect(bar(), "already installed").toBeNull();
    cleanup();

    setDevice({ width: 390 });
    beginSecondVisit();
    await flushPaint();
    expect(bar(), "Android Chrome before the browser offers its prompt").toBeNull();
    cleanup();

    setDevice({ width: 390, ios: true });
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.0.0 Mobile/15E148 Safari/604.1");
    beginSecondVisit();
    await flushPaint();
    expect(bar(), "iOS Chrome has neither prompt nor Safari steps").toBeNull();
  });

  it("appears after the first search that shows results, signed out, and not for an empty search", async () => {
    render(<InstallBar />);
    installEvent();
    const input = document.createElement("input");
    input.setAttribute("aria-label", "Search companies");
    input.value = "nothing matches";
    document.body.append(input);
    await act(async () => { document.dispatchEvent(new Event("input", { bubbles: true })); });
    await flushPaint();
    expect(bar(), "no results yet").toBeNull();
    await act(async () => {
      const row = document.createElement("div");
      row.setAttribute("data-testid", "goal-company-acme");
      row.textContent = "Acme";
      document.body.append(row);
    });
    expect(await screen.findByRole("region", { name: BAR_NAME })).toBeTruthy();
    expect(localStorage.getItem(SEARCH_SEEN_KEY)).toBe("1");
  });

  it("appears after a /jobs search with results", async () => {
    window.history.replaceState({}, "", "/jobs?q=designer");
    render(<InstallBar />);
    installEvent();
    await act(async () => {
      const row = document.createElement("li");
      row.setAttribute("data-testid", "goal-list-row");
      row.textContent = "Product designer";
      document.body.append(row);
    });
    expect(await screen.findByRole("region", { name: BAR_NAME })).toBeTruthy();
  });

  it("stays away for 30 days after Close, then can return; blocked storage fails closed", async () => {
    const base = 1_800_000_000_000;
    const now = vi.spyOn(Date, "now").mockReturnValue(base);
    beginSecondVisit();
    installEvent();
    await screen.findByRole("region", { name: BAR_NAME });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(bar()).toBeNull();
    expect(Number(localStorage.getItem(DISMISSED_KEY))).toBe(base);
    expect(vi.mocked(trackClarityEvent)).toHaveBeenCalledWith("install_bar_closed");

    cleanup();
    sessionStorage.clear();
    render(<InstallBar />);
    installEvent();
    await flushPaint();
    expect(bar(), "still dismissed on a later visit").toBeNull();

    now.mockReturnValue(base + 30 * DAY_MS + 1);
    cleanup();
    sessionStorage.clear();
    render(<InstallBar />);
    installEvent();
    expect(await screen.findByRole("region", { name: BAR_NAME })).toBeTruthy();
    cleanup();

    vi.restoreAllMocks();
    setDevice();
    localStorage.clear();
    sessionStorage.clear();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new DOMException("Blocked", "SecurityError"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Blocked", "SecurityError"); });
    render(<InstallBar />);
    installEvent();
    await flushPaint();
    expect(bar(), "blocked storage never shows the bar").toBeNull();
  });

  it("never appears during sign-in, a code entry or checkout, and appears once the visitor is back on a normal page", async () => {
    for (const path of ["/sign-in", "/verify", "/plans"]) {
      window.history.replaceState({}, "", path);
      cleanup();
      sessionStorage.clear();
      localStorage.clear();
      beginSecondVisit();
      installEvent();
      await flushPaint();
      expect(bar(), path).toBeNull();
    }
    window.history.replaceState({}, "", "/explore");
    await act(async () => {
      const marker = document.createElement("span");
      marker.textContent = "page";
      document.body.append(marker);
    });
    expect(await screen.findByRole("region", { name: BAR_NAME })).toBeTruthy();
  });

  // SCORECARD-install-bar-first-search (owner, 25 Dec 2026): the first-search signal asked for a field no live
  // component renders, so on /explore a first-time visitor who searched could never trip the gate.
  it("appears on a first visit when /explore's own search field holds a query and a result row is there", async () => {
    setDevice();
    window.history.replaceState({}, "", "/explore");
    window.localStorage.clear();
    window.sessionStorage.clear();
    const field = document.createElement("input");
    field.setAttribute("aria-label", "Job title, company or job link");
    field.value = "Wipro";
    const row = document.createElement("a");
    row.setAttribute("data-testid", "goal-company-wipro");
    const holder = document.createElement("div");
    holder.setAttribute("data-testid", "goal-search-input");
    holder.append(field);
    document.body.append(holder, row);
    render(<InstallBar />);
    installEvent();
    await flushPaint();
    expect(await screen.findByRole("region", { name: BAR_NAME })).toBeTruthy();
  });

  it("stays away on /explore when the field holds a query but no result row exists yet", async () => {
    setDevice();
    window.history.replaceState({}, "", "/explore");
    window.localStorage.clear();
    window.sessionStorage.clear();
    const field = document.createElement("input");
    field.setAttribute("aria-label", "Job title, company or job link");
    field.value = "Wipro";
    document.body.append(field);
    installEvent();
    render(<InstallBar />);
    await flushPaint();
    expect(bar()).toBeNull();
  });

  // SCORECARD-install-bar-first-search-settle (owner, 25 Dec 2026): the search state can arrive with no event and no
  // mutation this component sees - a controlled field's value is a property, not an attribute. Two runs with identical
  // DOM differed only in whether the seen-marker was written, so the gate was decided by a lucky refresh.
  it("appears when the search state arrives with no event after mount", async () => {
    setDevice();
    window.history.replaceState({}, "", "/explore");
    window.localStorage.clear();
    window.sessionStorage.clear();
    const field = document.createElement("input");
    field.setAttribute("aria-label", "Job title, company or job link");
    const row = document.createElement("a");
    row.setAttribute("data-testid", "goal-company-wipro");
    const holder = document.createElement("div");
    holder.setAttribute("data-testid", "goal-search-input");
    holder.append(field);
    document.body.append(holder, row);
    render(<InstallBar />);
    installEvent();
    await flushPaint();
    expect(bar()).toBeNull();
    // The visitor types: the value lands as a property, with no input event and no DOM mutation to observe.
    field.value = "Wipro";
    expect(await screen.findByRole("region", { name: BAR_NAME })).toBeTruthy();
  });

  it("waits for an open dialog (the cookie notice finishes first) and appears after it closes", async () => {
    const notice = document.createElement("div");
    notice.setAttribute("role", "dialog");
    notice.setAttribute("aria-label", "Cookie choices");
    document.body.append(notice);
    beginSecondVisit();
    installEvent();
    await flushPaint();
    expect(bar()).toBeNull();
    act(() => { notice.remove(); });
    expect(await screen.findByRole("region", { name: BAR_NAME })).toBeTruthy();
  });

  it("never covers a primary commit button, and returns when the commit is clear", async () => {
    const rect = (top: number, bottom: number, left: number, right: number) => ({
      x: left, y: top, top, bottom, left, right, width: right - left, height: bottom - top,
      toJSON() { return this; },
    }) as DOMRect;
    let primary = rect(600, 644, 0, 390);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.hasAttribute("data-install-bar-anchor")) return rect(600, 644, 0, 390);
      if (this.getAttribute("data-g-primary") === "true") return primary;
      return rect(0, 0, 0, 0);
    });
    const commit = document.createElement("button");
    commit.setAttribute("data-g-primary", "true");
    commit.textContent = "Request a referral";
    document.body.append(commit);
    beginSecondVisit();
    installEvent();
    await flushPaint();
    expect(bar(), "hidden while it would cover the commit").toBeNull();
    primary = rect(0, 0, 0, 0);
    act(() => { window.dispatchEvent(new Event("scroll")); });
    expect(await screen.findByRole("region", { name: BAR_NAME })).toBeTruthy();
  });

  it("Android Add calls the saved browser prompt once and tracks shown/add/installed", async () => {
    beginSecondVisit();
    const { prompt } = installEvent();
    await screen.findByRole("region", { name: BAR_NAME });
    // The shown event is tracked from a passive effect, after the bar's first painted frame.
    await waitFor(() => expect(vi.mocked(trackClarityEvent)).toHaveBeenCalledWith("install_bar_shown"));
    fireEvent.click(screen.getByRole("button", { name: "Add to home screen" }));
    await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
    expect(vi.mocked(trackClarityEvent)).toHaveBeenCalledWith("install_bar_add_tapped");
    await waitFor(() => expect(bar()).toBeNull());
    act(() => { window.dispatchEvent(new Event("appinstalled")); });
    expect(vi.mocked(trackClarityEvent)).toHaveBeenCalledWith("install_bar_installed");
  });

  it("iOS Safari Add opens the existing two-step sheet, Done closes it and the bar does not return", async () => {
    setDevice({ ios: true });
    beginSecondVisit();
    await screen.findByRole("region", { name: BAR_NAME });
    fireEvent.click(screen.getByRole("button", { name: "Add to home screen" }));
    const sheet = await screen.findByRole("dialog", { name: "Keep SkipWait one tap away" });
    expect(sheet.textContent).toContain("Tap Share in Safari’s toolbar.");
    expect(sheet.textContent).toContain("Choose Add to Home Screen, then Add.");
    expect(screen.queryByRole("button", { name: "Add to home screen" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(bar()).toBeNull();
  });

  it("Escape closes the bar like Close", async () => {
    beginSecondVisit();
    installEvent();
    await screen.findByRole("region", { name: BAR_NAME });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(bar()).toBeNull();
    expect(localStorage.getItem(DISMISSED_KEY)).not.toBeNull();
  });

  it("Escape closes the bar from the first frame it is on screen, before any later effect runs (#3049)", async () => {
    beginSecondVisit();
    // Press Escape in the same microtask the bar is committed, so a listener attached by a deferred
    // passive effect would miss it; the bar must still close.
    let pressed = false;
    const observer = new MutationObserver(() => {
      if (pressed || !document.querySelector('[data-testid="install-bar"]')) return;
      pressed = true;
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    observer.observe(document.body, { childList: true, subtree: true });
    try {
      installEvent();
      await waitFor(() => expect(pressed).toBe(true));
      await waitFor(() => expect(bar()).toBeNull());
      expect(localStorage.getItem(DISMISSED_KEY)).not.toBeNull();
    } finally {
      observer.disconnect();
    }
  });

  it("keeps the after-success sheet away while the bar was dismissed in the last 30 days", () => {
    localStorage.setItem(DISMISSED_KEY, String(Date.now()));
    render(<InstallPrompt />);
    installEvent();
    act(() => { window.dispatchEvent(new Event("skipwait:install-success")); });
    expect(screen.queryByRole("dialog", { name: "Keep SkipWait one tap away" })).toBeNull();
  });
});

describe("permanent phone menu item", () => {
  it("offers Add to home screen on a phone even after the bar was closed, and activates the Android prompt", async () => {
    setDevice();
    localStorage.setItem(DISMISSED_KEY, String(Date.now()));
    render(<GoalMoreMenu variant="bar" />);
    const { prompt } = installEvent();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    const item = await screen.findByRole("menuitem", { name: "Add to home screen" });
    fireEvent.click(item);
    await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens the two Safari steps on iOS Safari", async () => {
    setDevice({ ios: true });
    render(<GoalMoreMenu variant="bar" />);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Add to home screen" }));
    const sheet = await screen.findByRole("dialog", { name: "Keep SkipWait one tap away" });
    expect(sheet.textContent).toContain("Tap Share in Safari’s toolbar.");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("is absent on desktop and when the browser has no install path", async () => {
    setDevice({ width: 1280 });
    render(<GoalMoreMenu variant="bar" />);
    installEvent();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    await flushPaint();
    expect(screen.queryByRole("menuitem", { name: "Add to home screen" })).toBeNull();
    cleanup();

    setDevice({ width: 390 });
    render(<GoalMoreMenu variant="bar" />);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    await flushPaint();
    expect(screen.queryByRole("menuitem", { name: "Add to home screen" })).toBeNull();
  });
});

describe("install bar over the phone bottom navigation (owner, 21 Dec 2026)", () => {
  it.each([320, 360, 390])("lifts itself to the bottom bar's top edge at %ipx, not by the bar's height", async (width) => {
    // 320 was the uncovered width (owner, 21 Dec 2026): the bar's bottom sat at the viewport bottom and covered
    // the tab bar while 360 and 390 happened to agree. The offset is now measured from the navigation's top.
    const nav = document.createElement("nav");
    nav.setAttribute("data-goal-bottom-bar", "");
    Object.defineProperty(nav, "getBoundingClientRect", {
      value: () => ({ top: window.innerHeight - 56, bottom: window.innerHeight, height: 56, width, left: 0, right: width, x: 0, y: window.innerHeight - 56, toJSON: () => ({}) }),
    });
    document.body.appendChild(nav);
    try {
      beginSecondVisit();
      installEvent();
      await flushPaint();
      await waitFor(() => expect(bar()).not.toBeNull());
      const anchor = document.querySelector<HTMLElement>("[data-install-bar-anchor]");
      expect(anchor?.style.bottom).toContain("56px");
    } finally {
      nav.remove();
    }
  });

  it("keeps the full sentence as the accessible name while showing the short one that cannot clip", async () => {
    beginSecondVisit();
    installEvent();
    await flushPaint();
    await waitFor(() => expect(bar()).not.toBeNull());
    const region = bar();
    expect(region?.getAttribute("aria-label")).toBe(BAR_NAME);
    // The short copy is what the bar renders; the full sentence stays the accessible name above.
    expect(region?.querySelector("p")?.textContent).toBe("Save to home screen");
  });
});

// I18N-install-locale: the home-screen offer shows on /es and /pt-br too, and every one of its words
// was an English module constant. This pins the two localised sets to the English one, so a string
// added later cannot be left English-only without this failing.
describe("install copy in the localised languages", () => {
  it("carries every English string in Spanish and Portuguese", () => {
    const keys = Object.keys(INSTALL_COPY.en) as (keyof InstallCopy)[];
    for (const locale of ["es", "pt-BR"] as const) {
      for (const key of keys) expect(INSTALL_COPY[locale][key], `${locale}.${key}`).toBeTruthy();
      for (const key of keys) expect(INSTALL_COPY[locale][key], `${locale}.${key}`).not.toBe(INSTALL_COPY.en[key]);
    }
  });
});
