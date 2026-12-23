import { describe, expect, it } from "vitest";
import {
  canonicalApplyHostPath, computeJobDedupeKey, isOwnBoardEvidence, jobDedupeMaterial,
  normalizedDedupeLocation, normalizedDedupeTitle, preferredDuplicateSource,
} from "./jobDedupe";

const base = {
  companyId: 42,
  title: "Senior Frontend Developer",
  locations: ["Bengaluru, Karnataka, India", "Remote"],
  rawLocation: "Bengaluru",
  applyUrl: "https://www.Acme.com/jobs/123/?utm_source=x#apply",
};

describe("job dedupe key (JOBS-search-scale, D-501 section 4.4)", () => {
  it("hashes company id, normalized title, normalized first location and canonical apply URL host/path", () => {
    const key = computeJobDedupeKey(base);
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(jobDedupeMaterial(base)).toBe("42\nsenior frontend developer\nbengaluru karnataka india\nacme.com/jobs/123");
    // SHA-256 of the exact four-line material (fixed vector).
    expect(key).toBe("ce5acaa11442b9f4421811781f755c54f4f3677802d7f52c29a0b9d566e4c28d");
    expect(key).toBe(computeJobDedupeKey({ ...base, locations: ["Bengaluru, Karnataka, India"] }));
  });

  it("changes when company, title, first location or apply host/path changes", () => {
    const key = computeJobDedupeKey(base);
    expect(computeJobDedupeKey({ ...base, companyId: 43 })).not.toBe(key);
    expect(computeJobDedupeKey({ ...base, title: "Senior Backend Developer" })).not.toBe(key);
    expect(computeJobDedupeKey({ ...base, locations: ["London"] })).not.toBe(key);
    expect(computeJobDedupeKey({ ...base, applyUrl: "https://acme.com/jobs/124" })).not.toBe(key);
    expect(computeJobDedupeKey({ ...base, applyUrl: "https://jobs.acme.com/jobs/123" })).not.toBe(key);
  });

  it("ignores case, accents, punctuation, query strings, fragments, www and trailing slashes", () => {
    expect(normalizedDedupeTitle("  Développeur·se  Front-End ")).toBe("developpeur se front end");
    expect(normalizedDedupeLocation([], "  Bengaluru,  India ")).toBe("bengaluru india");
    expect(canonicalApplyHostPath("https://WWW.Acme.com/jobs/123/?utm_source=x#apply")).toBe("acme.com/jobs/123");
    expect(canonicalApplyHostPath("http://acme.com/")).toBe("acme.com");
    const key = computeJobDedupeKey(base);
    expect(computeJobDedupeKey({ ...base, title: "  SENIOR frontend developer ", applyUrl: "https://acme.com/jobs/123?src=other" })).toBe(key);
  });

  it("is deterministic and fits the stored ascii CHAR(64) column", () => {
    expect(computeJobDedupeKey(base)).toBe(computeJobDedupeKey({ ...base }));
    expect(computeJobDedupeKey(base)).toHaveLength(64);
    expect(computeJobDedupeKey({ ...base, applyUrl: "not a url" })).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("company's own board wins a duplicate", () => {
  it("recognises evidence on the company's own domain or a subdomain", () => {
    expect(isOwnBoardEvidence("https://acme.com/careers", ["acme.com"])).toBe(true);
    expect(isOwnBoardEvidence("https://www.acme.com/careers", ["www.acme.com"])).toBe(true);
    expect(isOwnBoardEvidence("https://jobs.acme.com/board", ["acme.com, other.com"])).toBe(false);
    expect(isOwnBoardEvidence("https://jobs.acme.com/board", ["acme.com"])).toBe(true);
    expect(isOwnBoardEvidence("https://notacme.com/board", ["acme.com"])).toBe(false);
    expect(isOwnBoardEvidence("https://acme.com.evil.test/board", ["acme.com"])).toBe(false);
    expect(isOwnBoardEvidence(null, ["acme.com"])).toBe(false);
    expect(isOwnBoardEvidence("not a url", ["acme.com"])).toBe(false);
  });

  it("prefers the own board over another source, then the lower source id, then the lower row id", () => {
    expect(preferredDuplicateSource({ ownBoard: true, sourceId: 9 }, { ownBoard: false, sourceId: 1 })).toBe(true);
    expect(preferredDuplicateSource({ ownBoard: false, sourceId: 1 }, { ownBoard: true, sourceId: 9 })).toBe(false);
    expect(preferredDuplicateSource({ ownBoard: true, sourceId: 2 }, { ownBoard: true, sourceId: 3 })).toBe(true);
    expect(preferredDuplicateSource({ ownBoard: false, sourceId: 3 }, { ownBoard: false, sourceId: 2 })).toBe(false);
    expect(preferredDuplicateSource({ ownBoard: true, sourceId: 1, rowId: 10 }, { ownBoard: true, sourceId: 1, rowId: 9 })).toBe(false);
  });
});
