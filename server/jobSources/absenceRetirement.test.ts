import { describe, expect, it } from "vitest";
import { ABSENCE_RETIRE_AFTER_MS, LONGEST_PASS_SWEEPS, SWEEP_WINDOW_POSTINGS, shouldRetireUnseen } from "./absenceRetirement";
import { NO_PASS, planCatalogPublication, type StoredCatalogJob } from "./sync";
import { publicationReadWhole } from "./boardCursor";

// JOBS-accumulate (owner, 23 Dec 2026, corrected 24 Dec 2026): a posting is retired on repeated evidence, never
// because one sweep did not read it. The window must outlast a full pass over the board, because on an accumulating
// board a row is not re-read until the walk comes back round to it. Measured on Genpact at 22:00Z on 23 Dec: a
// nine-hour window retired 102 postings that were still on the board.
describe("a posting retires only after going unseen for longer than a full pass", () => {
  const now = new Date("2026-12-23T08:00:00Z");
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 60 * 60_000);

  it("is two full passes over the longest board, not an arbitrary number", () => {
    expect(SWEEP_WINDOW_POSTINGS).toBe(120);
    // Workday's own cap over one sweep's window: seventeen hours for a board at the cap.
    expect(LONGEST_PASS_SWEEPS).toBe(17);
    expect(ABSENCE_RETIRE_AFTER_MS).toBe(36 * 60 * 60_000);
    expect(ABSENCE_RETIRE_AFTER_MS).toBeGreaterThan(LONGEST_PASS_SWEEPS * 60 * 60_000);
  });

  it("keeps a posting the walk has not come back round to yet", () => {
    expect(shouldRetireUnseen(hoursAgo(2), now)).toBe(false);
    expect(shouldRetireUnseen(hoursAgo(10), now)).toBe(false);
    expect(shouldRetireUnseen(hoursAgo(17), now)).toBe(false);
  });

  it("retires a posting once it has gone unseen past two passes", () => {
    expect(shouldRetireUnseen(hoursAgo(36), now)).toBe(true);
    expect(shouldRetireUnseen(hoursAgo(60), now)).toBe(true);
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
    expect(planCatalogPublication([row(new Date(now.getTime() - 2 * 60 * 60_000))], [], now, true, NO_PASS).closeIds).toEqual([1]);
  });

  it("closes nothing a part-read slice did not return", () => {
    expect(planCatalogPublication([row(new Date(now.getTime() - 2 * 60 * 60_000))], [], now, false, NO_PASS).closeIds).toEqual([]);
  });

  // JOBS-absence-by-pass (owner, 24 Dec 2026): the clock is no longer the rule. A part-read board retires a posting
  // only on the read that completes a pass begun after the posting was last seen, because a window would have to be
  // longer than a pass whose length is not known until it ends.
  it("retires nothing on a part-read board, however long the posting has been unseen", () => {
    expect(planCatalogPublication([row(new Date(now.getTime() - 40 * 60 * 60_000))], [], now, false, NO_PASS).closeIds).toEqual([]);
  });

  it("retires a posting last seen before the pass this read completed began", () => {
    const pass = { startedAt: new Date(now.getTime() - 30 * 60 * 60_000), completed: true };
    expect(planCatalogPublication([row(new Date(now.getTime() - 40 * 60 * 60_000))], [], now, false, pass).closeIds).toEqual([1]);
  });

  it("keeps a posting seen during the pass this read completed", () => {
    const pass = { startedAt: new Date(now.getTime() - 30 * 60 * 60_000), completed: true };
    expect(planCatalogPublication([row(new Date(now.getTime() - 60 * 60_000))], [], now, false, pass).closeIds).toEqual([]);
  });

  // A pass that ended at a provider cap completes nothing: a board of exactly the cap cannot be told from a truncated
  // one, so the close filter is handed completed: false and closes nothing.
  it("retires nothing for a pass that ended at the board's cap", () => {
    const capPass = { startedAt: new Date(now.getTime() - 30 * 60 * 60_000), completed: false };
    expect(planCatalogPublication([row(new Date(now.getTime() - 40 * 60 * 60_000))], [], now, false, capPass).closeIds).toEqual([]);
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
    expect(planCatalogPublication([stored], publication.jobs, now, publicationReadWhole(publication), NO_PASS).closeIds).toEqual([]);
  });

  it("still closes what a whole read did not return", () => {
    const publication = { notModified: false, etag: null, jobs: [] };
    expect(publicationReadWhole(publication)).toBe(true);
    expect(planCatalogPublication([stored], publication.jobs, now, publicationReadWhole(publication), NO_PASS).closeIds).toEqual([1]);
  });
});
