import { describe, expect, it } from "vitest";
import { ABSENCE_RETIRE_AFTER_MS, QUIET_SWEEP_MS, shouldRetireUnseen } from "./absenceRetirement";
import { planCatalogPublication, type StoredCatalogJob } from "./sync";
import { publicationReadWhole } from "./boardCursor";

// JOBS-accumulate (owner, 23 Dec 2026): a posting is retired on repeated evidence, never because one sweep did not
// read it. The window is three quiet sweeps at the D-614 three-hour cadence.
describe("a posting retires only after going unseen for three quiet sweeps", () => {
  const now = new Date("2026-12-23T08:00:00Z");
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 60 * 60_000);

  it("uses three three-hour sweeps, not an arbitrary number", () => {
    expect(QUIET_SWEEP_MS).toBe(3 * 60 * 60_000);
    expect(ABSENCE_RETIRE_AFTER_MS).toBe(9 * 60 * 60_000);
  });

  it("keeps a posting that a previous sweep read and this one did not", () => {
    expect(shouldRetireUnseen(hoursAgo(2), now)).toBe(false);
    expect(shouldRetireUnseen(hoursAgo(8), now)).toBe(false);
  });

  it("retires a posting once it has gone unseen past the window", () => {
    expect(shouldRetireUnseen(hoursAgo(9), now)).toBe(true);
    expect(shouldRetireUnseen(hoursAgo(30), now)).toBe(true);
  });

  it("never retires a row with no last-seen value rather than guessing", () => {
    expect(shouldRetireUnseen(null, now)).toBe(false);
    expect(shouldRetireUnseen(undefined, now)).toBe(false);
  });
});

// The rule reaches the publication plan as one branch: a board read to its end closes what it did not return, because
// a stored posting the whole board omits is genuinely gone; a board read in slices closes nothing it did not read.
describe("a publication plan closes only what the read could have seen", () => {
  const now = new Date("2026-12-23T08:00:00Z");
  const row = (lastSeenAt: Date) => ({
    id: 1, companyId: 3, sourceId: 7, externalId: "a", title: "Engineer", rawLocation: "Bengaluru",
    locations: ["Bengaluru"], workMode: "onsite", department: null, jobFunction: null, level: 2,
    applyUrl: "https://acme.example/jobs/1", snippet: "", publishedAt: null, closedAt: null, lastSeenAt,
  }) as unknown as StoredCatalogJob;

  it("closes a posting a whole read did not return", () => {
    expect(planCatalogPublication([row(new Date(now.getTime() - 2 * 60 * 60_000))], [], now, true).closeIds).toEqual([1]);
  });

  it("closes nothing a part-read slice did not return", () => {
    expect(planCatalogPublication([row(new Date(now.getTime() - 2 * 60 * 60_000))], [], now, false).closeIds).toEqual([]);
  });

  it("retires a posting a part-read board has not shown for the whole window", () => {
    expect(planCatalogPublication([row(new Date(now.getTime() - 10 * 60 * 60_000))], [], now, false).closeIds).toEqual([1]);
  });
});

// The Workday early stop reads page one and stops because it already holds every id on it. Its etag is cleared so the
// next sweep starts at the top, which on its own would look like a whole read - and a whole read closes what it did not
// return. `whole: false` is what keeps that stop from unpublishing postings it never read.
describe("an early stop closes nothing", () => {
  const now = new Date("2026-12-23T08:00:00Z");
  const stored = {
    id: 1, companyId: 3, sourceId: 7, externalId: "R001", title: "Engineer", rawLocation: "Bengaluru",
    locations: ["Bengaluru"], workMode: "onsite", department: null, jobFunction: null, level: 2,
    applyUrl: "https://acme.example/jobs/1", snippet: "", publishedAt: null, closedAt: null,
    lastSeenAt: new Date(now.getTime() - 60 * 60_000),
  } as unknown as StoredCatalogJob;

  it("closes nothing when the reader stopped on known ids, even with a cleared etag", () => {
    const publication = { notModified: false, whole: false, etag: null, jobs: [] };
    expect(publicationReadWhole(publication)).toBe(false);
    expect(planCatalogPublication([stored], publication.jobs, now, publicationReadWhole(publication)).closeIds).toEqual([]);
  });

  it("still closes what a whole read did not return", () => {
    const publication = { notModified: false, etag: null, jobs: [] };
    expect(publicationReadWhole(publication)).toBe(true);
    expect(planCatalogPublication([stored], publication.jobs, now, publicationReadWhole(publication)).closeIds).toEqual([1]);
  });
});
