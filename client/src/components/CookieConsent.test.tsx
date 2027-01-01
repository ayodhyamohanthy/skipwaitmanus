// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CookieConsent from "./CookieConsent";
import { LandingLocaleProvider } from "@/lib/landingLocaleCode";

const { consentV2, clarity } = vi.hoisted(() => ({ consentV2: vi.fn(), clarity: { active: false } }));

vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@microsoft/clarity", () => ({ default: { consentV2 } }));
vi.mock("@/lib/clarity", () => ({ isClarityActive: () => clarity.active }));

beforeEach(() => { window.localStorage.clear(); consentV2.mockReset(); clarity.active = false; });
afterEach(() => {
  cleanup();
  window.localStorage.removeItem("skipwait:cookie-consent");
});

describe("CookieConsent", () => {
  // CONSENT-dock-offset (owner, 26 Dec 2026): the body reserve cannot move a fixed dock, so the sheet publishes the
  // band it covers for the job page's referral dock to offset itself by. Measured on the deployed build at 390x844:
  // the sheet sat at top 643 bottom 788, so it covers 201px, while the body reserve was its 145px height plus the gap
  // - and the CTA's bottom 15px stayed under the card. The published number is innerHeight - the sheet's top, not
  // its height, and a mock top of 0 hides that difference.
  it("publishes the band the sheet covers for a fixed dock, and withdraws it when it goes", () => {
    const innerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
    const height = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 643, top: 643, left: 0, right: 390, bottom: 788, width: 390, height: 145,
      toJSON: () => ({}),
    } as DOMRect);
    const { unmount } = render(<CookieConsent />);
    // 844 - 643: the sheet's own bottom offset and the safe-area inset are part of what the dock has to clear.
    expect(document.documentElement.style.getPropertyValue("--sw-consent-height")).toBe("201px");
    unmount();
    expect(document.documentElement.style.getPropertyValue("--sw-consent-height")).toBe("");
    height.mockRestore();
    Object.defineProperty(window, "innerHeight", { configurable: true, value: innerHeight });
  });

  // CONSENT-overlap-bar (owner, 26 Dec 2026): the app nav satisfies data-goal-bottom-bar on the job page, and the
  // early return that branch took cleared the published band, so the referral dock was told there was nothing to
  // clear. The body reserve is still the page's own bar's job; the band is not.
  it("still publishes the covered band on a page that has its own bottom bar", () => {
    const innerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
    const nav = document.createElement("nav");
    nav.setAttribute("data-goal-bottom-bar", "");
    document.body.appendChild(nav);
    const height = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 643, top: 643, left: 0, right: 390, bottom: 788, width: 390, height: 145,
      toJSON: () => ({}),
    } as DOMRect);
    const { unmount } = render(<CookieConsent />);
    // 844 - 643, the same band as on a page without a bar.
    expect(document.documentElement.style.getPropertyValue("--sw-consent-height")).toBe("201px");
    // The bar keeps the reserve; the notice does not add a second one.
    expect(document.body.style.paddingBottom).toBe("");
    unmount();
    nav.remove();
    height.mockRestore();
    Object.defineProperty(window, "innerHeight", { configurable: true, value: innerHeight });
  });

  // CONSENT-overlap-move (owner, 26 Dec 2026): the sheet lifts above the app nav when that nav mounts, without
  // resizing, so a size observer never fires and the band stayed at the flush-bottom value. Measured at 390x844 the
  // sheet went from top 643 to top 587, so the band is 201 before the nav and 257 after it.
  it("recomputes the covered band when the sheet moves without resizing", async () => {
    const innerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
    let top = 643;
    const height = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({
      x: 0, y: top, top, left: 0, right: 390, bottom: top + 145, width: 390, height: 145,
      toJSON: () => ({}),
    } as DOMRect));
    const { unmount } = render(<CookieConsent />);
    expect(document.documentElement.style.getPropertyValue("--sw-consent-height")).toBe("201px");
    // The app nav mounts and the sheet lifts 56px above it. Nothing resizes.
    top = 587;
    const nav = document.createElement("nav");
    nav.setAttribute("data-goal-bottom-bar", "");
    document.body.appendChild(nav);
    await waitFor(() => expect(document.documentElement.style.getPropertyValue("--sw-consent-height")).toBe("257px"));
    unmount();
    nav.remove();
    height.mockRestore();
    Object.defineProperty(window, "innerHeight", { configurable: true, value: innerHeight });
  });

  it("pins the open phone notice edge-to-edge at the bottom and above shell navigation", () => {
    render(<CookieConsent />);
    const banner = screen.getByRole("dialog", { name: "Cookie choices" });
    expect(banner.className).toContain("max-gdesk:inset-x-0");
    expect(banner.className).toContain("max-gdesk:bottom-0");
    expect(banner.className).toContain("max-gdesk:[body:has([data-goal-bottom-bar])_&]:bottom-14");
    expect(banner.className).toContain("gdesk:bottom-[max(1.5rem,env(safe-area-inset-bottom))]");
    expect(banner.className).toContain("max-gdesk:shadow-none");
  });
  it("never covers an open referral composer: hidden behind a modal phone sheet, beside a docked desktop drawer (BUG-1948)", () => {
    render(<CookieConsent />);
    const banner = screen.getByRole("dialog", { name: "Cookie choices" });
    // A modal sheet marks the page aria-hidden and traps focus and taps, so the notice could not be answered while
    // it sat over the sheet's cost lines and Send; it steps aside until the sheet closes.
    expect(banner.className).toContain("[[aria-hidden=true]_&]:hidden");
    // The docked desktop drawer is not modal: the card stays answerable, centred in the column beside it.
    expect(banner.className).toContain("gdesk:[body:has([data-testid=goal-drawer][data-state=open])_&]:right-[calc(var(--g-drawer-w)+0.75rem)]");
  });

  it("shows on first visit and stores an essential-only choice", () => {
    render(<CookieConsent />);
    expect(screen.getByRole("dialog", { name: "Cookie choices" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/privacy");
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("essential");
    expect(screen.queryByRole("dialog", { name: "Cookie choices" })).toBeNull();
  });

  it("gives the Privacy link a 44px phone hit area in every variant (SEEKER-touch-targets)", () => {
    for (const variant of ["card", "bar", "inline"] as const) {
      render(<CookieConsent variant={variant} />);
      expect(within(screen.getByRole("dialog")).getByRole("link", { name: "Privacy" }).className).toContain("g-hit");
      cleanup();
      window.localStorage.removeItem("skipwait:cookie-consent");
    }
  });

  it("stores accept-all and stays hidden on return visits", () => {
    render(<CookieConsent />);
    fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("all");
    cleanup();
    render(<CookieConsent />);
    expect(screen.queryByRole("dialog", { name: "Cookie choices" })).toBeNull();
  });

  it("treats an unknown stored value as no choice yet", () => {
    window.localStorage.setItem("skipwait:cookie-consent", "maybe");
    render(<CookieConsent />);
    expect(screen.getByRole("dialog", { name: "Cookie choices" })).toBeTruthy();
  });

  it("keeps Clarity analytics storage denied until the visitor accepts all", () => {
    clarity.active = true;
    render(<CookieConsent />);
    expect(consentV2).toHaveBeenLastCalledWith({ ad_Storage: "denied", analytics_Storage: "denied" });
    fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
    expect(consentV2).toHaveBeenLastCalledWith({ ad_Storage: "denied", analytics_Storage: "granted" });
  });

  it("denies Clarity analytics storage on essential only and re-applies the stored choice on return", () => {
    clarity.active = true;
    render(<CookieConsent />);
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));
    expect(consentV2).toHaveBeenLastCalledWith({ ad_Storage: "denied", analytics_Storage: "denied" });
    cleanup();
    window.localStorage.setItem("skipwait:cookie-consent", "all");
    consentV2.mockReset();
    render(<CookieConsent />);
    expect(consentV2).toHaveBeenCalledWith({ ad_Storage: "denied", analytics_Storage: "granted" });
  });

  it("does not touch Clarity when it is not configured", () => {
    render(<CookieConsent />);
    fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
    expect(consentV2).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("all");
  });

  it("hides for this visit when storage is blocked", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    render(<CookieConsent />);
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));
    expect(screen.queryByRole("dialog", { name: "Cookie choices" })).toBeNull();
    setItem.mockRestore();
  });
});

// BUG-2382: on a phone a pinned notice sits over whatever the page put at the bottom of its first screen
// (at 320x568 that was Explore's whole commit). The inline notice is the same words and choices in the
// page's own flow, so there is nothing it can cover at any width, height, zoom or language.
describe("CookieConsent inline phone notice (BUG-2382)", () => {
  it("keeps the card's exact words, the Privacy link and two equal choices", () => {
    const card = render(<CookieConsent />);
    const cardWords = card.getByRole("dialog", { name: "Cookie choices" }).querySelector("p")?.textContent;
    card.unmount();
    render(<CookieConsent variant="inline" />);
    const notice = screen.getByRole("dialog", { name: "Cookie choices" });
    expect(notice.getAttribute("data-testid")).toBe("cookie-consent-inline");
    expect(cardWords).toBeTruthy();
    expect(notice.querySelector("p")?.textContent).toBe(cardWords);
    expect(within(notice).getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/privacy");
    // Refusing looks exactly as easy as accepting.
    expect(within(notice).getByRole("button", { name: "Essential only" }).className).toBe(within(notice).getByRole("button", { name: "Accept all" }).className);
  });

  it("sits in the page flow: not pinned, no reserved spacer, slim controls with 44px targets", () => {
    render(<CookieConsent variant="inline" />);
    const notice = screen.getByTestId("cookie-consent-inline");
    expect(notice.className).not.toMatch(/(^|[\s:])(fixed|sticky|absolute)(\s|$)/);
    expect(screen.queryByTestId("cookie-consent-spacer")).toBeNull();
    for (const button of within(notice).getAllByRole("button")) {
      const classes = button.className.split(/\s+/);
      expect(classes).toContain("h-8");
      // index.css .g-hit widens the tap area to --g-touch (44px) without growing the notice.
      expect(classes).toContain("g-hit");
    }
  });

  it("stores either choice and leaves the page", () => {
    render(<CookieConsent variant="inline" />);
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("essential");
    expect(screen.queryByRole("dialog", { name: "Cookie choices" })).toBeNull();
    cleanup();
    window.localStorage.removeItem("skipwait:cookie-consent");
    render(<CookieConsent variant="inline" />);
    fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("all");
    expect(screen.queryByRole("dialog", { name: "Cookie choices" })).toBeNull();
    cleanup();
    render(<CookieConsent variant="inline" />);
    expect(screen.queryByRole("dialog", { name: "Cookie choices" })).toBeNull();
  });

  it("keeps Clarity analytics storage denied until the visitor accepts all, like the card", () => {
    clarity.active = true;
    render(<CookieConsent variant="inline" />);
    expect(consentV2).toHaveBeenLastCalledWith({ ad_Storage: "denied", analytics_Storage: "denied" });
    fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
    expect(consentV2).toHaveBeenLastCalledWith({ ad_Storage: "denied", analytics_Storage: "granted" });
  });
});

// D-490 A5: with no analytics project id built in, the banner says essential cookies only
// and offers an acknowledgement instead of a choice the site could not honour.
describe("CookieConsent without an analytics project id (D-490 A5)", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("shows the essential-cookies line and one acknowledgement, never an analytics choice", () => {
    vi.stubEnv("VITE_CLARITY_PROJECT_ID", "");
    render(<CookieConsent />);
    const notice = screen.getByRole("dialog", { name: "Cookie notice" });
    expect(notice.textContent).toContain("Cookies, honestly.");
    expect(notice.textContent).toContain("Essential cookies only: they keep you signed in and the site working.");
    expect(notice.textContent).not.toContain("Optional analytics help us improve");
    expect(within(notice).getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/privacy");
    expect(screen.queryByRole("button", { name: "Accept all" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Essential only" })).toBeNull();
    expect(consentV2).not.toHaveBeenCalled();
  });

  it("does not return for a visitor who already made a stored choice", () => {
    vi.stubEnv("VITE_CLARITY_PROJECT_ID", "");
    window.localStorage.setItem("skipwait:cookie-consent", "essential");
    render(<CookieConsent />);
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();
    window.localStorage.removeItem("skipwait:cookie-consent");
  });

  it("stores essential and hides on Got it in every variant", () => {
    vi.stubEnv("VITE_CLARITY_PROJECT_ID", "");
    for (const variant of ["card", "bar", "inline"] as const) {
      render(<CookieConsent variant={variant} />);
      const notice = screen.getByRole("dialog", { name: "Cookie notice" });
      expect(within(notice).getByRole("button", { name: "Got it" })).toBeTruthy();
      fireEvent.click(within(notice).getByRole("button", { name: "Got it" }));
      expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("essential");
      expect(screen.queryByRole("dialog", { name: "Cookie notice" })).toBeNull();
      cleanup();
      window.localStorage.removeItem("skipwait:cookie-consent");
    }
  });
});

// I18N-consent-locale: the banner mounts at App level, outside the LandingLocaleProvider that the
// /es and /pt-br routes install, so it has to read the locale from the route itself. With an "en"
// context default the Spanish and Portuguese copy in shared/cookieCopy.ts was never reached, and the
// banner asked a Spanish visitor to agree to English words - the one screen where understanding is
// the point. These two cases fail if the default comes back.
describe("CookieConsent on a localised route", () => {
  const at = (path: string) => window.history.pushState({}, "", path);
  afterEach(() => at("/"));

  it("reads the Spanish copy and its own Privacy label from /es", () => {
    at("/es");
    render(<CookieConsent />);
    expect(screen.getByText("Cookies, sin rodeos.")).toBeTruthy();
    expect(screen.getByText("Privacidad")).toBeTruthy();
  });

  it("reads the Portuguese copy and its own Privacy label from /pt-br", () => {
    at("/pt-br");
    render(<CookieConsent />);
    expect(screen.getByText("Cookies, sem rodeios.")).toBeTruthy();
    expect(screen.getByText("Privacidade")).toBeTruthy();
  });

  // The route fallback must not become a way for the pathname to overrule a provider that is present:
  // a route that deliberately supplies a locale (LocalizedLanding) keeps it.
  it("lets an explicit provider win over the route", () => {
    at("/es");
    render(<LandingLocaleProvider value="pt-BR"><CookieConsent /></LandingLocaleProvider>);
    expect(screen.getByText("Cookies, sem rodeios.")).toBeTruthy();
    expect(screen.queryByText("Cookies, sin rodeos.")).toBeNull();
  });
});

// CONSENT-modal (owner, 29 Dec 2026): an open modal sheet hides the page behind it and traps focus and taps, so the
// notice steps aside instead of covering the sheet's controls. The old guard keyed on an aria-hidden ancestor and did
// not fire on /jobs, where the notice sat over the filter sheet's Close button.
describe("CONSENT-modal: the notice steps aside while a modal dialog is open", () => {
  it("hides while an aria-modal dialog is in the DOM and comes back when it closes", async () => {
    render(<CookieConsent />);
    const notice = await screen.findByRole("dialog", { name: /Cookie/ });
    expect(notice.classList.contains("hidden")).toBe(false);

    const sheet = document.createElement("div");
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    document.body.appendChild(sheet);
    await waitFor(() => expect(notice.classList.contains("hidden")).toBe(true));

    sheet.remove();
    await waitFor(() => expect(notice.classList.contains("hidden")).toBe(false));
  });

  it("hides while a modal has locked the body scroll, with no dialog in the DOM", async () => {
    render(<CookieConsent />);
    const notice = await screen.findByRole("dialog", { name: /Cookie/ });
    document.body.dataset.scrollLocked = "1";
    await waitFor(() => expect(notice.classList.contains("hidden")).toBe(true));
    delete document.body.dataset.scrollLocked;
    await waitFor(() => expect(notice.classList.contains("hidden")).toBe(false));
  });
});

// CONSENT-nav-clear (owner, 29 Dec 2026): the phone tab bar is sticky, so it rises off the viewport's bottom edge as
// the page scrolls. Measured at 390 on /jobs: the bar sits at 788-844 at the top of the page and at 651-707 at the end
// of the list, where the notice's fixed 56px offset put the band over all five labels. The notice now sits in the space
// the risen bar leaves under it, and above the bar when the bar is flush with the bottom edge.
describe("CONSENT-nav-clear: the notice keeps clear of the sticky tab bar", () => {
  it("sits under a bar that has risen with the scroll, and above a bar that is flush", async () => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
    const rect = (top: number, height: number) => ({ x: 0, y: top, top, left: 0, right: 390, bottom: top + height, width: 390, height, toJSON: () => ({}) } as DOMRect);

    const bar = document.createElement("nav");
    bar.setAttribute("data-goal-bottom-bar", "");
    document.body.appendChild(bar);
    const barBox = vi.spyOn(bar, "getBoundingClientRect").mockReturnValue(rect(651, 56));

    render(<CookieConsent />);
    const notice = await screen.findByRole("dialog", { name: /Cookie/ }) as HTMLElement;
    const noticeBox = vi.spyOn(notice, "getBoundingClientRect").mockReturnValue(rect(715, 113));

    window.dispatchEvent(new Event("scroll"));
    // 844 - 707 (the bar's bottom) - 113 (the band) - 8 (the gap): the band sits in the space under the risen bar.
    await waitFor(() => expect(notice.style.bottom).toBe("16px"));

    barBox.mockReturnValue(rect(788, 56));
    window.dispatchEvent(new Event("scroll"));
    // 844 - 788 (the bar's top) + 8: a flush bar leaves no room under it, so the band goes above it.
    await waitFor(() => expect(notice.style.bottom).toBe("64px"));

    noticeBox.mockRestore();
    barBox.mockRestore();
    bar.remove();
  });
});
