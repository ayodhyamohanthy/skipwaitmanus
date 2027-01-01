// @vitest-environment jsdom
// EMPLOYER-for-companies-consent-band: on a first-visit phone the pinned consent card sat over the page's one
// black commit ("Request a demo"): 33 of 48 px at 390x844 on first paint and all 48 px after
// scrollIntoView({block:"nearest"}) at 375x667, 360x640 and 320x568. The page now pays the published band
// (--sw-consent-height): the hero's and the next-step block's phone spacing collapses by the band, the column
// reserves the band as phone bottom padding, and the demo form/commit carry the band's scroll margin, as
// /explore, /pricing and the company page pin theirs. A stored choice (0px band) leaves today's spacing exactly.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import GoalForCompanies from "./GoalForCompanies";

const SCROLL_MB = "max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";
const PB_BAND = "max-gdesk:pb-[var(--sw-consent-height,0px)]";
const HERO_PT_BAND = "max-gdesk:pt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))]";
const HERO_PB_BAND = "max-gdesk:pb-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))]";
const SECTION_PT_BAND = "max-gdesk:[&>section]:pt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]";
const REASON_MT_BAND = "max-gdesk:[&>section>p:first-of-type]:mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the /for-companies demo commit clears the consent band on phones", () => {
  it("collapses the hero and next-step phone spacing by the band and reserves the band at the column", () => {
    render(<GoalForCompanies />);
    const commit = screen.getByRole("button", { name: /Request a demo/ });
    const hero = screen.getByRole("heading", { level: 1 }).closest("section");
    expect(hero).toBeTruthy();
    expect(hero?.className).toContain(HERO_PT_BAND);
    expect(hero?.className).toContain(HERO_PB_BAND);

    const nextStep = screen.getByRole("region", { name: "Your next step" });
    const block = nextStep.parentElement;
    expect(block).toBeTruthy();
    expect(block?.className).toContain(SCROLL_MB);
    expect(block?.className).toContain(SECTION_PT_BAND);
    expect(block?.className).toContain(REASON_MT_BAND);

    const column = hero?.parentElement;
    expect(column?.className).toContain("grid");
    expect(column?.className).toContain(PB_BAND);

    expect(commit.className).toContain(SCROLL_MB);
  });

  it("keeps the desktop layout unchanged (base gap, hero padding and commit width)", () => {
    render(<GoalForCompanies />);
    const commit = screen.getByRole("button", { name: /Request a demo/ });
    const hero = screen.getByRole("heading", { level: 1 }).closest("section");
    const column = hero?.parentElement;
    expect(column?.className.split(/\s+/)).toContain("gap-6");
    expect(hero?.className.split(/\s+/)).toEqual(expect.arrayContaining(["p-5", "gdesk:p-6"]));
    expect(commit.className.split(/\s+/)).toEqual(expect.arrayContaining(["w-full", "gdesk:w-auto"]));
  });
});
