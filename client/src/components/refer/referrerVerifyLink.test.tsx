// @vitest-environment jsdom
// REFER-company-verify-link (D-940, D-919, D-057) and REFER-door-entries (D-948):
// the company-page and demand-line "Verify your work email" links follow the
// signed-in referrer verdict: a signed-out visitor meets the referrer door /refer
// before any work-email field (D-508/D-511), a signed-in unverified account adds
// its work email at the in-portal /verify enrollment, a code_required session gets
// the in-session step-up, and a verified referrer gets a real next step.
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";
import { referrerSignInHref } from "@/lib/referrerSignIn";

let ReferrerVerifyLink: typeof import("./ReferrerVerifyLink").ReferrerVerifyLink;

const state = vi.hoisted(() => ({
  access: { status: "signed-out" } as unknown as ReferrerAccessState,
  stepUpImportedFor: vi.fn(),
}));

vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => state.access }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const access = (overrides: Record<string, unknown> = {}) => ({
  verified: true, domain: "acme.com", workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: false, ...overrides,
});

const renderLink = (props: { companyDomain?: string | null; onClick?: () => void } = {}) => render(
  <ReferrerVerifyLink companyDomain={props.companyDomain} onClick={props.onClick}>Verify your work email</ReferrerVerifyLink>,
);

beforeEach(async () => {
  // Neither a cached lazy result nor an earlier mock import should satisfy the next case.
  vi.resetModules();
  state.stepUpImportedFor.mockClear();
  vi.doMock("@/components/goal/GoalWorkEmailStepUp", () => {
    state.stepUpImportedFor(state.access.status);
    return {
      GoalWorkEmailStepUp: ({ access }: { access: { domain?: string } }) => <div data-testid="step-up">Step up {access.domain}</div>,
    };
  });
  ({ ReferrerVerifyLink } = await import("./ReferrerVerifyLink"));
});

afterEach(() => {
  cleanup();
  vi.doUnmock("@/components/goal/GoalWorkEmailStepUp");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  state.access = { status: "signed-out" } as unknown as ReferrerAccessState;
});

describe("ReferrerVerifyLink", () => {
  it("sends a signed-out visitor to the referrer door /refer without loading the step-up", async () => {
    state.access = { status: "signed-out" };
    renderLink({ companyDomain: "acme.com" });
    const link = screen.getByRole("link", { name: "Verify your work email" });
    expect(link.getAttribute("href")).toBe("/refer");
    expect(link.getAttribute("href")).not.toContain("/sign-in");
    await act(() => vi.dynamicImportSettled());
    expect(state.stepUpImportedFor).not.toHaveBeenCalledWith("signed-out");
  });

  it("sends a signed-in unverified account to the in-portal /verify enrollment with the company it came from", () => {
    state.access = { status: "unverified", access: access({ verified: false, domain: "", workEmailDomain: null }) } as unknown as ReferrerAccessState;
    renderLink({ companyDomain: "acme.com" });
    const link = screen.getByRole("link", { name: "Verify your work email" });
    // REFER-verify-company-context (D-1012): the company page's employee link keeps its company.
    expect(link.getAttribute("href")).toBe("/verify?company=acme.com");
    expect(link.getAttribute("href")).not.toContain("/sign-in");
  });

  it("keeps the plain /verify enrollment when the company page gave no domain", () => {
    state.access = { status: "unverified", access: access({ verified: false, domain: "", workEmailDomain: null }) } as unknown as ReferrerAccessState;
    renderLink({ companyDomain: "  " });
    expect(screen.getByRole("link", { name: "Verify your work email" }).getAttribute("href")).toBe("/verify");
    cleanup();
    renderLink();
    expect(screen.getByRole("link", { name: "Verify your work email" }).getAttribute("href")).toBe("/verify");
  });

  it("shows the in-session step-up for a code_required session and no link even while loading", async () => {
    state.access = { status: "code_required", access: access({ codeRequired: true }) } as unknown as ReferrerAccessState;
    renderLink({ companyDomain: "acme.com" });
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Verify your work email").tagName).toBe("SPAN");
    expect((await screen.findByTestId("step-up")).textContent).toContain("acme.com");
    expect(state.stepUpImportedFor).toHaveBeenCalledWith("code_required");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("offers only an in-session reload if the required step-up fails to load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.doMock("@/components/goal/GoalWorkEmailStepUp", () => ({
      get GoalWorkEmailStepUp() { throw new Error("Step-up module unavailable"); },
    }));
    const reload = vi.fn();
    const onClick = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    state.access = { status: "code_required", access: access({ codeRequired: true }) };
    const { container } = renderLink({ companyDomain: "acme.com", onClick });
    expect(container.querySelector("a")).toBeNull();
    await act(() => vi.dynamicImportSettled());
    expect(screen.getByRole("alert").textContent).toContain("work email verification");
    expect(screen.queryByTestId("step-up")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reload page" }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("shows plain text while the verdict is checking", () => {
    state.access = { status: "checking" };
    renderLink({ companyDomain: "acme.com" });
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Verify your work email")).toBeTruthy();
  });

  it("falls back to the work-email sign-in when the verdict check fails", () => {
    state.access = { status: "error", error: new Error("offline"), retrying: false, retry: vi.fn() } as unknown as ReferrerAccessState;
    renderLink({ companyDomain: "acme.com" });
    expect(screen.getByRole("link", { name: "Verify your work email" }).getAttribute("href")).toBe(referrerSignInHref());
  });

  it("gives a verified referrer at the same company the review queue", () => {
    state.access = { status: "verified", access: access() } as unknown as ReferrerAccessState;
    renderLink({ companyDomain: "ACME.com" });
    const link = screen.getByRole("link", { name: "Review referral requests" });
    expect(link.getAttribute("href")).toBe("/queue");
    expect(screen.queryByRole("link", { name: "Verify your work email" })).toBeNull();
  });

  it("gives a verified referrer at another company the share-a-role door", () => {
    state.access = { status: "verified", access: access() } as unknown as ReferrerAccessState;
    renderLink({ companyDomain: "other.com" });
    const link = screen.getByRole("link", { name: "Share a role" });
    expect(link.getAttribute("href")).toBe("/post-opportunity");
  });

  it("gives a verified referrer with no company domain the share-a-role door", () => {
    state.access = { status: "verified", access: access() } as unknown as ReferrerAccessState;
    renderLink();
    expect(screen.getByRole("link", { name: "Share a role" }).getAttribute("href")).toBe("/post-opportunity");
  });

  it("keeps the caller's click handler on the link", () => {
    const onClick = vi.fn();
    state.access = { status: "unverified", access: access({ verified: false, domain: "", workEmailDomain: null }) } as unknown as ReferrerAccessState;
    renderLink({ companyDomain: "acme.com", onClick });
    fireEvent.click(screen.getByRole("link", { name: "Verify your work email" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
