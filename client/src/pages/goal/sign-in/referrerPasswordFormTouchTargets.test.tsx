// @vitest-environment jsdom
// REFER-password-form-touch-targets (D-1229, DEVICE_PRINCIPLES §1 rule 2): the referrer password
// form's Forgot password? link and Email me a code instead button are below the 44x44 phone target
// rule. Both carry .g-hit (the existing 44px hit area, index.css:489-490) without changing the
// labels, href, click behaviour or desktop box.
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReferrerPasswordForm } from "./ReferrerPasswordForm";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => false,
  browserSupportsWebAuthnAutofill: async () => false,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

afterEach(cleanup);

const classesOf = (el: Element | null) => el?.className ?? "";

describe("REFER-password-form-touch-targets: both recovery controls carry the 44px hit area", () => {
  it("gives Forgot password? and Email me a code instead the g-hit class", () => {
    render(
      <ReferrerPasswordForm
        initialEmail="ref@acme.com"
        onSignedIn={vi.fn()}
        onUseCode={vi.fn()}
        referrerPasskeysEnabled={false}
      />,
    );
    const forgot = screen.getByRole("link", { name: "Forgot password?" });
    const useCode = screen.getByRole("button", { name: "Email me a code instead" });
    expect(classesOf(forgot)).toContain("g-hit");
    expect(classesOf(useCode)).toContain("g-hit");
  });

  it("keeps the Forgot password? href and the code button's click behaviour", () => {
    const onUseCode = vi.fn();
    render(
      <ReferrerPasswordForm
        initialEmail="ref@acme.com"
        onSignedIn={vi.fn()}
        onUseCode={onUseCode}
        referrerPasskeysEnabled={false}
      />,
    );
    expect(screen.getByRole("link", { name: "Forgot password?" }).getAttribute("href")).toBe("/forgot-password?intent=referrer");
    fireEvent.click(screen.getByRole("button", { name: "Email me a code instead" }));
    expect(onUseCode).toHaveBeenCalledWith("ref@acme.com");
  });
});
