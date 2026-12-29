// @vitest-environment jsdom
import React from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import Pricing from "./Pricing";
afterEach(() => cleanup());

vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useLocation: () => ["/pricing"],
}));

describe("Pricing (D-095 item 4)", () => {
  it("a signed-out reader gets a call to action", () => {
    render(<Pricing />);
    const cta = screen.getByRole("link", { name: /see plans and prices/i });
    expect(cta).toBeTruthy();
    expect(cta.getAttribute("href")).toBe("/plans");
  });
});

// CONSENT-first-step-band (D-10002): on a first-visit phone the pinned card covers See plans and prices at
// 390x844; the next-step block reserves the published band and the tall-phone grid closes its gaps by it.
describe("the /pricing next step reserves the consent band", () => {
  it("puts the band reservation on the next-step block and the commit's scroll margin", () => {
    render(<Pricing />);
    const cta = screen.getByRole("link", { name: /see plans and prices/i });
    const step = cta.closest("section");
    expect(step).toBeTruthy();
    const reservation = step?.parentElement;
    expect(reservation?.className).toContain("max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]");
    expect(reservation?.className).toContain("max-gdesk:pb-[var(--sw-consent-height,0px)]");
    expect(reservation?.parentElement?.className).toContain("goal-pricing-grid");
    expect(cta.className).toContain("max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]");
  });

  it("collapses the /pricing step grid's gaps by the band only on tall phones, with a stored choice unchanged", () => {
    const css = readFileSync(path.join(__dirname, "..", "index.css"), "utf8");
    expect(css).toContain("@media (max-width: 640px) and (min-height: 825px)");
    expect(css).toContain('[data-goal-page="pricing"] .goal-pricing-grid { row-gap: max(0px, calc(1.5rem - var(--sw-consent-height, 0px))); }');
  });
});
