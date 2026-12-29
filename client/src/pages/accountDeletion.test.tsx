// @vitest-environment jsdom
// PRIVACY-self-serve-account-deletion (D-2023): the public page a store reviewer reads.
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import AccountDeletion from "./AccountDeletion";
import { ERASURE_COMPLETE_EMAIL, SELF_SERVE_DELETE_CONFIRMATION } from "@shared/privacyErasure";

afterEach(cleanup);

describe("AccountDeletion", () => {
  it("states the in-app path, what is deleted, what is kept and how to get help without signing in", () => {
    const { container } = render(<AccountDeletion />);
    expect(screen.getByRole("heading", { name: /Delete your account\./ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Delete your account in Settings" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "What is deleted" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "What is kept" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "If you cannot sign in" })).toBeTruthy();
    const text = container.querySelector('[data-skipwait-snapshot="account-deletion"]')?.textContent ?? "";
    expect(text).toContain(`Type ${SELF_SERVE_DELETE_CONFIRMATION} to confirm`);
    expect(text).toContain("Deletion happens right away and cannot be undone");
    expect(text).toContain("Messages you wrote are replaced with “Deleted message”");
    expect(text).toContain(ERASURE_COMPLETE_EMAIL.lines[2]);
    expect(text).toContain("support@skipwait.me");
    expect(screen.getByRole("link", { name: "Settings → Account" }).getAttribute("href")).toBe("/settings?section=account");
    expect(screen.getAllByRole("link", { name: /support/i }).some(link => link.getAttribute("href") === "/support")).toBe(true);
  });

  it("gives the breadcrumb Home link a 44px phone hit box without changing its destination", () => {
    render(<AccountDeletion />);
    const home = within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole("link", { name: "Home" });
    expect(home.getAttribute("href")).toBe("/");
    expect(home.className.split(/\s+/)).toEqual(expect.arrayContaining([
      "max-gdesk:inline-flex", "max-gdesk:min-h-11", "max-gdesk:min-w-11", "max-gdesk:items-center", "max-gdesk:justify-center",
    ]));
  });
});
