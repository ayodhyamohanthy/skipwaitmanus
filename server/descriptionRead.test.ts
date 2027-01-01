// SEARCH-full-description (D-465 (6)): the read service between the eligibility store and the
// provider reader. Eligibility is asked on every call, before any cached text is served; one
// provider read serves a job for fifteen minutes; concurrent opens share one read; and the answer
// is always the public contract or a closed reason. Fixtures are synthetic.
import { describe, expect, it, vi } from "vitest";
import { JOB_DESCRIPTION_CACHE_TTL_MS, jobDescriptionResponseSchema, type JobDescriptionBlock } from "../shared/jobDescription";
import { DESCRIPTION_CACHE_JOBS, DESCRIPTION_FAILURE_TTL_MS, createJobDescriptionService, type DescriptionReadEvent } from "./descriptionRead";
import type { PostingDescriptionResult } from "./jobDescriptionSources";
import { JobDescriptionStoreUnavailableError, type JobDescriptionRecord } from "./jobDescriptionStore";

const record = (overrides: Partial<JobDescriptionRecord> = {}): JobDescriptionRecord => ({
  jobId: 7, companyId: 42, sourceId: 13, sourceCompanyId: 42,
  companyName: "Example Labs", companyStatus: "listed", closedAt: null, sourceStatus: "verified",
  provider: "greenhouse", boardToken: "examplelabs", externalId: "4012345",
  evidenceUrl: "https://boards.greenhouse.io/examplelabs",
  applyUrl: "https://boards.greenhouse.io/examplelabs/jobs/4012345", ...overrides,
});
const BLOCKS: JobDescriptionBlock[] = [{ type: "heading", level: 2, text: "About the role" }, { type: "paragraph", text: "Build the ledger." }];
const START = Date.parse("2026-12-09T10:00:00.000Z");

function harness(options: { records?: Map<number, JobDescriptionRecord | null>; read?: (row: JobDescriptionRecord) => Promise<PostingDescriptionResult> } = {}) {
  const clock = { now: START };
  const records = options.records ?? new Map<number, JobDescriptionRecord | null>([[7, record()]]);
  const get = vi.fn(async (jobId: number) => records.get(jobId) ?? null);
  const read = vi.fn(options.read ?? (async () => ({ ok: true as const, blocks: BLOCKS })));
  const service = createJobDescriptionService({ store: { get }, source: { read }, now: () => clock.now });
  return { service, get, read, records, clock };
}

describe("job description read service", () => {
  it("answers the public contract with the posting's own link, the real read time and a fifteen-minute expiry", async () => {
    const test = harness();
    const response = await test.service.read(7);
    expect(response).toEqual({
      state: "available", jobId: 7, companyName: "Example Labs",
      sourceUrl: "https://boards.greenhouse.io/examplelabs/jobs/4012345",
      readAt: "2026-12-09T10:00:00.000Z", expiresAt: "2026-12-09T10:15:00.000Z", blocks: BLOCKS,
    });
    expect(jobDescriptionResponseSchema.safeParse(response).success).toBe(true);
    expect(test.read).toHaveBeenCalledTimes(1);
    expect(test.read).toHaveBeenCalledWith(record());
  });

  // PERF-jobs-description-read-counter: a hit and a miss must be distinguishable per request, and the duration must
  // be the read's own, or "sometimes over two seconds" stays a rumour.
  it("reports each read's cache outcome and its own duration", async () => {
    let clockRef: { now: number } | undefined;
    const test = harness({ read: async () => { if (clockRef) clockRef.now += 1800; return { ok: true as const, blocks: BLOCKS }; } });
    clockRef = test.clock;
    const events: DescriptionReadEvent[] = [];
    const observe = (event: DescriptionReadEvent) => events.push(event);
    await test.service.read(7, observe);
    await test.service.read(7, observe);
    await test.service.read(99, observe);
    expect(events).toEqual([
      { jobId: 7, cache: "miss", durationMs: 1800, state: "available" },
      { jobId: 7, cache: "hit", durationMs: 0, state: "available" },
      { jobId: 99, cache: "none", durationMs: 0, state: "none" },
    ]);
    expect(test.read).toHaveBeenCalledTimes(1);
  });

  it("answers null and reads no provider when no eligible catalog job has the id", async () => {
    const test = harness({ records: new Map() });
    await expect(test.service.read(7)).resolves.toBeNull();
    expect(test.get).toHaveBeenCalledWith(7);
    expect(test.read).not.toHaveBeenCalled();
  });

  it("serves a second open from memory, with the first read's time, until the fifteen minutes are over", async () => {
    const test = harness();
    const first = await test.service.read(7);
    test.clock.now += JOB_DESCRIPTION_CACHE_TTL_MS - 1;
    await expect(test.service.read(7)).resolves.toEqual(first);
    expect(test.read).toHaveBeenCalledTimes(1);
    test.clock.now += 1;
    const again = await test.service.read(7);
    expect(test.read).toHaveBeenCalledTimes(2);
    expect(again).toMatchObject({ state: "available", readAt: "2026-12-09T10:15:00.000Z", expiresAt: "2026-12-09T10:30:00.000Z" });
  });

  it("asks eligibility on every call, so a job that closed stops being served although its text is cached", async () => {
    const test = harness();
    await test.service.read(7);
    test.records.set(7, null);
    await expect(test.service.read(7)).resolves.toBeNull();
    expect(test.get).toHaveBeenCalledTimes(2);
    // Eligible again later: the dropped text is not resurrected, the posting is read afresh.
    test.records.set(7, record());
    await test.service.read(7);
    expect(test.read).toHaveBeenCalledTimes(2);
  });

  it("refuses cached text once the job points at another source, board, posting or company", async () => {
    for (const changed of [{ sourceId: 14 }, { boardToken: "otherboard" }, { externalId: "999" }, { companyId: 43, sourceCompanyId: 43 }, { provider: "lever" as const }]) {
      const test = harness();
      await test.service.read(7);
      test.records.set(7, record(changed));
      await test.service.read(7);
      expect(test.read, JSON.stringify(changed)).toHaveBeenCalledTimes(2);
      expect(test.read.mock.calls[1][0]).toEqual(record(changed));
    }
  });

  it("shows the current company name and link beside cached text", async () => {
    const test = harness();
    await test.service.read(7);
    test.records.set(7, record({ companyName: "Example Labs Ltd", applyUrl: "https://boards.greenhouse.io/examplelabs/jobs/4012345?gh_src=x" }));
    await expect(test.service.read(7)).resolves.toMatchObject({ companyName: "Example Labs Ltd", sourceUrl: "https://boards.greenhouse.io/examplelabs/jobs/4012345?gh_src=x", readAt: "2026-12-09T10:00:00.000Z" });
    expect(test.read).toHaveBeenCalledTimes(1);
  });

  it("joins concurrent opens of one job into one provider read", async () => {
    let finish: (result: PostingDescriptionResult) => void = () => {};
    const test = harness({ read: () => new Promise<PostingDescriptionResult>(resolve => { finish = resolve; }) });
    const opens = [test.service.read(7), test.service.read(7), test.service.read(7)];
    await vi.waitFor(() => expect(test.read).toHaveBeenCalledTimes(1));
    finish({ ok: true, blocks: BLOCKS });
    const answers = await Promise.all(opens);
    expect(test.read).toHaveBeenCalledTimes(1);
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    expect(test.get).toHaveBeenCalledTimes(3);
  });

  it.each(["policy_disallowed", "source_unavailable", "posting_removed", "no_description", "invalid_content", "over_cap", "timeout", "busy"] as const)(
    "answers the closed reason %s with no text, time or link", async reason => {
      const test = harness({ read: async () => ({ ok: false, reason }) });
      const response = await test.service.read(7);
      expect(response).toEqual({ state: "unavailable", jobId: 7, reason });
      expect(jobDescriptionResponseSchema.safeParse(response).success).toBe(true);
    });

  it("remembers a settled failure briefly and retries a passing one at once", async () => {
    for (const [reason, settled] of [["posting_removed", true], ["no_description", true], ["invalid_content", true], ["over_cap", true], ["source_unavailable", false], ["timeout", false], ["busy", false], ["policy_disallowed", false]] as const) {
      const test = harness({ read: async () => ({ ok: false, reason }) });
      await test.service.read(7);
      await test.service.read(7);
      expect(test.read, reason).toHaveBeenCalledTimes(settled ? 1 : 2);
      test.clock.now += DESCRIPTION_FAILURE_TTL_MS;
      await test.service.read(7);
      expect(test.read, reason).toHaveBeenCalledTimes(settled ? 2 : 3);
    }
    expect(DESCRIPTION_FAILURE_TTL_MS).toBeLessThan(JOB_DESCRIPTION_CACHE_TTL_MS);
  });

  it("never returns content the public contract refuses", async () => {
    const test = harness({ read: async () => ({ ok: true, blocks: [] }) });
    await expect(test.service.read(7)).resolves.toEqual({ state: "unavailable", jobId: 7, reason: "invalid_content" });
    const blank = harness({ read: async () => ({ ok: true, blocks: [{ type: "paragraph", text: "   " }] }) });
    await expect(blank.service.read(7)).resolves.toEqual({ state: "unavailable", jobId: 7, reason: "invalid_content" });
  });

  it("keeps a bounded number of jobs in memory, dropping the oldest first", async () => {
    const records = new Map<number, JobDescriptionRecord | null>();
    for (let id = 1; id <= DESCRIPTION_CACHE_JOBS + 1; id += 1) records.set(id, record({ jobId: id, externalId: String(4_000_000 + id) }));
    const test = harness({ records });
    for (let id = 1; id <= DESCRIPTION_CACHE_JOBS + 1; id += 1) await test.service.read(id);
    expect(test.read).toHaveBeenCalledTimes(DESCRIPTION_CACHE_JOBS + 1);
    await test.service.read(DESCRIPTION_CACHE_JOBS + 1);
    expect(test.read).toHaveBeenCalledTimes(DESCRIPTION_CACHE_JOBS + 1);
    await test.service.read(1);
    expect(test.read).toHaveBeenCalledTimes(DESCRIPTION_CACHE_JOBS + 2);
  });

  it("lets a storage outage surface as an error, never as an empty description", async () => {
    const service = createJobDescriptionService({
      store: { get: async () => { throw new JobDescriptionStoreUnavailableError(); } },
      source: { read: async () => ({ ok: true, blocks: BLOCKS }) },
    });
    await expect(service.read(7)).rejects.toBeInstanceOf(JobDescriptionStoreUnavailableError);
  });
});
