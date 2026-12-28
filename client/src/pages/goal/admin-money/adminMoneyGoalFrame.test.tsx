// @vitest-environment jsdom
// D-7000 / ADMIN-header-links-target: the money-ops goal frame's header links are 44px phone
// targets and the door labels wrap as whole links, while the desktop classes stay unchanged.
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AdminMoneyGoalFrame } from "./AdminMoneyGoalFrame";
import { MONEY_DOORS } from "./adminMoneyCopy";

afterEach(cleanup);

describe("ADMIN-header-links-target: AdminMoneyGoalFrame header targets (D-7000)", () => {
  it("gives the brand home link a g-hit area and every money door a 44px phone box with whole-label wrapping", () => {
    render(<AdminMoneyGoalFrame screen="admin-money-check" current="/admin/money-check"><p>body</p></AdminMoneyGoalFrame>);
    const home = screen.getByRole("link", { name: "skipwait.me home" });
    expect(home.className).toContain("g-hit");
    expect(home.getAttribute("href")).toBe("/");
    const nav = screen.getByRole("navigation", { name: "Money operations" });
    expect(nav.className).toContain("max-gdesk:flex-wrap");
    expect(nav.className).toContain("max-gdesk:gap-y-1");
    for (const door of MONEY_DOORS) {
      const link = within(nav).getByRole("link", { name: door.label });
      expect(link.getAttribute("href")).toBe(door.href);
      expect(link.className).toContain("max-gdesk:inline-flex");
      expect(link.className).toContain("max-gdesk:min-h-11");
      expect(link.className).toContain("max-gdesk:items-center");
      expect(link.className).toContain("max-gdesk:whitespace-nowrap");
    }
    expect(within(nav).getByRole("link", { name: "Money check" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "Catalog sync" }).getAttribute("aria-current")).toBeNull();
  });

  it("keeps the desktop nav classes and the current-door underline unchanged", () => {
    render(<AdminMoneyGoalFrame screen="admin-payments" current="/admin/payments"><p>body</p></AdminMoneyGoalFrame>);
    const nav = screen.getByRole("navigation", { name: "Money operations" });
    expect(nav.className).toContain("gap-3");
    expect(nav.className).toContain("gdesk:gap-4");
    expect(within(nav).getByRole("link", { name: "Payment reviews" }).className).toContain("text-g-ink underline decoration-g-ink underline-offset-[6px]");
    expect(within(nav).getByRole("link", { name: "Money check" }).className).toContain("hover:text-g-ink");
  });
});
