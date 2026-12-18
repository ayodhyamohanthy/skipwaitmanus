// @vitest-environment jsdom
// SHELL-who-signed-in (D-493): a loaded signed-out state (any sign-out path, including one
// outside auth.tsx) clears the per-tab welcome mark, while loading writes nothing.
import React from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignedInHintSync } from "./SignedInHintSync";
import { SIGNED_IN_WELCOME_KEY, markSignedInWelcomeShown, welcomedUserId } from "@/lib/signedInWelcome";

const auth = vi.hoisted(() => ({ isLoaded: false, isSignedIn: false }));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));

beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear(); auth.isLoaded = false; auth.isSignedIn = false; });
afterEach(cleanup);

describe("SignedInHintSync welcome reset (D-493)", () => {
  it("keeps the welcome mark while sign-in state is loading", () => {
    markSignedInWelcomeShown("12");
    render(<SignedInHintSync />);
    expect(welcomedUserId()).toBe("12");
  });

  it("clears the welcome mark when a loaded session is signed out", () => {
    markSignedInWelcomeShown("12");
    auth.isLoaded = true; auth.isSignedIn = true;
    const view = render(<SignedInHintSync />);
    expect(welcomedUserId()).toBe("12");
    auth.isLoaded = true; auth.isSignedIn = false;
    view.rerender(<SignedInHintSync />);
    expect(welcomedUserId()).toBeNull();
    expect(window.sessionStorage.getItem(SIGNED_IN_WELCOME_KEY)).toBeNull();
  });

  it("leaves the mark alone while a person is signed in", () => {
    markSignedInWelcomeShown("12");
    auth.isLoaded = true; auth.isSignedIn = true;
    render(<SignedInHintSync />);
    expect(welcomedUserId()).toBe("12");
  });
});
