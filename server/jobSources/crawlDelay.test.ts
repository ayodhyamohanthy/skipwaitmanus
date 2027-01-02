// JOBS-crawl-delay (owner, 2 Jan 2027): a host that states a crawl-delay is asked at that pace, not at our own floor.
// api.lever.co states Crawl-delay: 1 and the catalog sync was sending it four requests a second; the sync reads the
// lane host's robots once per run and paces the lane at the slower of the two numbers.
import { describe, expect, it } from "vitest";
import { robotsAllows, robotsCrawlDelayMs } from "./careerRobots";
import { CATALOG_LANE_ROBOTS_HOST, catalogLaneGapMs, JOB_CATALOG_HOST_GAP_MS } from "./sync";

// The exact body api.lever.co answered on 2 Jan 2027, 200, 38 bytes.
const LEVER = "User-agent: *\nAllow: /\nCrawl-delay: 1\n";

describe("robotsCrawlDelayMs", () => {
  it("reads the delay a host states, in milliseconds", () => {
    expect(robotsCrawlDelayMs(LEVER)).toBe(1_000);
    expect(robotsCrawlDelayMs("User-agent: *\nCrawl-delay: 10\n")).toBe(10_000);
    expect(robotsCrawlDelayMs("user-agent: *\r\nCRAWL-DELAY: 2\r\n")).toBe(2_000);
  });

  it("answers null when the host states no delay, or nothing readable at all", () => {
    expect(robotsCrawlDelayMs("User-agent: *\nAllow: /\n")).toBeNull();
    expect(robotsCrawlDelayMs("User-agent: *\nDisallow: /embed/\n")).toBeNull();
    // api.ashbyhq.com answers 401 Unauthorized to /robots.txt; a body that is not a robots file states nothing.
    expect(robotsCrawlDelayMs("Unauthorized")).toBeNull();
    expect(robotsCrawlDelayMs("")).toBeNull();
    expect(robotsCrawlDelayMs("User-agent: *\nCrawl-delay: soon\n")).toBeNull();
  });

  it("takes the group that names us over the wildcard, and the largest delay in it", () => {
    const text = "User-agent: *\nCrawl-delay: 5\n\nUser-agent: skipwait\nCrawl-delay: 1\n";
    expect(robotsCrawlDelayMs(text)).toBe(1_000);
    expect(robotsCrawlDelayMs("User-agent: skipwait\nCrawl-delay: 1\nCrawl-delay: 3\n")).toBe(3_000);
    // and the delay a group states does not change what robotsAllows answers for a path it allows
    expect(robotsAllows(LEVER, "/v0/postings/acme")).toBe(true);
  });
});

describe("catalogLaneGapMs", () => {
  it("never paces a lane faster than our floor, and never faster than the host asked", () => {
    expect(catalogLaneGapMs(JOB_CATALOG_HOST_GAP_MS, null)).toBe(JOB_CATALOG_HOST_GAP_MS);
    expect(catalogLaneGapMs(JOB_CATALOG_HOST_GAP_MS, 1_000)).toBe(1_000);
    expect(catalogLaneGapMs(JOB_CATALOG_HOST_GAP_MS, 100)).toBe(JOB_CATALOG_HOST_GAP_MS);
    expect(catalogLaneGapMs(0, null)).toBe(0);
  });

  it("names the host each API lane actually calls, and leaves per-org lanes without one", () => {
    expect(CATALOG_LANE_ROBOTS_HOST.lever).toBe("api.lever.co");
    expect(CATALOG_LANE_ROBOTS_HOST.ashby).toBe("api.ashbyhq.com");
    expect(CATALOG_LANE_ROBOTS_HOST.careers_page).toBeUndefined();
  });
});
