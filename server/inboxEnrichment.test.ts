import { describe, expect, it } from "vitest";
import { enrichInboxRow, latestPassTimes, profileJobFunctions } from "./inboxEnrichment";

const note = "I led the redesign of checkout at my last company and shipped it to 2 million users, cutting drop-off by 18%. I have worked closely with research and engineering for six years and would love to bring that to this team at your company in the product design role.";
const complete = { title: " Product Designer ", pitch: note, targetRoleUrl: "https://careers.example.com/1", attachmentCount: 1 };
describe("inbox enrichment", () => {
  it("reports a complete ask by its four checks and exposes only safe fields", () => {
    const row = enrichInboxRow(complete);
    expect(row).toMatchObject({ jobTitle: "Product Designer", officialLinkIncluded: true, fitNoteIncluded: true, resumeAttached: true, askStrength: "strong", differentField: false });
    expect(Object.keys(row).sort()).toEqual(["askStrength", "differentField", "fitNoteIncluded", "jobTitle", "officialLinkIncluded", "resumeAttached"]);
  });
  it("flags a different field: a backend profile on a sales ask", () => {
    const row = enrichInboxRow({ ...complete, title: "Account Executive", requestJobFunction: "Sales", seekerProfile: { currentTitle: "Backend Engineer" } });
    expect(row.differentField).toBe(true);
  });
  it("does not flag when the request and profile share a field", () => {
    const row = enrichInboxRow({ ...complete, requestJobFunction: "Engineering", seekerProfile: { currentTitle: "Backend Engineer" } });
    expect(row.differentField).toBe(false);
  });
  it("does not flag when the request or profile function is unknown or Other", () => {
    expect(enrichInboxRow({ ...complete, requestJobFunction: "Sales", seekerProfile: null }).differentField).toBe(false);
    expect(enrichInboxRow({ ...complete, requestJobFunction: null, seekerProfile: { currentTitle: "Backend Engineer" } }).differentField).toBe(false);
    expect(enrichInboxRow({ ...complete, requestJobFunction: "Other", seekerProfile: { currentTitle: "Backend Engineer" } }).differentField).toBe(false);
    expect(enrichInboxRow({ ...complete, requestJobFunction: "Sales", seekerProfile: { headline: "  ", openTo: "[]" } }).differentField).toBe(false);
  });
  it("reads the profile function deterministically from currentTitle, headline and openTo roles", () => {
    expect(profileJobFunctions({ currentTitle: "Backend Developer", headline: "Sales Lead" })).toEqual(["Engineering"]);
    expect(profileJobFunctions({ headline: "Product Designer" })).toEqual(["Design"]);
    expect(profileJobFunctions({ openTo: '["Software Engineer","Product Designer"]' })).toEqual(["Engineering", "Design"]);
    expect(profileJobFunctions({ openTo: ["Sales"] })).toEqual(["Sales"]);
    expect(profileJobFunctions({ openTo: "not json" })).toEqual([]);
    expect(profileJobFunctions(null)).toEqual([]);
  });
  it("flags when none of the profile's known fields match the ask", () => {
    const row = enrichInboxRow({ ...complete, requestJobFunction: "Sales", seekerProfile: { openTo: '["Software Engineer","Product Designer"]' } });
    expect(row.differentField).toBe(true);
  });
  it("keeps the bare ask basic and tolerates nulls", () => {
    expect(enrichInboxRow({ title: null, pitch: null, targetRoleUrl: null, attachmentCount: null })).toMatchObject({ jobTitle: null, askStrength: "basic", resumeAttached: false, differentField: false });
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
