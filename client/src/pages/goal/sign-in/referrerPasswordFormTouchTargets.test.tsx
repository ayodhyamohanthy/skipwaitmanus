// @vitest-environment jsdom
// REFER-password-form-touch-targets (D-1229, DEVICE_PRINCIPLES §1 rule 2): the referrer password
// form's Forgot password? link and Email me a code instead button are below the 44x44 phone target
// rule. Both become a 44px-tall phone box inline with their text (the existing g-hit ::after would
// overlap the password field above the link), while labels, href, click behaviour and the desktop
// box stay unchanged.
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

describe("REFER-password-form-touch-targets: both recovery controls carry a 44px phone box", () => {
  it("gives Forgot password? and Email me a code instead the phone box classes", () => {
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
    for (const control of [forgot, useCode]) {
      expect(classesOf(control)).toContain("max-gdesk:inline-flex");
      expect(classesOf(control)).toContain("max-gdesk:min-h-11");
      expect(classesOf(control)).toContain("max-gdesk:min-w-11");
      expect(classesOf(control)).toContain("max-gdesk:items-center");
    }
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
