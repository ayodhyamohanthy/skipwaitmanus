// @vitest-environment jsdom
// KEYWORD-ask: picking a keyword result has to carry the real opening into the ask.
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SearchJobHit } from "@shared/search";
import { askJobFromSearchHit } from "./askJobSelection";
import { JobList } from "./SearchJobList";

const hit: SearchJobHit = {
  id: 4127,
  companySlug: "wipro",
  companyName: "Wipro",
  title: "Senior Product Designer",
  locations: ["Bengaluru"],
  applyUrl: "https://careers.wipro.com/jobs/4127-senior-product-designer",
  publishedAt: "2026-12-19T09:00:00.000Z",
  level: 5,
  referrerPresence: "present",
};

afterEach(cleanup);

describe("askJobFromSearchHit (KEYWORD-ask)", () => {
  it("carries the catalog job id, title and apply URL a keyword result already holds", () => {
    expect(askJobFromSearchHit(hit)).toEqual({
      id: 4127,
      title: "Senior Product Designer",
      applyUrl: "https://careers.wipro.com/jobs/4127-senior-product-designer",
      locations: ["Bengaluru"],
    });
  });

  it("invents nothing the search hit does not carry", () => {
    const selection = askJobFromSearchHit(hit);
    expect(Object.keys(selection).sort()).toEqual(["applyUrl", "id", "locations", "title"]);
    expect(selection).not.toHaveProperty("companyId");
    expect(selection).not.toHaveProperty("snippet");
    // The search hit carries no catalog level label, so the drawer says "Level not stated" rather than invent one.
    expect(selection).not.toHaveProperty("level");
  });
});

describe("a keyword result's Ask for a referral (KEYWORD-ask)", () => {
  it("hands the row's own job to the page, not just its URL", () => {
    const onOpenJobLink = vi.fn();
    render(<JobList jobs={[hit]} label="Jobs" heading={false} markers={new Map()} onOpenJobLink={onOpenJobLink} />);
    fireEvent.click(screen.getByRole("button", { name: "Ask for a referral for Senior Product Designer at Wipro" }));
    expect(onOpenJobLink).toHaveBeenCalledWith(hit.companySlug, hit.applyUrl, hit);
  });
});
