import { describe, expect, it } from "vitest";
import { SOURCE_UNREAD_STALE_MS, sourceReadState, sourceUnreadForMs } from "./sourceReadState";

const now = new Date("2026-12-31T05:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const HOUR = 60 * 60_000;

describe("the state a page serves for a source row (JOBS-unread-state)", () => {
  it("reads verified while a successful read is inside the clock", () => {
    expect(sourceReadState({ status: "verified", lastFetchedAt: ago(HOUR) }, now)).toBe("verified");
  });

  it("reads verified exactly at the clock, so the boundary lies in neither direction", () => {
    expect(sourceReadState({ status: "verified", lastFetchedAt: ago(SOURCE_UNREAD_STALE_MS) }, now)).toBe("verified");
  });

  it("reads stale one minute past the clock", () => {
    expect(sourceReadState({ status: "verified", lastFetchedAt: ago(SOURCE_UNREAD_STALE_MS + 60_000) }, now)).toBe("stale");
  });

  it("reads stale for the row that started this: verified, no postings, last good read 26 hours ago", () => {
    expect(sourceReadState({ status: "verified", lastFetchedAt: ago(26 * HOUR) }, now)).toBe("stale");
  });

  it("keeps a never-fetched verified row verified, because the create proof read the board and did not stamp it", () => {
    expect(sourceReadState({ status: "verified", lastFetchedAt: null }, now)).toBe("verified");
  });

  it("passes every other stored status through untouched, however old the read is", () => {
    for (const status of ["unverified", "failing", "dead"] as const) {
      expect(sourceReadState({ status, lastFetchedAt: ago(30 * 24 * HOUR) }, now)).toBe(status);
    }
  });

  it("measures the gap since the last good read, and reports none when there is none", () => {
    expect(sourceUnreadForMs({ lastFetchedAt: ago(90 * 60_000) }, now)).toBe(90 * 60_000);
    expect(sourceUnreadForMs({ lastFetchedAt: null }, now)).toBeNull();
  });
});
