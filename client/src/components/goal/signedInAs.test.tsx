// @vitest-environment jsdom
// SHELL-who-signed-in (D-493): role comes only from the server's referrer verdict;
// name falls back to the email local part; checking/error never guesses a role.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SignedInAs, accountEmailOf, displayNameOf, initialsOf, roleSwitchFor, signedInIdentityOf, signedInRoleOf } from "./SignedInAs";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";

const access = (status: ReferrerAccessState["status"], companyName: string | null = null): ReferrerAccessState => {
  if (status === "error") return { status: "error", error: new Error("x"), retrying: false, retry: () => undefined };
  if (status === "signed-out" || status === "checking") return { status };
  return { status, access: { verified: status !== "unverified", domain: "acme.com", companyName, companyInitials: companyName ? "A" : null, codeRequired: status === "code_required" } } as ReferrerAccessState;
};

afterEach(cleanup);

describe("signedInRoleOf (D-493, server verdicts only)", () => {
  it("unverified is a job seeker", () => {
    expect(signedInRoleOf(access("unverified"))).toMatchObject({ line: "Job seeker", twoRoles: false });
  });

  it.each(["verified", "code_required"] as const)("%s is both roles at the server's company", status => {
    expect(signedInRoleOf(access(status, "Acme"))).toMatchObject({ line: "Job seeker and referrer · Acme", twoRoles: true });
  });

  it.each(["checking", "error", "signed-out"] as const)("%s shows no role, never a guess", status => {
    expect(signedInRoleOf(access(status))).toBeNull();
  });

  it("a verified account with no company name never invents one", () => {
    expect(signedInRoleOf(access("verified", null))?.line).toBe("Job seeker and referrer");
  });
});

describe("displayNameOf / accountEmailOf / initialsOf", () => {
  it("uses the full name when present, else the email local part", () => {
    expect(displayNameOf({ fullName: "Priya Sharma", primaryEmailAddress: { emailAddress: "priya@gmail.com" } })).toBe("Priya Sharma");
    expect(displayNameOf({ fullName: null, primaryEmailAddress: { emailAddress: "priya@gmail.com" } })).toBe("priya");
    expect(displayNameOf(null)).toBe("");
  });

  it("uses the primary email, else the first non-empty address, never a guessed one", () => {
    expect(accountEmailOf({ primaryEmailAddress: { emailAddress: "a@acme.com" }, emailAddresses: [{ emailAddress: "b@gmail.com" }] })).toBe("a@acme.com");
    expect(accountEmailOf({ primaryEmailAddress: null, emailAddresses: [{ emailAddress: "" }, { emailAddress: "b@gmail.com" }] })).toBe("b@gmail.com");
    expect(accountEmailOf(null)).toBeNull();
  });

  it("builds two-letter initials from a name or the email handle", () => {
    expect(initialsOf({ fullName: "Priya Sharma" })).toBe("PS");
    expect(initialsOf({ primaryEmailAddress: { emailAddress: "priya@gmail.com" } })).toBe("PR");
  });
});

describe("SignedInAs sidebar block", () => {
  it("shows the name, role line, full-text title and accessible name", () => {
    const identity = signedInIdentityOf({ fullName: "Priya Sharma" }, access("verified", "Acme"));
    expect(identity).toMatchObject({ name: "Priya Sharma", role: "Job seeker and referrer · Acme", accessibleName: "Signed in as Priya Sharma, job seeker and referrer at Acme" });
    render(<SignedInAs {...identity!} />);
    expect(screen.getByRole("group", { name: "Signed in as Priya Sharma, job seeker and referrer at Acme" })).toBeTruthy();
    expect(screen.getByText("Priya Sharma").getAttribute("title")).toBe("Priya Sharma");
    expect(screen.getByText("Job seeker and referrer · Acme").getAttribute("title")).toBe("Job seeker and referrer · Acme");
  });

  it("while checking or on error shows the name with no role line", () => {
    for (const status of ["checking", "error"] as const) {
      const identity = signedInIdentityOf({ fullName: "Priya Sharma" }, access(status));
      expect(identity).toEqual({ name: "Priya Sharma", role: null, accessibleName: "Signed in as Priya Sharma", twoRoles: false });
      render(<SignedInAs {...identity!} />);
      expect(screen.getByText("Priya Sharma")).toBeTruthy();
      expect(screen.queryByText(/Job seeker|referrer/i)).toBeNull();
      cleanup();
    }
  });

  it("long names and roles keep full-text titles for truncation", () => {
    const longName = "A very long person name that will definitely overflow the sidebar";
    const longRole = "Job seeker and referrer · An Extremely Long Company Name International";
    render(<SignedInAs {...signedInIdentityOf({ fullName: longName }, access("verified", "An Extremely Long Company Name International"))!} />);
    expect(screen.getByText(longName).getAttribute("title")).toBe(longName);
    expect(screen.getByText(longRole).getAttribute("title")).toBe(longRole);
  });

  it("no-name user shows the email local part", () => {
    const identity = signedInIdentityOf({ fullName: null, primaryEmailAddress: { emailAddress: "priya@gmail.com" } }, access("unverified"));
    expect(identity?.name).toBe("priya");
    expect(identity?.accessibleName).toBe("Signed in as priya, job seeker");
  });
});

describe("roleSwitchFor (two-role switch link)", () => {
  it("offers Go to referring off referrer surfaces and Go to asking on them", () => {
    expect(roleSwitchFor(true, "/explore")).toEqual({ href: "/referrer-home", label: "Go to referring" });
    expect(roleSwitchFor(true, "/requests")).toEqual({ href: "/referrer-home", label: "Go to referring" });
    expect(roleSwitchFor(true, "/plans")).toEqual({ href: "/referrer-home", label: "Go to referring" });
    expect(roleSwitchFor(true, "/referrer-home")).toEqual({ href: "/explore", label: "Go to asking" });
    expect(roleSwitchFor(true, "/inbox")).toEqual({ href: "/explore", label: "Go to asking" });
    expect(roleSwitchFor(true, "/drives/new")).toEqual({ href: "/explore", label: "Go to asking" });
    expect(roleSwitchFor(true, "/verified-history")).toEqual({ href: "/explore", label: "Go to asking" });
  });

  it("gives no switch link to a one-role person", () => {
    expect(roleSwitchFor(false, "/explore")).toBeNull();
  });
});
