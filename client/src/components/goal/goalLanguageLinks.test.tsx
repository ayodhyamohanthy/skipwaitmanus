// @vitest-environment jsdom
// I18N-language-control (D-1300, #5837): one route-aware language control on the landings and the
// guides. Endonyms in their own script (lang), no flags, a nav named Language, and nothing to
// choose renders nothing.
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Router } from "wouter";
import { GoalLanguageLinks } from "./GoalLanguageLinks";
import { GoalGuidePage } from "@/pages/goal/policy/GoalGuidePage";
import { GUIDES } from "@/content/guides";
import { publicRoute } from "@shared/publicRoutes";

afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); });

const linkShape = (nav: HTMLElement) =>
  within(nav).getAllByRole("link").map(link => [
    (link.textContent ?? "").trim(),
    link.getAttribute("href"),
    link.getAttribute("lang"),
    link.getAttribute("hreflang"),
  ]);

describe("GoalLanguageLinks", () => {
  it("lists only the route's twins under a nav named Language, with each endonym in its own lang", () => {
    render(<GoalLanguageLinks path="/how-to-ask-for-a-referral" />);
    const nav = screen.getByRole("navigation", { name: "Language" });
    expect(linkShape(nav)).toEqual([
      ["हिन्दी", "/hi/job-referral-kaise-maange", "hi", "hi"],
      ["español", "/es/como-pedir-un-referido", "es", "es"],
      ["Português (Brasil)", "/pt-br/como-pedir-uma-indicacao", "pt-BR", "pt-BR"],
    ]);
  });

  it("offers the other locale and English from the Spanish landing, and no link back to itself", () => {
    render(<GoalLanguageLinks path="/es" />);
    const nav = screen.getByRole("navigation", { name: "Language" });
    expect(linkShape(nav)).toEqual([
      ["English", "/", "en", "en"],
      ["Português (Brasil)", "/pt-br", "pt-BR", "pt-BR"],
    ]);
  });

  it("falls back to the language's landing for an unclustered route", () => {
    render(<GoalLanguageLinks path="/pricing" />);
    const nav = screen.getByRole("navigation", { name: "Language" });
    expect(linkShape(nav)).toEqual([
      ["English", "/", "en", "en"],
      ["español", "/es", "es", "es"],
      ["Português (Brasil)", "/pt-br", "pt-BR", "pt-BR"],
    ]);
  });

  it("renders nothing when there is only one language to choose (nothing to choose)", () => {
    const { container } = render(<GoalLanguageLinks links={[{ hreflang: "es", endonym: "español", path: "/es" }]} />);
    expect(container.querySelector('nav[aria-label="Language"]')).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("renders nothing when there are no links", () => {
    const { container } = render(<GoalLanguageLinks links={[]} />);
    expect(container.querySelector("nav")).toBeNull();
  });

  it("gives every language link a 44px phone hit box while keeping its endonym, href and lang", () => {
    render(<GoalLanguageLinks path="/how-to-ask-for-a-referral" />);
    const nav = screen.getByRole("navigation", { name: "Language" });
    const links = within(nav).getAllByRole("link");
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link.className.split(/\s+/)).toEqual(expect.arrayContaining(["g-hit", "inline-flex", "min-h-11", "items-center"]));
    }
  });

  it("replaces the guide's bespoke twin line with the same control", () => {
    const guide = GUIDES.find(item => item.route === "/how-to-ask-for-a-referral");
    const route = publicRoute("/how-to-ask-for-a-referral");
    if (!guide || !route) throw new Error("the English ask guide route is missing");
    const { container } = render(<Router ssrPath={guide.route}><GoalGuidePage guide={guide} route={route} /></Router>);
    const nav = container.querySelector('nav[aria-label="Language"]');
    expect(nav).not.toBeNull();
    expect(linkShape(nav as HTMLElement).map(link => link[0])).toEqual(["हिन्दी", "español", "Português (Brasil)"]);
    expect(container.textContent).not.toContain("Read this guide in English");
  });
});
