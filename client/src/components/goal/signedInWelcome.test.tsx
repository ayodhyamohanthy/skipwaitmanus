// @vitest-environment jsdom
// SHELL-who-signed-in (D-493): one quiet welcome line on the first landing, once per sign-in.
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignedInWelcome, signedInWelcomeLine } from "./SignedInWelcome";
import { markSignedInWelcomeShown, resetSignedInWelcome } from "@/lib/signedInWelcome";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";

const auth = vi.hoisted(() => ({ isLoaded: true, isSignedIn: true, userId: "12" as string | null, user: { fullName: "Priya Sharma" } as { fullName: string | null; primaryEmailAddress?: { emailAddress?: string } } | null }));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth, useUser: () => ({ user: auth.user }) }));

const access = (status: ReferrerAccessState["status"], companyName: string | null = null): ReferrerAccessState => {
  if (status === "error") return { status: "error", error: new Error("x"), retrying: false, retry: () => undefined };
  if (status === "signed-out" || status === "checking") return { status };
  return { status, access: { verified: status !== "unverified", domain: "acme.com", companyName, companyInitials: null, codeRequired: status === "code_required" } } as ReferrerAccessState;
};

beforeEach(() => {
  auth.isLoaded = true; auth.isSignedIn = true; auth.userId = "12"; auth.user = { fullName: "Priya Sharma" };
  window.sessionStorage.clear();
});
afterEach(cleanup);

describe("signedInWelcomeLine", () => {
  it("addresses the person by first name and names their role", () => {
    expect(signedInWelcomeLine("Priya Sharma", "job seeker")).toBe("Welcome, Priya. You're signed in as job seeker.");
  });
  it("still reads honestly with no name or no role yet", () => {
    expect(signedInWelcomeLine("", "job seeker")).toBe("Welcome. You're signed in as job seeker.");
    expect(signedInWelcomeLine("Priya Sharma", null)).toBe("Welcome, Priya. You're signed in.");
  });
});

describe("SignedInWelcome (D-493)", () => {
  it("shows once for a seeker, with their role from the server verdict", () => {
    const view = render(<SignedInWelcome access={access("unverified")} currentPath="/explore" />);
    expect(screen.getByTestId("signed-in-welcome").textContent).toContain("Welcome, Priya. You're signed in as job seeker.");
    view.unmount();
    render(<SignedInWelcome access={access("unverified")} currentPath="/explore" />);
    expect(screen.queryByTestId("signed-in-welcome")).toBeNull();
  });

  it("a two-role person gets the switch link to the surface they are not on", () => {
    render(<SignedInWelcome access={access("verified", "Acme")} currentPath="/explore" />);
    const text = screen.getByTestId("signed-in-welcome").textContent;
    expect(text).toContain("You're signed in as job seeker and referrer at Acme.");
    expect(screen.getByTestId("welcome-role-switch").getAttribute("href")).toBe("/referrer-home");
    cleanup(); resetSignedInWelcome();
    render(<SignedInWelcome access={access("verified", "Acme")} currentPath="/referrer-home" />);
    expect(screen.getByTestId("welcome-role-switch").getAttribute("href")).toBe("/explore");
    expect(screen.getByTestId("welcome-role-switch").textContent).toBe("Go to asking");
    // SHELL-welcome-role-switch-target (D-1337): the role-switch link needs a 44x44 phone hit box; on a
    // phone it measured 90.9x20 px with no g-hit expansion, below the 44 px target rule.
    expect(screen.getByTestId("welcome-role-switch").className.split(/\s+/)).toContain("g-hit");
  });

  it("while checking or on error it shows the name but no role", () => {
    for (const status of ["checking", "error"] as const) {
      resetSignedInWelcome();
      render(<SignedInWelcome access={access(status)} currentPath="/explore" />);
      expect(screen.getByTestId("signed-in-welcome").textContent).toContain("You're signed in.");
      expect(screen.getByTestId("signed-in-welcome").textContent).not.toContain("job seeker");
      cleanup();
    }
  });

  it("shows no line for a signed-out or still-loading session", () => {
    auth.isSignedIn = false;
    const view = render(<SignedInWelcome access={access("signed-out")} />);
    expect(screen.queryByTestId("signed-in-welcome")).toBeNull();
    auth.isLoaded = false; auth.isSignedIn = true;
    view.rerender(<SignedInWelcome access={access("unverified")} />);
    expect(screen.queryByTestId("signed-in-welcome")).toBeNull();
  });

  it("a new account in the same tab is welcomed", () => {
    markSignedInWelcomeShown("11");
    render(<SignedInWelcome access={access("unverified")} currentPath="/explore" />);
    expect(screen.getByTestId("signed-in-welcome")).toBeTruthy();
  });

  it("closes with the dismiss button and does not add a black commit", () => {
    const { container } = render(<SignedInWelcome access={access("unverified")} currentPath="/explore" />);
    expect(container.querySelector("[data-g-primary]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss welcome" }));
    expect(screen.queryByTestId("signed-in-welcome")).toBeNull();
  });

  it("appears only once in StrictMode for the same userId", () => {
    const view = render(<React.StrictMode><SignedInWelcome access={access("unverified")} currentPath="/explore" /></React.StrictMode>);
    expect(screen.getAllByTestId("signed-in-welcome")).toHaveLength(1);
    view.unmount();
    render(<SignedInWelcome access={access("unverified")} currentPath="/explore" />);
    expect(screen.queryByTestId("signed-in-welcome")).toBeNull();
  });
});
