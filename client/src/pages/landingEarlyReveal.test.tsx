// @vitest-environment jsdom
// BUG-1989: once the prerendered landing is on screen before the app mounts (client/src/bootLandingEarlyReveal
// .test.ts), the mounted Home keeps showing the landing while sign-in state loads, so nothing flashes. A
// signed-in result still goes straight to the account router, and every page keeps the device's signed-in
// mark in step with the server session (D-414 rule 2).
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SIGNED_IN_HINT_KEY } from "@/lib/signedInHint";

const auth = vi.hoisted(() => ({ isLoaded: false, isSignedIn: false }));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("./goal/home/HomeSignedIn", () => ({ default: () => <p>Goal account router</p> }));
import { HomeView } from "./Home";
import { SignedInHintSync } from "@/components/SignedInHintSync";

type BootWindow = Window & { __swLandingEarly?: boolean };

describe("Home while sign-in state loads (BUG-1989)", () => {
  const w = window as BootWindow;
  beforeEach(() => { Object.assign(auth, { isLoaded: false, isSignedIn: false }); delete w.__swLandingEarly; });
  afterEach(() => { cleanup(); delete w.__swLandingEarly; });

  it("keeps showing the landing the visitor already sees, so mounting does not swap it for a loading frame", () => {
    w.__swLandingEarly = true;
    render(<HomeView mobileLandingEnabled={false} />);
    expect(screen.queryByText("Goal account router")).toBeNull();
    expect(screen.getByTestId("goal-next-step")).toBeTruthy();
  });

  it("still opens the account router while loading when the landing was not shown first", async () => {
    render(<HomeView mobileLandingEnabled={false} />);
    // PERF-phone-budget-2500-next: the signed-in router loads on demand, so wait for its chunk.
    expect(await screen.findByText("Goal account router")).toBeTruthy();
  });

  it("hands a signed-in person to the account router even after an early landing", () => {
    w.__swLandingEarly = true;
    Object.assign(auth, { isLoaded: true, isSignedIn: true });
    render(<HomeView mobileLandingEnabled={false} />);
    expect(screen.getByText("Goal account router")).toBeTruthy();
    expect(screen.queryByTestId("goal-next-step")).toBeNull();
  });
});

describe("SignedInHintSync (BUG-1989)", () => {
  beforeEach(() => { window.localStorage.removeItem(SIGNED_IN_HINT_KEY); });
  afterEach(() => cleanup());

  it("writes nothing while sign-in state is loading", () => {
    Object.assign(auth, { isLoaded: false, isSignedIn: false });
    window.localStorage.setItem(SIGNED_IN_HINT_KEY, "1");
    render(<SignedInHintSync />);
    expect(window.localStorage.getItem(SIGNED_IN_HINT_KEY)).toBe("1");
  });

  it("marks the device once someone is signed in, and clears the mark when nobody is", () => {
    Object.assign(auth, { isLoaded: true, isSignedIn: true });
    const view = render(<SignedInHintSync />);
    expect(window.localStorage.getItem(SIGNED_IN_HINT_KEY)).toBe("1");
    Object.assign(auth, { isLoaded: true, isSignedIn: false });
    view.rerender(<SignedInHintSync />);
    expect(window.localStorage.getItem(SIGNED_IN_HINT_KEY)).toBeNull();
  });
});
