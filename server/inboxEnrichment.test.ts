import { describe, expect, it } from "vitest";
import { enrichInboxRow, latestPassTimes } from "./inboxEnrichment";

const note = "I led the redesign of checkout at my last company and shipped it to 2 million users, cutting drop-off by 18%. I have worked closely with research and engineering for six years and would love to bring that to this team at your company in the product design role.";
describe("inbox enrichment", () => {
  it("rates a complete ask strong and exposes only safe fields", () => {
    const row = enrichInboxRow({ title: " Product Designer ", pitch: note, targetRoleUrl: "https://careers.example.com/1", attachmentCount: 1 });
    expect(row).toMatchObject({ jobTitle: "Product Designer", officialLinkIncluded: true, fitNoteIncluded: true, resumeAttached: true, askStrength: "strong" });
    expect(Object.keys(row).sort()).toEqual(["askStrength", "fitNoteIncluded", "jobTitle", "officialLinkIncluded", "resumeAttached"]);
  });
  it("rates a bare ask basic and tolerates nulls", () => {
    expect(enrichInboxRow({ title: null, pitch: null, targetRoleUrl: null, attachmentCount: null })).toMatchObject({ jobTitle: null, askStrength: "basic", resumeAttached: false });
  });
});

describe("latestPassTimes", () => {
  it("keeps only the newest anonymous pass time per request", () => {
    const first = new Date("2026-12-17T10:00:00.000Z");
    const later = new Date("2026-12-17T11:00:00.000Z");
    const times = latestPassTimes([
      { referralRequestId: 7, createdAt: first },
      { referralRequestId: 7, createdAt: later },
      { referralRequestId: 8, createdAt: "2026-12-17T09:00:00.000Z" },
    ]);
    expect(times.get(7)?.toISOString()).toBe(later.toISOString());
    expect(times.get(8)?.toISOString()).toBe("2026-12-17T09:00:00.000Z");
  });

  it("skips unreadable times and returns no entry for a request with no pass", () => {
    const times = latestPassTimes([{ referralRequestId: 7, createdAt: "not a date" }]);
    expect(times.get(7)).toBeUndefined();
    expect(times.get(9)).toBeUndefined();
  });
});
