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

// Second pass (live first-paint leg at 375x667 and 360x640): the remaining lifts collapse the taller phone's
// spacing by the band too: the column's top gap, the heading/body line-heights toward their readable minimum,
// the form/field gaps and labels, and the column's top spacing. Every one is range-gated to 360-640px so a
// 320px phone stays exactly as it is today (commit below the fold, never under the card) and desktop is untouched.
const TALL_PHONE = "[@media(min-width:360px)_and_(max-width:640px)]:";
const COL_MT_BAND = TALL_PHONE + "mt-[calc(-1*min(2rem,var(--sw-consent-height,0px)))]";
const COL_GAP_BAND = TALL_PHONE + "gap-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]";
const H1_MT_BAND = TALL_PHONE + "mt-[max(0px,calc(0.25rem-var(--sw-consent-height,0px)))]";
const H1_LEAD_BAND = TALL_PHONE + "leading-[max(1.25rem,calc(1.75rem-var(--sw-consent-height,0px)))]";
const HERO_P_MT_BAND = TALL_PHONE + "mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]";
const HERO_P_LEAD_BAND = TALL_PHONE + "leading-[max(1rem,calc(1.25rem-var(--sw-consent-height,0px)))]";
const NEXT_H2_LEAD_BAND = TALL_PHONE + "[&>section>h2]:leading-[max(1.25rem,calc(1.75rem-var(--sw-consent-height,0px)))]";
const NEXT_REASON_LEAD_BAND = TALL_PHONE + "[&>section>p:first-of-type]:leading-[max(1rem,calc(1.25rem-var(--sw-consent-height,0px)))]";
const FIELD_GAP_BAND = TALL_PHONE + "[&_[data-testid=goal-field]]:gap-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]";
const LABEL_LEAD_BAND = TALL_PHONE + "[&_[data-testid=goal-field]>label]:leading-[max(1rem,calc(1.25rem-var(--sw-consent-height,0px)))]";
const FORM_MT_BAND = TALL_PHONE + "mt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]";
const FORM_GAP_BAND = TALL_PHONE + "gap-[max(0px,calc(0.75rem-var(--sw-consent-height,0px)))]";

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

  it("collapses the taller phone's spacing and line-heights by the band, gated to 360-640px", () => {
    render(<GoalForCompanies />);
    const h1 = screen.getByRole("heading", { level: 1 });
    const hero = h1.closest("section");
    const column = hero?.parentElement;
    expect(column?.className).toContain(COL_MT_BAND);
    expect(column?.className).toContain(COL_GAP_BAND);
    expect(h1.className).toContain(H1_MT_BAND);
    expect(h1.className).toContain(H1_LEAD_BAND);
    const heroBody = Array.from(hero?.querySelectorAll("p") ?? []).find(p => p.className.includes("max-w-xl"));
    expect(heroBody?.className).toContain(HERO_P_MT_BAND);
    expect(heroBody?.className).toContain(HERO_P_LEAD_BAND);

    const nextStep = screen.getByRole("region", { name: "Your next step" });
    const block = nextStep.parentElement;
    expect(block?.className).toContain(NEXT_H2_LEAD_BAND);
    expect(block?.className).toContain(NEXT_REASON_LEAD_BAND);
    expect(block?.className).toContain(FIELD_GAP_BAND);
    expect(block?.className).toContain(LABEL_LEAD_BAND);

    const form = screen.getByRole("form", { name: "Book a demo" });
    expect(form.className).toContain(FORM_MT_BAND);
    expect(form.className).toContain(FORM_GAP_BAND);

    // Every lift added for the taller phone carries the 360-640px range so 320px and desktop are untouched.
    for (const cls of [COL_MT_BAND, COL_GAP_BAND, H1_MT_BAND, H1_LEAD_BAND, HERO_P_MT_BAND, HERO_P_LEAD_BAND, NEXT_H2_LEAD_BAND, NEXT_REASON_LEAD_BAND, FIELD_GAP_BAND, LABEL_LEAD_BAND, FORM_MT_BAND, FORM_GAP_BAND]) {
      expect(cls.startsWith(TALL_PHONE)).toBe(true);
    }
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
