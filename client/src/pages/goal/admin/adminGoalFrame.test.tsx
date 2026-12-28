// @vitest-environment jsdom
// D-7000 / ADMIN-header-links-target: the admin goal frame's header links are 44px phone
// targets and the door labels wrap as whole links, while the desktop classes stay unchanged.
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ADMIN_DOORS, AdminGoalFrame } from "./AdminGoalFrame";

afterEach(cleanup);

describe("ADMIN-header-links-target: AdminGoalFrame header targets (D-7000)", () => {
  it("gives the brand home link a g-hit area and every door a 44px phone box with whole-label wrapping", () => {
    render(<AdminGoalFrame screen="admin-flow-health" current="/admin"><p>body</p></AdminGoalFrame>);
    const home = screen.getByRole("link", { name: "skipwait.me home" });
    expect(home.className).toContain("g-hit");
    expect(home.getAttribute("href")).toBe("/");
    const nav = screen.getByRole("navigation", { name: "Admin" });
    expect(nav.className).toContain("max-gdesk:flex-wrap");
    expect(nav.className).toContain("max-gdesk:gap-y-1");
    for (const door of ADMIN_DOORS) {
      const link = within(nav).getByRole("link", { name: door.label });
      expect(link.getAttribute("href")).toBe(door.href);
      expect(link.className).toContain("max-gdesk:inline-flex");
      expect(link.className).toContain("max-gdesk:min-h-11");
      expect(link.className).toContain("max-gdesk:items-center");
      expect(link.className).toContain("max-gdesk:whitespace-nowrap");
    }
    expect(within(nav).getByRole("link", { name: "Overview" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "Review queue" }).getAttribute("aria-current")).toBeNull();
  });

  it("keeps the desktop nav classes and the current-door underline unchanged", () => {
    render(<AdminGoalFrame screen="admin-feedback" current="/admin/feedback"><p>body</p></AdminGoalFrame>);
    const nav = screen.getByRole("navigation", { name: "Admin" });
    expect(nav.className).toContain("gap-3");
    expect(nav.className).toContain("gdesk:gap-4");
    expect(within(nav).getByRole("link", { name: "Feedback" }).className).toContain("text-g-ink underline decoration-g-ink underline-offset-[6px]");
    expect(within(nav).getByRole("link", { name: "Overview" }).className).toContain("hover:text-g-ink");
  });
});
