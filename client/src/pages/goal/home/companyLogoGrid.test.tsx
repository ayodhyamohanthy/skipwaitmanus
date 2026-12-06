// @vitest-environment jsdom
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CompanyLogoGrid } from "./CompanyLogoGrid";
import { LANDING_COMPANIES, LANDING_COMPANIES_NOTE } from "@shared/landingContent";

afterEach(cleanup);
const logoPath = (slug: string) => path.join(process.cwd(), "client/public/brand/companies", `${slug}.svg`);

describe("hero company logo grid (owner, Dec 7 2026)", () => {
  it("shows every company's name as a link to its /explore page", () => {
    render(<CompanyLogoGrid />);
    for (const company of LANDING_COMPANIES) {
      const link = screen.getByRole("link", { name: company.name });
      expect(link.getAttribute("href")).toBe(`/explore/${company.slug}`);
    }
  });

  // The directory is served from the database (/api/companies), so "is on the platform" is checked live
  // when the list changes (Dec 7 2026: all eight returned by https://skipwait.me/api/companies).
  it("has a logo file for every listed company", () => {
    for (const company of LANDING_COMPANIES) {
      expect(existsSync(logoPath(company.slug)), company.name).toBe(true);
    }
  });

  it("says a logo is not an endorsement and never claims a partnership", () => {
    render(<CompanyLogoGrid />);
    expect(screen.getByText(LANDING_COMPANIES_NOTE)).toBeTruthy();
    expect(LANDING_COMPANIES_NOTE).toMatch(/does not mean the company endorses or partners/);
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/trusted by|partners? with us|our partners|hiring partners/i);
  });

  it("keeps logos decorative (the name is the text) and loads no third-party image", () => {
    const { container } = render(<CompanyLogoGrid />);
    for (const img of Array.from(container.querySelectorAll("img"))) {
      expect(img.getAttribute("alt")).toBe("");
      expect(img.getAttribute("src")).toMatch(/^\/brand\/companies\/[a-z]+\.svg$/);
    }
    for (const company of LANDING_COMPANIES) {
      expect(readFileSync(logoPath(company.slug), "utf8")).not.toMatch(/<script|onload=/i);
    }
  });
});
