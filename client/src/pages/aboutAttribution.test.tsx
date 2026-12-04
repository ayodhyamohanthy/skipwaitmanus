// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Router } from "wouter";
import About from "./About";

afterEach(cleanup);
it("exposes source, license and modification credit to public readers and assistive technology", () => {
  window.history.replaceState({}, "", "/about");
  render(<Router ssrPath="/about"><About /></Router>);
  expect(screen.getByRole("heading", { name: "4. Place data" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "GeoNames", exact: true }).getAttribute("href")).toBe("https://www.geonames.org/");
  expect(screen.getByRole("link", { name: "CC BY 4.0", exact: true }).getAttribute("href")).toBe("https://creativecommons.org/licenses/by/4.0/");
  expect(screen.getByText(/Filtered and normalized for location search; coordinates rounded\./)).toBeTruthy();
});
