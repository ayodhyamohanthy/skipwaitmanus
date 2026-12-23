// @vitest-environment jsdom
// W0 "More" (designer, Oct 21 2026): exact button name, the four disclosure
// rows, opens upward, closes on Escape and on outside pointer.
// D-048-dark-mode §3.2: one ghost Appearance control switches Light/Dark.
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { GoalMoreMenu } from "./GoalMoreMenu";

describe("GoalMoreMenu (W0)", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove("dark");
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    document.documentElement.classList.remove("dark");
  });

  it("renders a button named exactly More in both variants", () => {
    render(<><GoalMoreMenu variant="rail" /><GoalMoreMenu variant="bar" /></>);
    expect(screen.getAllByRole("button", { name: "More" })).toHaveLength(2);
  });

  it("opens upward with the price rows, the four disclosure rows and Give Feedback, and closes on Escape", () => {
    render(<GoalMoreMenu variant="rail" />);
    const button = screen.getByRole("button", { name: "More" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const menu = screen.getByRole("menu", { name: "More" });
    expect(menu.className).toContain("bottom-full");
    const rows = screen.getAllByRole("menuitem");
    // SCORECARD-nav-shell (owner, 21 Dec 2026, UX verdict 1): on a phone the app shell has no other route
    // DAILY-RETURN-alerts-centre: the bar is four nav slots plus More, so Referrals offered leads the
    // menu as a nav destination; Pricing and Plans follow, then the four disclosure rows and Give Feedback.
    expect(rows.map(row => row.textContent)).toEqual(["Referrals offered", "Pricing", "Plans", "Help & safety", "Terms", "Privacy", "Support", "Give Feedback"]);
    expect(rows.map(row => row.getAttribute("href"))).toEqual(["/wall", "/pricing", "/plans", "/help", "/terms", "/privacy", "/support", null]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("keeps the price rows and the four disclosure rows when feedbackEnabled is false (rollback)", () => {
    render(<GoalMoreMenu variant="rail" feedbackEnabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    const rows = screen.getAllByRole("menuitem");
    expect(rows.map(row => row.textContent)).toEqual(["Referrals offered", "Pricing", "Plans", "Help & safety", "Terms", "Privacy", "Support"]);
  });

  it("closes on an outside pointer and never on a click inside the card", () => {
    render(<div><GoalMoreMenu variant="bar" /><button type="button">elsewhere</button></div>);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.pointerDown(screen.getByRole("menu", { name: "More" }));
    expect(screen.queryByRole("menu")).not.toBeNull();
    fireEvent.pointerDown(screen.getByRole("button", { name: "elsewhere" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("shows Appearance as a ghost control that switches to dark and closes the menu", () => {
    render(
      <ThemeProvider switchable>
        <GoalMoreMenu variant="rail" />
      </ThemeProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    const toggle = screen.getByRole("menuitem", { name: "Appearance: Light" });
    expect(toggle.hasAttribute("data-g-primary")).toBe(false);
    expect(toggle.className).not.toContain("bg-g-primary");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    fireEvent.click(toggle);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("sw-theme")).toBe("dark");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("adds the permanent Turn on notifications entry to the phone menu only (D-489)", () => {
    render(<GoalMoreMenu variant="bar" feedbackEnabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    const entry = screen.getByRole("menuitem", { name: "Turn on notifications" });
    expect(entry.getAttribute("href")).toBe("/settings?section=notifications");
    cleanup();
    render(<GoalMoreMenu variant="rail" feedbackEnabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.queryByRole("menuitem", { name: "Turn on notifications" })).toBeNull();
  });

  it("reveals Give Feedback item only when feedbackEnabled is true", () => {
    render(<GoalMoreMenu variant="rail" feedbackEnabled />);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("menuitem", { name: "Give Feedback" })).toBeTruthy();
  });
});
