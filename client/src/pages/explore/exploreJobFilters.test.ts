// EXPLORE-filters: the row's contract, tested without a DOM because the part that can be wrong is
// the URL it builds and the value it refuses, not the markup.
import { describe, expect, it } from "vitest";
import {
  EMPTY_EXPLORE_JOB_FILTERS, activeExploreFilterCount, exploreJobsHref, setExploreJobFilter,
} from "./exploreJobFilters";

describe("setExploreJobFilter", () => {
  it("keeps a valid seniority, date window, work mode and employment type", () => {
    let filters = EMPTY_EXPLORE_JOB_FILTERS;
    filters = setExploreJobFilter(filters, "level", "5");
    filters = setExploreJobFilter(filters, "posted", "week");
    filters = setExploreJobFilter(filters, "workMode", "remote");
    filters = setExploreJobFilter(filters, "employmentType", "full_time");
    expect(filters.level).toBe(5);
    expect(filters.posted).toBe("week");
    expect(filters.workMode).toBe("remote");
    expect(filters.employmentType).toBe("full_time");
    expect(activeExploreFilterCount(filters)).toBe(4);
  });

  it("drops a value the shared boundary rejects, and leaves the rest untouched", () => {
    const filters = setExploreJobFilter(EMPTY_EXPLORE_JOB_FILTERS, "workMode", "remote");
    expect(setExploreJobFilter(filters, "level", "99")).toEqual(filters);
    expect(setExploreJobFilter(filters, "workMode", "carrier_pigeon")).toEqual(filters);
    expect(setExploreJobFilter(filters, "posted", "decade")).toEqual(filters);
  });

  it("carries the fourth work mode the /jobs panel offers, so a URL value is always displayable", () => {
    // The row once offered only Remote, Hybrid and On-site while the panel also offers "Work mode not
    // specified" (unknown): a URL carrying workMode=unknown reached a control that could not show it.
    const filters = setExploreJobFilter(EMPTY_EXPLORE_JOB_FILTERS, "workMode", "unknown");
    expect(filters.workMode).toBe("unknown");
    expect(exploreJobsHref("designer", "", filters)).toContain("workMode=unknown");
  });

  it("clears one filter when its control goes back to Any", () => {
    const filters = setExploreJobFilter(setExploreJobFilter(EMPTY_EXPLORE_JOB_FILTERS, "workMode", "hybrid"), "posted", "day");
    expect(setExploreJobFilter(filters, "workMode", "")).toEqual({ posted: "day" });
  });

  it("carries stated-salary as a yes/no and never invents a band", () => {
    const on = setExploreJobFilter(EMPTY_EXPLORE_JOB_FILTERS, "postedSalary", true);
    expect(on.postedSalary).toBe("posted");
    expect(exploreJobsHref("designer", "", on)).toContain("postedSalary=posted");
    // Nothing in the URL can name a range: the filter only says the posting states one.
    const href = exploreJobsHref("designer", "", on);
    expect(href).not.toMatch(/salary(Min|Max)=/);
    expect(setExploreJobFilter(on, "postedSalary", false)).toEqual({});
  });
});

describe("exploreJobsHref", () => {
  it("builds the /jobs URL the rest of the app already parses, with the words and the place", () => {
    const href = exploreJobsHref("product designer", "Bengaluru", EMPTY_EXPLORE_JOB_FILTERS);
    expect(href.startsWith("/jobs?")).toBe(true);
    expect(href).toContain("q=product+designer");
    expect(href).toContain("loc=Bengaluru");
  });

  it("keeps every filter on the same URL, so one navigation carries all of them", () => {
    let filters = EMPTY_EXPLORE_JOB_FILTERS;
    filters = setExploreJobFilter(filters, "level", "6");
    filters = setExploreJobFilter(filters, "posted", "month");
    filters = setExploreJobFilter(filters, "workMode", "remote");
    const href = exploreJobsHref("designer", "", filters);
    expect(href).toContain("level=6");
    expect(href).toContain("posted=month");
    expect(href).toContain("workMode=remote");
  });

  it("carries no place when none was typed, rather than an empty one", () => {
    expect(exploreJobsHref("designer", "", EMPTY_EXPLORE_JOB_FILTERS)).not.toContain("loc=");
  });
});
