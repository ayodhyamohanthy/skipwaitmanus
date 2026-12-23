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
import type { CompanyAccess } from "@/components/referrer-home/referrerData";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";
import { referrerSignInHref } from "@/lib/referrerSignIn";

let ReferrerVerifyLink: typeof import("./ReferrerVerifyLink").ReferrerVerifyLink;
const state: { access: ReferrerAccessState } = { access: { status: "signed-out" } };
const stepUpImportedFor = vi.fn();
const captureClientError = vi.fn();

vi.mock("@/lib/sentry", () => ({ captureClientError }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => state.access }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const access = (overrides: Partial<CompanyAccess> = {}): CompanyAccess => ({
  verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: false, ...overrides,
});

const renderLink = (props: { companyDomain?: string | null; onClick?: () => void } = {}) => render(
  <ReferrerVerifyLink companyDomain={props.companyDomain} onClick={props.onClick}>Verify your work email</ReferrerVerifyLink>,
);

beforeEach(async () => {
  // React.lazy caches both success and failure. Observe a fresh import for each verdict.
  vi.resetModules();
  vi.doMock("@/components/goal/GoalWorkEmailStepUp", () => {
    stepUpImportedFor(state.access.status);
    return { GoalWorkEmailStepUp: ({ access }: { access: CompanyAccess }) => <div data-testid="step-up">Step up {access.domain}</div> };
  });
  ({ ReferrerVerifyLink } = await import("./ReferrerVerifyLink"));
});

afterEach(() => {
  cleanup();
  vi.doUnmock("@/components/goal/GoalWorkEmailStepUp");
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  state.access = { status: "signed-out" };
});

describe("ReferrerVerifyLink", () => {
  it("sends a signed-out visitor to the referrer door /refer without loading the step-up", async () => {
    state.access = { status: "signed-out" };
    renderLink({ companyDomain: "acme.com" });
    const link = screen.getByRole("link", { name: "Verify your work email" });
    expect(link.getAttribute("href")).toBe("/refer");
    expect(link.getAttribute("href")).not.toContain("/sign-in");
    await act(() => vi.dynamicImportSettled());
    expect(stepUpImportedFor).not.toHaveBeenCalled();
  });

  it("sends a signed-in unverified account to the in-portal /verify enrollment", () => {
    state.access = { status: "unverified", access: access({ verified: false, domain: "" }) };
    renderLink({ companyDomain: "acme.com" });
    const link = screen.getByRole("link", { name: "Verify your work email" });
    expect(link.getAttribute("href")).toBe("/verify");
    expect(link.getAttribute("href")).not.toContain("/sign-in");
  });

  it("loads the in-session step-up only for code_required and never shows a link while loading", async () => {
    state.access = { status: "checking" };
    const { rerender } = renderLink();
    await act(() => vi.dynamicImportSettled());
    expect(stepUpImportedFor).not.toHaveBeenCalled();
    state.access = { status: "code_required", access: access({ codeRequired: true }) };
    rerender(<ReferrerVerifyLink companyDomain="acme.com">Verify your work email</ReferrerVerifyLink>);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Verify your work email").tagName).toBe("SPAN");
    expect((await screen.findByTestId("step-up")).textContent).toContain("acme.com");
    expect(stepUpImportedFor).toHaveBeenCalledWith("code_required");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("reports a failed step-up and offers only a reload in the same session", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("Step-up module unavailable");
    vi.doMock("@/components/goal/GoalWorkEmailStepUp", () => ({ get GoalWorkEmailStepUp() { throw failure; } }));
    const reload = vi.fn();
    const onClick = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    state.access = { status: "code_required", access: access({ codeRequired: true }) };
    const { container } = renderLink({ companyDomain: "acme.com", onClick });
    expect(container.querySelector("a")).toBeNull();
    await act(() => vi.dynamicImportSettled());
    expect(screen.getByRole("alert").textContent).toContain("work email verification");
    expect(captureClientError).toHaveBeenCalledWith(failure, expect.objectContaining({ boundary: "referrer-work-email-step-up" }));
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
    state.access = { status: "error", error: new Error("offline"), retrying: false, retry: vi.fn() };
    renderLink({ companyDomain: "acme.com" });
    expect(screen.getByRole("link", { name: "Verify your work email" }).getAttribute("href")).toBe(referrerSignInHref());
  });

  it("gives a verified referrer at the same company the review queue", () => {
    state.access = { status: "verified", access: access() };
    renderLink({ companyDomain: "ACME.com" });
    const link = screen.getByRole("link", { name: "Review referral requests" });
    expect(link.getAttribute("href")).toBe("/queue");
    expect(screen.queryByRole("link", { name: "Verify your work email" })).toBeNull();
  });

  it("gives a verified referrer at another company the share-a-role door", () => {
    state.access = { status: "verified", access: access() };
    renderLink({ companyDomain: "other.com" });
    const link = screen.getByRole("link", { name: "Share a role" });
    expect(link.getAttribute("href")).toBe("/post-opportunity");
  });

  it("gives a verified referrer with no company domain the share-a-role door", () => {
    state.access = { status: "verified", access: access() };
    renderLink();
    expect(screen.getByRole("link", { name: "Share a role" }).getAttribute("href")).toBe("/post-opportunity");
  });

  it("keeps the caller's click handler on the link", () => {
    const onClick = vi.fn();
    state.access = { status: "unverified", access: access({ verified: false, domain: "" }) };
    renderLink({ companyDomain: "acme.com", onClick });
    fireEvent.click(screen.getByRole("link", { name: "Verify your work email" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
