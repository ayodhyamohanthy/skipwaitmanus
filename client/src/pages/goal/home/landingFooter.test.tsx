// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { LandingFooter } from "../how-it-works/LandingProofSections";

afterEach(cleanup);

describe("LandingFooter language switch (D-973)", () => {
  it("shows visible English, Español and Português links with their language tags", () => {
    const memory = memoryLocation({ path: "/", record: true });
    render(<Router hook={memory.hook}><LandingFooter /></Router>);
    const nav = screen.getByRole("navigation", { name: "Languages" });
    const links = within(nav).getAllByRole("link");
    expect(links.map(link => [link.textContent, link.getAttribute("href"), link.getAttribute("hreflang"), link.getAttribute("lang")])).toEqual([
      ["English", "/", "en", "en"],
      ["Español", "/es", "es", "es"],
      ["Português (Brasil)", "/pt-br", "pt-BR", "pt-BR"],
    ]);
  });
});
