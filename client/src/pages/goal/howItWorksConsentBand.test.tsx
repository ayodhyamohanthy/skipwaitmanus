// @vitest-environment jsdom
// CONSENT-320-ask-how: on a first-visit 320x568 phone the pinned cookie consent card covers the
// "Find your company" commit on /how-it-works (65%). The first section's phone top spacing and the
// GoalNextStep block collapse by the published band (--sw-consent-height), the block pays the band
// as its bottom padding and scroll margin, and the commit carries the band scroll margin, as
// START-consent-band and /explore pin theirs. With no card (0px band) the layout is today's.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import GoalHowItWorks from "./how-it-works/GoalHowItWorks";

const SCROLL_MB = "max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";
const PB_BAND = "max-gdesk:pb-[var(--sw-consent-height,0px)]";
const PT_BAND = "max-gdesk:pt-[max(0px,calc(2.5rem-var(--sw-consent-height,0px)))]";
const MT_BAND = "max-gdesk:mt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("/how-it-works first step clears the consent band on phones", () => {
  it("pays the published band in the hero top spacing, the next-step block and the commit", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    render(<GoalHowItWorks />);
    const commit = await screen.findByRole("link", { name: "Find your company" });
    expect(commit.getAttribute("data-g-primary")).toBe("true");
    expect(commit.className).toContain(SCROLL_MB);

    const step = commit.closest("section");
    expect(step).toBeTruthy();
    const block = step?.parentElement;
    expect(block?.className).toContain(MT_BAND);
    expect(block?.className).toContain(SCROLL_MB);
    expect(block?.className).toContain(PB_BAND);

    const heroInner = block?.parentElement;
    expect(heroInner?.className).toContain(PT_BAND);
  });

  it("keeps the desktop and zero-band layout classes unchanged", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    render(<GoalHowItWorks />);
    const commit = await screen.findByRole("link", { name: "Find your company" });
    expect(commit.className).toContain("mt-3 w-full");
    expect(commit.className).toContain("gdesk:w-auto");
    const block = commit.closest("section")?.parentElement;
    expect(block?.className).toContain("mt-6 max-w-[560px]");
    const heroInner = block?.parentElement;
    expect(heroInner?.className).toContain("pt-10");
    expect(heroInner?.className).toContain("gdesk:pb-16 gdesk:pt-16");
  });
});
