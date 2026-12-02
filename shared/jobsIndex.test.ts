import { describe, expect, it } from "vitest";
import {
  JOBS_INDEX_CANDIDATE_LIMIT,
  JOBS_INDEX_DAILY_ADDITION_LIMIT,
  JOBS_INDEX_ENABLED,
  JOBS_INDEX_EVIDENCE_MARKER,
  jobsIndexBoardSourceSchema,
  jobsIndexCandidateSchema,
  jobsIndexSweepResultSchema,
} from "./jobsIndex";

const company = { name: "Acme", domain: "acme.com" };

describe("worldwide jobs-index contract", () => {
  it("keeps the feature dark and bounds both a sweep and its daily additions", () => {
    expect(JOBS_INDEX_ENABLED).toBe(false);
    expect(JOBS_INDEX_CANDIDATE_LIMIT).toBe(200);
    expect(JOBS_INDEX_DAILY_ADDITION_LIMIT).toBe(200);
    expect(JOBS_INDEX_EVIDENCE_MARKER).toBe("skipwait-jobs-index-proof-v1");
  });

  it("accepts only a company name and verified-domain candidate", () => {
    expect(jobsIndexCandidateSchema.parse(company)).toEqual(company);
    for (const input of [
      { ...company, query: "Acme hiring" },
      { ...company, userId: 7 },
      { ...company, email: "person@example.invalid" },
      { ...company, domain: "acme.invalid" },
      { name: "", domain: "acme.com" },
    ]) expect(jobsIndexCandidateSchema.safeParse(input).success).toBe(false);
  });

  it("accepts a bounded supported board reference and rejects arbitrary URLs or providers", () => {
    expect(jobsIndexBoardSourceSchema.parse({
      provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://job-boards.greenhouse.io/acme#skipwait-jobs-index-proof-v1",
    })).toMatchObject({ provider: "greenhouse", boardToken: "acme" });
    for (const input of [
      { provider: "smartrecruiters", boardToken: "acme", evidenceUrl: "https://jobs.smartrecruiters.com/acme" },
      { provider: "greenhouse", boardToken: "../acme", evidenceUrl: "https://job-boards.greenhouse.io/acme" },
      { provider: "greenhouse", boardToken: "acme", evidenceUrl: "javascript:alert(1)" },
      { provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://job-boards.greenhouse.io/acme", companyId: 7 },
    ]) expect(jobsIndexBoardSourceSchema.safeParse(input).success).toBe(false);
  });

  it("rejects impossible sweep totals instead of normalizing or truncating them", () => {
    expect(jobsIndexSweepResultSchema.parse({ processed: 3, added: 1, failed: 0 })).toEqual({ processed: 3, added: 1, failed: 0 });
    for (const output of [
      { processed: -1, added: 0, failed: 0 },
      { processed: 201, added: 0, failed: 0 },
      { processed: 1, added: 2, failed: 0 },
      { processed: 1, added: 0, failed: 2 },
      { processed: 1, added: 0, failed: 0, query: "Acme" },
    ]) expect(jobsIndexSweepResultSchema.safeParse(output).success).toBe(false);
  });
});
