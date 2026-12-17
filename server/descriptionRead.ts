// SEARCH-full-description (D-465 (6)): the read service between the eligibility store and the
// provider reader. Order matters and never changes: eligibility first, on every call (an open
// catalog job at a listed company whose verified source is that company's), then memory, then one
// provider read. Text is kept in process memory for fifteen minutes and never written to the
// database, so storage cost stays flat.
import {
  JOB_DESCRIPTION_CACHE_TTL_MS, jobDescriptionResponseSchema,
  type JobDescriptionBlock, type JobDescriptionResponse, type JobDescriptionUnavailableReason,
} from "../shared/jobDescription";
import { createPostingDescriptionReader, type PostingDescriptionReader } from "./jobDescriptionSources";
import { createJobDescriptionStore, type JobDescriptionRecord, type JobDescriptionStore } from "./jobDescriptionStore";

/** How many jobs' text is kept at once; the oldest goes first. */
export const DESCRIPTION_CACHE_JOBS = 200;
/** A settled failure (removed, empty, unsafe or oversized) is not asked of the provider again for this long. */
export const DESCRIPTION_FAILURE_TTL_MS = 2 * 60_000;
const SETTLED: ReadonlySet<JobDescriptionUnavailableReason> = new Set<JobDescriptionUnavailableReason>(["posting_removed", "no_description", "invalid_content", "over_cap"]);

export interface JobDescriptionService {
  /** null when no eligible catalog job has this id. Throws only when the store itself fails. */
  read(jobId: number): Promise<JobDescriptionResponse | null>;
}

type Entry =
  | { source: string; until: number; ok: true; readAt: number; blocks: JobDescriptionBlock[] }
  | { source: string; until: number; ok: false; reason: JobDescriptionUnavailableReason };

/** What the cached text was read from. If any part changes, the text is no longer this job's. */
const sourceOf = (record: JobDescriptionRecord) =>
  JSON.stringify([record.companyId, record.sourceId, record.provider, record.boardToken, record.externalId]);

export function createJobDescriptionService(deps: {
  store: JobDescriptionStore;
  source: PostingDescriptionReader;
  now?: () => number;
}): JobDescriptionService {
  const now = deps.now ?? (() => Date.now());
  const entries = new Map<number, Entry>();
  const reads = new Map<string, Promise<Entry>>();

  const remember = (jobId: number, entry: Entry) => {
    entries.delete(jobId);
    entries.set(jobId, entry);
    while (entries.size > DESCRIPTION_CACHE_JOBS) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
  };

  const answer = (record: JobDescriptionRecord, entry: Entry): JobDescriptionResponse => {
    if (!entry.ok) return { state: "unavailable", jobId: record.jobId, reason: entry.reason };
    // Name and link come from the current record; text and times from the read that produced them.
    const response = jobDescriptionResponseSchema.safeParse({
      state: "available", jobId: record.jobId, companyName: record.companyName, sourceUrl: record.applyUrl,
      readAt: new Date(entry.readAt).toISOString(), expiresAt: new Date(entry.readAt + JOB_DESCRIPTION_CACHE_TTL_MS).toISOString(),
      blocks: entry.blocks,
    });
    return response.success ? response.data : { state: "unavailable", jobId: record.jobId, reason: "invalid_content" };
  };

  async function readSource(record: JobDescriptionRecord, source: string): Promise<Entry> {
    const result = await deps.source.read(record);
    const at = now();
    if (result.ok) return { source, ok: true, readAt: at, until: at + JOB_DESCRIPTION_CACHE_TTL_MS, blocks: result.blocks };
    return { source, ok: false, reason: result.reason, until: SETTLED.has(result.reason) ? at + DESCRIPTION_FAILURE_TTL_MS : at };
  }

  return {
    async read(jobId) {
      const record = await deps.store.get(jobId);
      if (!record) { entries.delete(jobId); return null; }
      const source = sourceOf(record);
      const cached = entries.get(jobId);
      if (cached && cached.source === source && now() < cached.until) return answer(record, cached);
      const key = `${jobId}:${source}`;
      let pending = reads.get(key);
      if (!pending) {
        pending = readSource(record, source).finally(() => { reads.delete(key); });
        reads.set(key, pending);
      }
      const entry = await pending;
      // A passing failure is answered once and not kept; unusable content is not kept as text either.
      const response = answer(record, entry);
      if (entry.until > now() && (response.state === "available") === entry.ok) remember(jobId, entry);
      else if (entries.get(jobId)?.source !== source) entries.delete(jobId);
      return response;
    },
  };
}

/** Factory construction reads nothing; the disabled route never invokes it. */
export function createJobDescriptionServiceWithDrizzle(): JobDescriptionService {
  return createJobDescriptionService({ store: createJobDescriptionStore(), source: createPostingDescriptionReader() });
}
