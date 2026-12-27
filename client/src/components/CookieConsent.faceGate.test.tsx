// @vitest-environment jsdom
// PERF-consent-font-swap: the card's copy is set in the app's Instrument Sans, and a landing never loads those
// faces, so the card's own mount started the fetch: it painted three lines in the fallback, the face landed
// about 400ms later, and the copy rewrapped to two. A fixed, bottom-anchored card moves its top edge when its
// content shrinks, which measured 0.0534 CLS at 3.9s on the live landing at 412x823. The card now waits for the
// faces it is set in, so it appears once at its final height. jsdom has no font loading, so the faces are a stub.
import React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CookieConsent from "./CookieConsent";

vi.mock("wouter", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("@microsoft/clarity", () => ({ default: { consentV2: vi.fn() } }));
vi.mock("@/lib/clarity", () => ({ isClarityActive: () => false }));

type Load = (face: string, text?: string) => Promise<unknown[]>;

/** Stands in for document.fonts: `check` says whether the faces are in, `load` is what the card waits on. */
function stubFonts(settled: boolean, load: Load, check?: () => boolean) {
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { check: check ?? (() => settled), load } as unknown as FontFaceSet,
  });
}

const notice = () => screen.queryByTestId("cookie-consent-spacer");

afterEach(() => {
  cleanup();
  delete (document as unknown as { fonts?: FontFaceSet }).fonts;
  vi.useRealTimers();
});

describe("CookieConsent face gate", () => {
  it("holds the card until the faces it is set in have loaded, then shows it once", async () => {
    const resolvers: Array<(value: unknown[]) => void> = [];
    const load = vi.fn(() => new Promise<unknown[]>((resolve) => { resolvers.push(resolve); }));
    stubFonts(false, load);

    render(<CookieConsent />);
    expect(notice()).toBeNull();
    expect(load).toHaveBeenCalled();

    await act(async () => { resolvers.forEach((resolve) => resolve([])); });
    expect(notice()).not.toBeNull();
  });

  it("shows the notice on the failsafe timer when the faces never arrive", async () => {
    vi.useFakeTimers();
    stubFonts(false, () => new Promise<unknown[]>(() => {}));

    render(<CookieConsent />);
    // Nothing at all for the first second: the card is waiting on a load that will never settle.
    await act(async () => { vi.advanceTimersByTime(1100); });
    expect(notice()).toBeNull();

    // The failsafe is the only thing that can put the notice on screen here, so this fails if it is
    // removed, if its delay is longer than the wait, or if it does not clear the gate.
    await act(async () => { vi.advanceTimersByTime(100); });
    expect(notice()).not.toBeNull();
  });

  it("shows the notice when document.fonts.check throws, rather than hiding it behind a broken API", () => {
    stubFonts(false, () => Promise.resolve([]), () => { throw new Error("fonts API unavailable"); });
    render(<CookieConsent />);
    expect(notice()).not.toBeNull();
  });

  it("shows the notice when loading a face throws synchronously", async () => {
    vi.useFakeTimers();
    stubFonts(false, () => { throw new Error("load unavailable"); });
    render(<CookieConsent />);
    await act(async () => { vi.advanceTimersByTime(1200); });
    expect(notice()).not.toBeNull();
  });

  it("shows the card at once where the faces are already in, such as a route that waited for them before revealing", () => {
    stubFonts(true, () => Promise.resolve([]));
    render(<CookieConsent />);
    expect(notice()).not.toBeNull();
  });
});
