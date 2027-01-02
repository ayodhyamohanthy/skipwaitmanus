import { describe, expect, it } from "vitest";
import type { BoardIo } from "../discoveredJobBoards";
import { probeBoard } from "../discoveredJobBoards";
import { readCareerBoard, type CareerTarget } from "./careerBoards";
import { fetchJobBoard } from "./greenhouse";
import {
  D524_DISPOSITIONS,
  EXISTING_SUPPORTED_SOURCES,
  dispositionOf,
  isSourceAdmitted,
  refusedCareerHost,
  sourceAdmission,
} from "./sourceAdmission";

/** Records every I/O call so a denial can prove nothing was requested. */
function recordingIo(): { io: BoardIo; calls: string[] } {
  const calls: string[] = [];
  const io: BoardIo = {
    text: async url => { calls.push(url); return { ok: true, text: "", bytes: 0 }; },
    json: async url => { calls.push(url); return { ok: true, payload: {}, bytes: 1 }; },
    leverPace: async () => undefined,
  };
  return { io, calls };
}

describe("D-524 runtime source admission", () => {
  it("admits exactly the providers supported before the review", () => {
    expect([...EXISTING_SUPPORTED_SOURCES]).toEqual([
      "greenhouse", "ashby", "lever", "workable", "personio", "teamtailor", "recruitee", "schema",
    ]);
    for (const provider of EXISTING_SUPPORTED_SOURCES) expect(isSourceAdmitted(provider)).toBe(true);
  });

  it("gives all 17 D-524 groups a scoped NO with its decision and reason", () => {
    expect(D524_DISPOSITIONS).toHaveLength(17);
    for (const item of D524_DISPOSITIONS) {
      expect(item.decision).toBe("D-524");
      expect(item.status).not.toBe("admitted");
      expect(item.reason && item.reason.trim().length).toBeGreaterThan(0);
      expect(isSourceAdmitted(item.id)).toBe(false);
      expect(dispositionOf(item.id)?.id).toBe(item.id);
    }
  });

  it("denies an unknown provider with a stable reason, never by guessing a licence", () => {
    expect(isSourceAdmitted("some_new_ats")).toBe(false);
    expect(sourceAdmission("some_new_ats")).toMatchObject({ admitted: false, status: "unknown" });
    expect(sourceAdmission("icims")).toMatchObject({ admitted: false, status: "permanent_no", decision: "D-524" });
    expect(sourceAdmission("pinpoint")).toMatchObject({ admitted: false, status: "not_cleared", decision: "D-524" });
  });

  it("matches provider keys case-insensitively and trims surrounding space", () => {
    expect(isSourceAdmitted("  Greenhouse ")).toBe(true);
    expect(isSourceAdmitted("  ICIMS ")).toBe(false);
  });

  it("admits JobTech through the D-452 (4) review while USAJOBS, NCS and EURES stay not cleared", () => {
    expect(isSourceAdmitted("jobtech")).toBe(true);
    expect(sourceAdmission("jobtech")).toMatchObject({ admitted: true, status: "admitted", decision: "D-452 (4)" });
    for (const provider of ["usajobs", "ncs", "eures"]) expect(isSourceAdmitted(provider)).toBe(false);
    expect(dispositionOf("public_sector_feeds")).toMatchObject({ status: "not_cleared", decision: "D-524" });
    expect(dispositionOf("public_sector_feeds")?.reason).toMatch(/JobTech.*cleared/i);
    expect(dispositionOf("public_sector_feeds")?.reason).toMatch(/USAJOBS/);
    expect(dispositionOf("public_sector_feeds")?.reason).toMatch(/NCS/);
    expect(dispositionOf("public_sector_feeds")?.reason).toMatch(/EURES/);
  });

  it("records the D-452 (4) review of Breezy and Pinpoint as NOT CLEARED with the terms ground (D-609)", () => {
    expect(dispositionOf("breezy")).toMatchObject({ status: "permanent_no", decision: "D-524" });
    expect(dispositionOf("breezy")?.reason).toMatch(/publicly supported interfaces/i);
    expect(dispositionOf("pinpoint")).toMatchObject({ status: "not_cleared", decision: "D-524" });
    expect(dispositionOf("pinpoint")?.reason).toMatch(/terms/i);
    for (const provider of ["breezy", "pinpoint"] as const) expect(isSourceAdmitted(provider)).toBe(false);
  });
});

describe("deny before any provider I/O (D-524 (3)/(4))", () => {
  it("refuses a career board whose provider is not admitted without reading robots or the feed", async () => {
    const { io, calls } = recordingIo();
    for (const provider of ["icims", "jazzhr", "breezy", "pinpoint", "some_new_ats"] as const) {
      const target = { provider, token: "vendor", boardUrl: "https://vendor.example" } as unknown as CareerTarget;
      expect(await readCareerBoard(io, target)).toEqual({ status: "failed", reason: "source_not_admitted" });
    }
    expect(calls).toEqual([]);
  });

  it("refuses a catalog board whose provider is not admitted before any fetch", async () => {
    const { io, calls } = recordingIo();
    expect(await probeBoard(io, { provider: "icims" as never, token: "vendor" })).toEqual({ status: "failed", reason: "invalid_input" });
    expect(calls).toEqual([]);
    expect(await fetchJobBoard({ provider: "workday", boardToken: "vendor" })).toEqual({ ok: false, reason: "invalid_input" });
  });

  // JOBS-crawl-delay (owner, 2 Jan 2027): the recruitee api host states Disallow: / for every agent; the tenant host the
  // reader actually calls does not. The refusal must catch the first and leave the second alone, and it must deny before
  // any request rather than after a robots read.
  it("refuses the recruitee api host before any I/O and leaves the tenant host it calls unrefused", async () => {
    expect(refusedCareerHost("api.recruitee.com")).toMatchObject({ host: "api.recruitee.com", kind: "terms" });
    expect(refusedCareerHost("API.Recuitee.com.")).toMatchObject({ host: "api.recruitee.com" });
    expect(refusedCareerHost("acme.recruitee.com")).toBeNull();
    expect(refusedCareerHost("recruitee.com")).toBeNull();
    const { io, calls } = recordingIo();
    const target = { provider: "recruitee", token: "acme", boardUrl: "https://api.recruitee.com" } as unknown as CareerTarget;
    expect(await readCareerBoard(io, target)).toEqual({ status: "failed", reason: "refused_host" });
    expect(calls).toEqual([]);
  });

  it("still reads an admitted provider through the existing path", async () => {
    const calls: string[] = [];
    const io: BoardIo = {
      text: async url => { calls.push(url); return url.endsWith("/robots.txt") ? { ok: true, text: "User-agent: *\nAllow: /", bytes: 25 } : { ok: true, text: "<h1></h1>", bytes: 9 }; },
      json: async url => { calls.push(url); return url.endsWith("/robots.txt") ? { ok: true, payload: {}, bytes: 1 } : { ok: true, payload: { name: "Vendor", jobs: [{ shortcode: "one", title: "Engineer", url: "https://vendor.example/one" }] }, bytes: 1 }; },
      leverPace: async () => undefined,
    };
    const result = await readCareerBoard(io, { provider: "workable", token: "vendor", boardUrl: "https://apply.workable.com/vendor/" });
    expect(result.status).toBe("found");
    expect(calls.some(url => url.includes("robots.txt"))).toBe(true);
  });
});

// D-1033 (owner, 21 Dec 2026): successfactors stays permanent_no as a provider, and a tenant is admitted on its own
// evidence. No tenant inherits another's clearance.
describe("successfactors is admitted per tenant, never as a provider", () => {
  it("denies the provider without a tenant host", () => {
    expect(isSourceAdmitted("successfactors")).toBe(false);
    expect(sourceAdmission("successfactors").admitted).toBe(false);
  });

  it("admits only the tenant on the list", () => {
    expect(isSourceAdmitted("successfactors", "southasiacareers.deloitte.com")).toBe(true);
    expect(isSourceAdmitted("successfactors", "careers.example.com")).toBe(false);
    expect(isSourceAdmitted("successfactors", "southasiacareers.deloitte.com.evil.test")).toBe(false);
  });
});
