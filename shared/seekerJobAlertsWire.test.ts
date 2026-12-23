import { describe, expect, it } from "vitest";
import {
  SEEKER_JOB_ALERTS_PATH, savedJobAlertDeleteResponseSchema, savedJobAlertListResponseSchema,
  savedJobAlertPauseInputSchema, savedJobAlertResponseSchema, savedJobSearchKey,
} from "./seekerJobAlerts";

const alert = {
  id: 7, query: "Backend Engineer", location: "Bengaluru", workMode: "hybrid", companySlug: null,
  paused: false, lastMatchedJobId: 0, lastSentAt: null, createdAt: "2026-12-05T00:00:00.000Z",
};

// ALERTS-ui pins the CRUD envelope ALERTS-backend serves (packet "Contract integration notes").
describe("saved job alert wire envelope", () => {
  it("names one route family", () => {
    expect(SEEKER_JOB_ALERTS_PATH).toBe("/api/seeker-job-alerts");
  });

  it("lists, returns and deletes with strict envelopes", () => {
    expect(savedJobAlertListResponseSchema.parse({ alerts: [alert] }).alerts[0]?.id).toBe(7);
    expect(savedJobAlertListResponseSchema.parse({ alerts: [] }).alerts).toEqual([]);
    expect(savedJobAlertResponseSchema.parse({ alert }).alert.query).toBe("Backend Engineer");
    expect(savedJobAlertDeleteResponseSchema.parse({ deleted: true, id: 7 })).toEqual({ deleted: true, id: 7 });
    expect(savedJobAlertListResponseSchema.safeParse({ alerts: [alert], total: 1 }).success).toBe(false);
    expect(savedJobAlertResponseSchema.safeParse({ alert: { ...alert, email: "x" } }).success).toBe(false);
    expect(savedJobAlertDeleteResponseSchema.safeParse({ deleted: false, id: 7 }).success).toBe(false);
    expect(savedJobAlertDeleteResponseSchema.safeParse({ deleted: true, id: 0 }).success).toBe(false);
  });

  it("pauses only with an explicit boolean", () => {
    expect(savedJobAlertPauseInputSchema.parse({ paused: true })).toEqual({ paused: true });
    expect(savedJobAlertPauseInputSchema.safeParse({}).success).toBe(false);
    expect(savedJobAlertPauseInputSchema.safeParse({ paused: "true" }).success).toBe(false);
    expect(savedJobAlertPauseInputSchema.safeParse({ paused: false, query: "x" }).success).toBe(false);
  });

  it("keys the same search the same way regardless of case, spacing and accents in case only", () => {
    const base = { query: "Backend Engineer", location: "Bengaluru", workMode: "hybrid" as const, companySlug: null };
    expect(savedJobSearchKey({ ...base, query: "  backend   ENGINEER " })).toBe(savedJobSearchKey(base));
    expect(savedJobSearchKey({ ...base, location: "bengaluru" })).toBe(savedJobSearchKey(base));
    expect(savedJobSearchKey({ ...base, workMode: "remote" })).not.toBe(savedJobSearchKey(base));
    expect(savedJobSearchKey({ ...base, location: null })).not.toBe(savedJobSearchKey(base));
    expect(savedJobSearchKey({ ...base, companySlug: "kestrel" })).not.toBe(savedJobSearchKey(base));
    // Different words stay different searches: "Zürich" is not "Zurich" for the person who typed it.
    expect(savedJobSearchKey({ ...base, location: "Zürich" })).not.toBe(savedJobSearchKey({ ...base, location: "Zurich" }));
    // A separator inside a field can never make two different searches collide.
    expect(savedJobSearchKey({ ...base, query: "a|b", location: "c" })).not.toBe(savedJobSearchKey({ ...base, query: "a", location: "b|c" }));
  });
});
