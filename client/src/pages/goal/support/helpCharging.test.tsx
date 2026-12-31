// @vitest-environment jsdom
// SPEC-first-ask C: the composer's "How charging works" link points at /help#charging, so that anchor has
// to exist and say the three things the one sentence above Send leaves out. Without this section the link
// is a dead anchor (D-153), which is why the copy and the section land in one commit.
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import GoalHelp from "./GoalHelp";

afterEach(() => cleanup());

describe("help page charging section (SPEC-first-ask C)", () => {
  it("has the charging anchor the composer links to, with the three facts the sentence leaves out", () => {
    const { container } = render(<GoalHelp />);
    const section = container.querySelector("#charging") as HTMLElement | null;
    expect(section).not.toBeNull();
    const heading = within(section as HTMLElement).getByRole("heading", { name: "How charging works" });
    expect(heading.id).toBe("charging-heading");
    const text = (section as HTMLElement).textContent ?? "";
    expect(text).toContain("You are charged when a verified employee can see your request.");
    expect(text).toContain("You get it back if you withdraw before anyone picks it up.");
    expect(text).toContain("A referral request a referrer picked up and acted on is not refunded.");
    // The policy page the section points at is the one that already exists, not a new route.
    expect(within(section as HTMLElement).getByRole("link", { name: "Refund policy" }).getAttribute("href")).toBe("/refunds");
    expect(screen.getByRole("navigation", { name: "Rules & policies" })).toBeTruthy();
  });
});
