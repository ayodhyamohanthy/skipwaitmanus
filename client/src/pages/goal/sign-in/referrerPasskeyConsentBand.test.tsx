// @vitest-environment jsdom
// BUG-8211: on a first-visit 320x640 phone /sign-in?intent=referrer, the pinned commit dock
// (`data-signin-commit-dock`, sticky at `bottom: var(--sw-consent-height)`) covered the outline
// `Use a passkey` button sitting right above it: only 18 of its 44 px stayed visible (axe
// target-size serious on `.w-full > .max-gdesk:h-11.justify-center[data-testid]`). While the
// consent notice is open, the passkey button now rides in the dock row with `Send my code`, so both
// sign-in actions lift clear of the notice together. With no notice (band 0) the DOM is today's.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberSignInEmail } from "@/lib/rememberedSignInEmail";
import { markFirstSignInDone } from "./passwordOfferPolicy";
import { recordSuccessfulSignIn, writePasskeyDevicePolicy } from "./passkeyOfferPolicy";
import { GoalReferrerCodeForm } from "./GoalReferrerCodeForm";

vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => true,
  browserSupportsWebAuthnAutofill: async () => false,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useSearch: () => "",
  Redirect: ({ to }: { to: string }) => <div data-testid="redirect" data-to={to} />,
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: false }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed_out" }) }));
vi.mock("@/pages/goal/pageTitle", () => ({ useGoalPageTitle: () => undefined }));

function stubFetch() {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url).includes("/api/auth/passkey/referrer/availability")) return new Response(JSON.stringify({ enabled: true }), { status: 200 });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }));
}

/** The notice publishes the space it covers on the document element; useConsentBand reads that one value. */
function setConsentBand(px: number) {
  if (px > 0) document.documentElement.style.setProperty("--sw-consent-height", `${px}px`);
  else document.documentElement.style.removeProperty("--sw-consent-height");
}

const dockOf = (el: Element | null) => el?.closest<HTMLElement>("div[data-signin-commit-dock]") ?? null;

beforeEach(() => {
  setConsentBand(0);
  stubFetch();
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  setConsentBand(0);
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("BUG-8211: Use a passkey clears the pinned consent dock on the compact referrer form", () => {
  it("rides in the commit dock row with Send my code while the consent notice is open", async () => {
    setConsentBand(133);
    render(<GoalReferrerCodeForm compact referrerPasskeysEnabled passwordEveryoneEnabled={false} />);
    const passkey = await screen.findByRole("button", { name: /Use a passkey/ });
    const send = screen.getByRole("button", { name: "Send my code" });
    const dock = dockOf(send);
    expect(dock).toBeTruthy();
    expect(dock?.className).toContain("max-gdesk:sticky");
    expect(dock?.className).toContain("flex");
    expect(dock?.contains(passkey)).toBe(true);
    // Both are in the dock's one row, passkey first, with the passkey outline and Send still the one primary.
    expect(passkey.closest("div.flex-1")).toBe(dock?.firstElementChild);
    expect(passkey.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(passkey.getAttribute("data-g-primary")).toBeNull();
    expect(send.getAttribute("data-g-primary")).toBe("true");
  });

  it("keeps today's layout with no consent notice: Use a passkey sits above the static commit dock", async () => {
    render(<GoalReferrerCodeForm compact referrerPasskeysEnabled passwordEveryoneEnabled={false} />);
    const passkey = await screen.findByRole("button", { name: /Use a passkey/ });
    const send = screen.getByRole("button", { name: "Send my code" });
    const dock = dockOf(send);
    expect(dock).toBeTruthy();
    expect(dock?.className).not.toContain("max-gdesk:sticky");
    expect(dock?.contains(passkey)).toBe(false);
    expect(passkey.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps a leading passkey above the work-email field and out of the dock while the notice is open", async () => {
    writePasskeyDevicePolicy({ version: 1, declines: { count: 0, firstDeclinedAt: null }, lastRemovedAt: null, credentialIds: [], lastSignIn: null });
    recordSuccessfulSignIn({ plane: "referrer", method: "passkey" });
    rememberSignInEmail("referrer", "ref@acme.com");
    markFirstSignInDone("ref@acme.com", "referrer");
    setConsentBand(133);
    render(<GoalReferrerCodeForm compact referrerPasskeysEnabled passwordEveryoneEnabled={false} />);
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    const email = screen.getByLabelText("Work email");
    const send = screen.getByRole("button", { name: "Send my code" });
    expect(dockOf(send)?.contains(passkey)).toBe(false);
    expect(passkey.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(passkey.getAttribute("data-g-primary")).toBe("true");
    expect(send.getAttribute("data-g-primary")).toBeNull();
  });
});
