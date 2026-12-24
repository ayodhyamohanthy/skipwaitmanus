// @vitest-environment jsdom
// OPS-seo-summary (packet docs/plans/OPS-seo-what-is.md): /about opens with one
// category summary sentence, the same definition line search engines already
// read in llms.txt and the home metadata. It must sit above the page sections,
// so a crawler meets the category before any detail.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Router } from "wouter";
import About from "../../About";
import { ABOUT_CATEGORY_SUMMARY } from "@shared/landingContent";

afterEach(cleanup);

it("opens /about with the category summary sentence above the first section", () => {
  window.history.replaceState({}, "", "/about");
  const { container } = render(<Router ssrPath="/about"><About /></Router>);
  expect(screen.getByText(ABOUT_CATEGORY_SUMMARY)).toBeTruthy();
  const text = container.textContent ?? "";
  const summaryAt = text.indexOf(ABOUT_CATEGORY_SUMMARY);
  expect(summaryAt).toBeGreaterThan(-1);
  expect(summaryAt).toBeLessThan(text.indexOf("What we do"));
});
