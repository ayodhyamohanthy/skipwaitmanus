// JOBS-embedded-record (owner, 29 Dec 2026): Snap's posting pages state their place only in the record they serialize.
// Measured 29 Dec 2026 on careers.snap.com/job?id=R0047877: itemprop 0, streetAddress 0, addressLocality 0,
// application/ld+json 0, datePosted 0 - and "offices":[{"location":"Los Angeles, California","name":"Los Angeles"}],
// "primary_location":"Los Angeles" in the page's own state. 42 Snap rows are live with no location, which is worse than
// not publishing them: a role nobody can filter by city mostly does not get seen.
import { beforeEach, describe, expect, it } from "vitest";
import { embeddedPlaceOf, parseSitemapJobPage, resetSitemapCachesForTests, SNAP_CAREER_HOST } from "./sitemapJobs";

// Trimmed from careers.snap.com/job?id=R0047877, measured 29 Dec 2026.
const SNAP_PAGE = `<!doctype html><html><head><title>Manager, Regional Security Operations</title></head><body>
<script type="application/json">{"job":{"title":"Manager, Regional Security Operations","id":"R0047877","offices":[{"location":"Los Angeles, California","name":"Los Angeles"}],"primary_location":"Los Angeles","timeType":"Full time","startDate":"2026-12-28"}}</script>
</body></html>`;

// The second shape the shared reader supports, from careers.walmart.com/us/en/jobs/R-1075582. No host branch is added for
// it - that board is parked on a geographic-priority decision - but the shape stays supported and covered here.
const WALMART_SHAPED_PAGE = `<!doctype html><html><head><title>Power Equipment Operator - Walmart Careers</title></head><body>
<script type="application/json">{"job":{"primaryLocation":{"city":"DAYTON","stateCode":"TX","country":"United States"}}}</script>
</body></html>`;

const NO_RECORD_PAGE = `<!doctype html><html><head><title>Some Role</title></head><body><p>Nothing structured here.</p></body></html>`;

beforeEach(() => resetSitemapCachesForTests());

describe("the embedded record reader", () => {
  it("reads the place from an offices entry", () => {
    expect(embeddedPlaceOf(SNAP_PAGE).location).toBe("Los Angeles, California");
  });

  it("falls back to primary_location when there is no offices entry", () => {
    const page = SNAP_PAGE.replace(/"offices":\[\{[^\]]*\}\]/, '"offices":[]');
    expect(embeddedPlaceOf(page).location).toBe("Los Angeles");
  });

  it("reads the city and state code shape, title-cased", () => {
    expect(embeddedPlaceOf(WALMART_SHAPED_PAGE)).toMatchObject({ location: "Dayton, TX", country: "United States" });
  });

  it("returns no place rather than guessing when the record states none", () => {
    // The rule: no inference from the apply URL. A row publishes without a location, not with a plausible one.
    expect(embeddedPlaceOf(NO_RECORD_PAGE)).toEqual({ location: null, country: null });
  });
});

describe("Snap is read by its host's extractor", () => {
  it("takes the title and the place, and carries no posted date rather than inventing one", () => {
    const facts = parseSitemapJobPage(SNAP_PAGE, SNAP_CAREER_HOST);
    expect(facts).toMatchObject({ title: "Manager, Regional Security Operations", location: "Los Angeles, California", postedAt: null });
  });

  it("publishes the row with no place when the page states none", () => {
    const facts = parseSitemapJobPage(NO_RECORD_PAGE, SNAP_CAREER_HOST);
    expect(facts?.title).toBe("Some Role");
    expect(facts?.location).toBeNull();
  });

  it("leaves the generic parser alone for a host outside the class", () => {
    // The same Snap page read as another host does not take the Snap branch: this is a host rule, not a shape guess.
    expect(parseSitemapJobPage(SNAP_PAGE, "careers.capgemini.com")?.location).toBeNull();
  });

  it("keeps the SuccessFactors parse exactly as it was", () => {
    const sf = `<html><head><title>Consultant Job Details | Capgemini</title></head><body>
<span xml:lang="en-US" lang="en-US" class="rtltextaligneligible">India</span>
<span xml:lang="en-US" lang="en-US" class="rtltextaligneligible">| Navi Mumbai, Maharashtra</span>
</body></html>`;
    expect(parseSitemapJobPage(sf, "careers.capgemini.com")).toMatchObject({ title: "Consultant", country: "India", location: "Navi Mumbai, Maharashtra" });
  });
});
