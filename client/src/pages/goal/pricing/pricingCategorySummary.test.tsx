// @vitest-environment jsdom
// OPS-seo-summary (packet docs/plans/OPS-seo-what-is.md): /pricing opens with
// one category summary sentence naming what skipwait.me is before it prices
// anything, so a crawler and a first-time reader meet the category first.
// Public and fetch-free, like the page it tests.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Pricing from "../../Pricing";
import { PRICING_CATEGORY_SUMMARY } from "@shared/landingContent";

const fetchSpy = vi.fn(() => { throw new Error("/pricing must not fetch"); });

beforeEach(() => { fetchSpy.mockClear(); vi.stubGlobal("fetch", fetchSpy); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("opens /pricing with the category summary sentence before the prices", () => {
  const { container } = render(<Pricing />);
  expect(screen.getByText(PRICING_CATEGORY_SUMMARY)).toBeTruthy();
  const text = container.textContent ?? "";
  const summaryAt = text.indexOf(PRICING_CATEGORY_SUMMARY);
  expect(summaryAt).toBeGreaterThan(-1);
  expect(summaryAt).toBeLessThan(text.indexOf("Prices are in Indian rupees"));
  expect(summaryAt).toBeLessThan(text.indexOf("Free"));
  expect(fetchSpy).not.toHaveBeenCalled();
});
