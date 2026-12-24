import { z } from "zod";
import { catalogJobSchema } from "../shared/jobCatalog";
import { JOBS_INDEX_BOARD_TOKEN_CASE_PRESERVING, jobsIndexBoardSourceSchema, jobsIndexEvidenceUrl } from "../shared/jobsIndex";
import { boardDiscoveryProviderSchema } from "../shared/boardDiscovery";
import { guardedBoardIo, probeBoard, type BoardIo, type BoardProbe } from "./discoveredJobBoards";
import { readCareerBoard } from "./jobSources/careerBoards";
import { fetchSmartRecruitersJobBoard } from "./jobSources/smartRecruiters";
import { pacedCareerIo } from "./jobSources/careerRead";
import { fetchGuardedJson, fetchGuardedText, type GuardedFetchFailure } from "./jobSources/fetch";
import type { FetchJobBoardResult } from "./jobSources/greenhouse";
import type { fetch as undiciFetch } from "undici";

/** Discovery consumes canonical roots only; extraction is the sole alias-normalizing boundary. */
export const discoveryBoardTargetSchema = z.strictObject({
  provider: boardDiscoveryProviderSchema,
  // D-1108: the permissive superset here; the provider's own grammar decides in the jobsIndexBoardSourceSchema
  // refine below, which is why a capitalised smartrecruiters identifier ("Freshworks") is accepted and a
  // capitalised greenhouse one is not.
  token: z.string().regex(JOBS_INDEX_BOARD_TOKEN_CASE_PRESERVING),
  boardUrl: z.string().min(1).max(2_000),
}).refine(target => jobsIndexBoardSourceSchema.safeParse({
  provider: target.provider, boardToken: target.token, evidenceUrl: jobsIndexEvidenceUrl(target.boardUrl),
}).success, "Use the exact matching canonical board root");
export type DiscoveryBoardTarget = z.infer<typeof discoveryBoardTargetSchema>;
type ReadOptions = { io?: BoardIo };
/**
 * `proven`: a stored machine proof already ties this board to its company, as an official careers link does, so
 * an empty board is a real empty list (every job closed). Unproven reads keep D-500: an empty board is absent.
 */
type DiscoveryReadOptions = ReadOptions & {
  proven?: boolean;
  /** The smartrecruiters adapter's own transport, so a test can prove the read without the network. */
  smartRecruitersFetch?: Parameters<typeof fetchSmartRecruitersJobBoard>[1] extends { fetchImpl?: infer F } ? F : never;
};
const normalizedJobSchema = catalogJobSchema.omit({ id: true, companyId: true, sourceId: true, jobFunction: true, level: true });
const completeJobsSchema = z.array(normalizedJobSchema).max(10_000)
  .refine(jobs => new Set(jobs.map(job => job.externalId)).size === jobs.length, "A complete feed has unique job IDs");
const hostTails = new Map<string, Promise<void>>();
const hostBackoff = new Map<string, { until: number; status: number }>();

/** Additional providers share serialized transport and a one-hour 403/429 backoff across proof/catalog reads. */
function serializedCareerIo(io: BoardIo): BoardIo {
  const read = <Result extends Awaited<ReturnType<BoardIo["text"]>> | Awaited<ReturnType<BoardIo["json"]>>>(host: string, send: () => Promise<Result>): Promise<Result | GuardedFetchFailure> => {
    const previous = hostTails.get(host) ?? Promise.resolve();
    const result = previous.then(async (): Promise<Result | GuardedFetchFailure> => {
      for (const [key, entry] of Array.from(hostBackoff)) if (entry.until <= Date.now()) hostBackoff.delete(key);
      const held = hostBackoff.get(host);
      if (held) return { ok: false, reason: "http_error", status: held.status };
      if (hostBackoff.size >= 500) return { ok: false, reason: "refused_host" };
      const response = await send();
      if (!response.ok && response.reason === "http_error" && (response.status === 403 || response.status === 429)) {
        hostBackoff.set(host, { until: Date.now() + 3_600_000, status: response.status });
      }
      return response;
    });
    const tail = result.then(() => undefined, () => undefined);
    hostTails.set(host, tail);
    void tail.then(() => { if (hostTails.get(host) === tail) hostTails.delete(host); });
    return result;
  };
  return { json: (url, host) => read(host, () => io.json(url, host)), text: (url, host) => read(host, () => io.text(url, host)), leverPace: io.leverPace };
}

/** No company input: names and domains must be proved independently from the observed board. */
export async function readDiscoveryBoard(input: DiscoveryBoardTarget, options: DiscoveryReadOptions = {}): Promise<BoardProbe> {
  const parsed = discoveryBoardTargetSchema.safeParse(input);
  if (!parsed.success) return { status: "failed", reason: "invalid_input" };
  const target = parsed.data;
  const io = options.io ?? guardedBoardIo;
  if (target.provider === "greenhouse" || target.provider === "ashby" || target.provider === "lever") {
    return probeBoard(io, { provider: target.provider, token: target.token,
      ...(new URL(target.boardUrl).hostname === "jobs.eu.lever.co" ? { region: "eu" as const } : {}) });
  }
  // D-1108: smartrecruiters has its own adapter, proven against Freshworks' 114 postings (D-1095); the discovery
  // lane reads it through that rather than through the career-board readers, which do not speak its API.
  if (target.provider === "smartrecruiters") {
    const read = await fetchSmartRecruitersJobBoard(
      { provider: target.provider, boardToken: target.token },
      options.smartRecruitersFetch ? { fetchImpl: options.smartRecruitersFetch } : {},
    );
    if (!read.ok) return { status: "failed", reason: read.reason };
    // A 304 on a read with no ETag is a refusal, not a board with nothing in it.
    if (read.notModified) return { status: "failed", reason: "invalid_payload" };
    const jobs = completeJobsSchema.safeParse(read.jobs);
    if (!jobs.success) return { status: "failed", reason: "invalid_payload" };
    return { status: "found", provider: target.provider, boardUrl: target.boardUrl, jobs: jobs.data, evidence: { jobHosts: [new URL(target.boardUrl).hostname] }, ...(options.proven ? { officialLink: true } : {}) };
  }
  const result = await readCareerBoard(serializedCareerIo(io.careerIo ?? io), {
    provider: target.provider, token: target.token, boardUrl: target.boardUrl, ...(options.proven ? { officialLink: true } : {}),
  });
  if (result.status !== "found") return result;
  const jobs = completeJobsSchema.safeParse(result.jobs);
  return jobs.success ? { ...result, jobs: jobs.data } : { status: "failed", reason: "invalid_payload" };
}

function failure(reason: string): Extract<FetchJobBoardResult, { ok: false }> {
  switch (reason) {
    case "invalid_payload": return { ok: false, reason };
    case "invalid_input": case "refused_host": case "redirect_refused": case "http_error":
    case "over_cap": case "invalid_json": case "network_error": case "unsafe_destination":
      return { ok: false, reason };
    default: return { ok: false, reason: "invalid_payload" };
  }
}

/** A stored machine proof binds provider/token/region before the catalog reads any URL. */
export async function fetchDiscoveryJobBoard(
  source: { provider: string; boardToken: string; evidenceUrl?: string },
  options: ReadOptions & { fetchImpl?: typeof undiciFetch } = {},
): Promise<FetchJobBoardResult> {
  const parsed = jobsIndexBoardSourceSchema.safeParse({ provider: source.provider, boardToken: source.boardToken, evidenceUrl: source.evidenceUrl });
  if (!parsed.success) return { ok: false, reason: "invalid_input" };
  const boardUrl = parsed.data.evidenceUrl.slice(0, parsed.data.evidenceUrl.indexOf("#"));
  const target = discoveryBoardTargetSchema.safeParse({ provider: parsed.data.provider, token: parsed.data.boardToken, boardUrl });
  if (!target.success) return { ok: false, reason: "invalid_input" };
  let bytes = 0;
  const fetchImpl = options.fetchImpl;
  const transport: BoardIo = fetchImpl ? pacedCareerIo({
    json: (url, host) => fetchGuardedJson(url, { allowedHost: host, fetchImpl }),
    text: (url, host) => fetchGuardedText(url, { allowedHost: host, maxBytes: 4 * 1024 * 1024, fetchImpl }),
    leverPace: async () => undefined,
  }) : guardedBoardIo.careerIo ?? guardedBoardIo;
  const io = options.io ?? transport;
  const counted: BoardIo = {
    async json(url, host) { const result = await io.json(url, host); if (result.ok) bytes += result.bytes; return result; },
    async text(url, host) { const result = await io.text(url, host); if (result.ok) bytes += result.bytes; return result; },
    leverPace: io.leverPace,
  };
  const result = await readDiscoveryBoard(target.data, { io: counted, proven: true });
  if (result.status === "absent") return { ok: false, reason: "http_error", status: 404 };
  if (result.status === "failed") return failure(result.reason);
  // These feeds have no conditional-read contract: complete 200 results only, never synthetic 304/ETags.
  return { ok: true, notModified: false, jobs: result.jobs, bytes, etag: null };
}
