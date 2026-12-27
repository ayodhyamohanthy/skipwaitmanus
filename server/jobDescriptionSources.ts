// SEARCH-full-description (D-465 (6)): read one posting's own description from the board that
// proved it. D-452 (4) binds every read: only the public, keyless board APIs the catalog
// already reads; a request named as SkipWait's crawler; one request at a time per host; a pause
// after a 429 or a refusal; a conditional request once the source has given a validator, so an
// unchanged posting answers with no body; no redirect followed and no link from a caller ever
// fetched. The request is built from the validated store record alone, and only text nodes leave
// (jobDescriptionContent). Nothing here is written to the database: storage cost stays flat.
import type { fetch as undiciFetch } from "undici";
import { z } from "zod";
import { JOB_DESCRIPTION_CACHE_TTL_MS, type JobDescriptionBlock, type JobDescriptionUnavailableReason } from "../shared/jobDescription";
import { parseJobDescriptionContent } from "./jobDescriptionContent";
import type { JobDescriptionRecord } from "./jobDescriptionStore";
import { ASHBY_API_HOST } from "./jobSources/ashby";
import { fetchGuardedJobBoardJson, fetchGuardedJobPostingJson, type GuardedFetchFailure } from "./jobSources/fetch";
import { GREENHOUSE_API_HOST } from "./jobSources/greenhouse";
import { LEVER_API_HOST, LEVER_EU_API_HOST, waitLeverCrawlDelay } from "./jobSources/lever";
import { SMARTRECRUITERS_API_HOST } from "./jobSources/smartRecruiters";

export type PostingDescriptionResult =
  | { ok: true; blocks: JobDescriptionBlock[] }
  | { ok: false; reason: JobDescriptionUnavailableReason };

type DescriptionHost = typeof GREENHOUSE_API_HOST | typeof ASHBY_API_HOST | typeof LEVER_API_HOST | typeof LEVER_EU_API_HOST | typeof SMARTRECRUITERS_API_HOST;
/** `board` is true when the provider has no single-posting endpoint and the whole board is read (Ashby). */
export type PostingRequest = { host: DescriptionHost; url: string; board: boolean };

/** The reader gives up after this long; the guarded fetch has its own, longer abort. */
export const DESCRIPTION_SOURCE_TIMEOUT_MS = 12_000;
/** D-452 (4): after a 429 the host is left alone for this long. */
export const DESCRIPTION_BUSY_BACKOFF_MS = 5 * 60_000;
/** After a refusal (401, 403, 451) the host is left alone for longer; a block is never worked around. */
export const DESCRIPTION_REFUSED_BACKOFF_MS = 60 * 60_000;
/**
 * An Ashby board answers every posting on it, so its descriptions answer for the 15-minute window.
 * After that the board is asked again with its validator and reused only on the source's 304.
 */
export const ASHBY_BOARD_CACHE_BOARDS = 4;
const ASHBY_BOARD_CACHE_CHARS = 8_000_000;
/**
 * Conditional reads (D-452 (4)): how many single postings keep the validator the source sent and
 * what those exact bytes reduced to. Never an answer on their own: only the source's 304 reuses one.
 */
export const DESCRIPTION_VALIDATOR_POSTINGS = 200;

// Tokens and ids are slugs, never URL parts: anything with URL anatomy is refused before a request.
const GREENHOUSE_TOKEN = /^[a-z0-9][a-z0-9-]{0,119}$/i;
const DOTTED_TOKEN = /^[a-z0-9][a-z0-9.-]{0,119}$/i;
const GREENHOUSE_ID = /^[1-9]\d{0,18}$/;
const OPAQUE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/i;
// SmartRecruiters uses the company identifier from its own URLs (Freshworks, BoschGroup) and a numeric posting id.
const SMARTRECRUITERS_TOKEN = /^[a-z0-9][a-z0-9._-]{0,119}$/i;
const SMARTRECRUITERS_ID = /^[a-z0-9][a-z0-9-]{0,63}$/i;
/** Providers this file has a posting-description reader for (greenhouse, lever, SmartRecruiters, ashby). */
const DESCRIPTION_READERS = new Set<JobDescriptionRecord["provider"]>(["greenhouse", "lever", "smartrecruiters", "ashby"]);

/** The one request this record permits, or null when no safe request can be built from it. */
export function postingRequestFor(record: JobDescriptionRecord): PostingRequest | null {
  if (record.provider === "greenhouse") {
    if (!GREENHOUSE_TOKEN.test(record.boardToken) || !GREENHOUSE_ID.test(record.externalId)) return null;
    return { host: GREENHOUSE_API_HOST, url: `https://${GREENHOUSE_API_HOST}/v1/boards/${record.boardToken}/jobs/${record.externalId}`, board: false };
  }
  if (record.provider === "lever") {
    // Same region rule as the catalog sync (jobSources/lever.ts): an "eu:" token or an EU board page.
    const prefixed = record.boardToken.startsWith("eu:") || record.boardToken.startsWith("eu/");
    const token = prefixed ? record.boardToken.slice(3) : record.boardToken;
    const host = prefixed || /\.eu\.lever\.co/i.test(record.evidenceUrl) ? LEVER_EU_API_HOST : LEVER_API_HOST;
    if (!DOTTED_TOKEN.test(token) || !OPAQUE_ID.test(record.externalId)) return null;
    return { host, url: `https://${host}/v0/postings/${token}/${record.externalId}`, board: false };
  }
  if (record.provider === "smartrecruiters") {
    // D-1256: SmartRecruiters publishes one posting at /v1/companies/<companyIdentifier>/postings/<postingId>
    // on its public API. The request is built from the stored company identifier and posting id only.
    if (!SMARTRECRUITERS_TOKEN.test(record.boardToken) || !SMARTRECRUITERS_ID.test(record.externalId)) return null;
    return { host: SMARTRECRUITERS_API_HOST, url: `https://${SMARTRECRUITERS_API_HOST}/v1/companies/${record.boardToken}/postings/${record.externalId}`, board: false };
  }
  // JOBPAGE-false-removal (25 Dec 2026): only Ashby has a board endpoint here. Every provider that was not
  // Greenhouse, Lever or SmartRecruiters used to fall through to this branch, so a SmartRecruiters board was
  // requested from api.ashbyhq.com - a company that is not on Ashby at all - and that 404 was then read as
  // "posting removed". Bosch job 747646 said "This posting is no longer on Bosch's careers site" while its
  // SmartRecruiters page answered 200. A provider with no reader here has no request: readNow answers
  // unsupported_source (JOBS-description-no-reader, D-1301), which is permanent and makes no claim about
  // the employer's board.
  if (record.provider !== "ashby") return null;
  if (!DOTTED_TOKEN.test(record.boardToken) || !OPAQUE_ID.test(record.externalId)) return null;
  return { host: ASHBY_API_HOST, url: `https://${ASHBY_API_HOST}/posting-api/job-board/${record.boardToken}`, board: true };
}

const optionalText = z.string().nullable().optional();
const greenhousePostingSchema = z.object({ id: z.number(), content: optionalText });
const leverPostingSchema = z.object({
  id: z.string(), description: optionalText, descriptionPlain: optionalText,
  lists: z.array(z.object({ text: z.string(), content: z.string() })).nullable().optional(),
  additional: optionalText,
});
const ashbyBoardSchema = z.object({
  jobs: z.array(z.object({ id: z.string(), descriptionHtml: optionalText, descriptionPlain: optionalText })),
});
const smartRecruitersSectionSchema = z.object({ title: optionalText, text: optionalText });
const smartRecruitersPostingSchema = z.object({
  id: z.string(),
  jobAd: z.object({
    sections: z.object({
      companyDescription: smartRecruitersSectionSchema.nullable().optional(),
      jobDescription: smartRecruitersSectionSchema.nullable().optional(),
      qualifications: smartRecruitersSectionSchema.nullable().optional(),
      additionalInformation: smartRecruitersSectionSchema.nullable().optional(),
    }).nullable().optional(),
  }).nullable().optional(),
});
/** The four sections SmartRecruiters publishes, in the order its own posting page reads. */
const SMARTRECRUITERS_SECTION_KEYS = ["companyDescription", "jobDescription", "qualifications", "additionalInformation"] as const;
type AshbyDescription = { html: string | null; plain: string | null };

const present = (value: string | null | undefined): value is string => typeof value === "string" && value.trim().length > 0;
/** A Lever list title is plain text: escape it so it stays text when it joins the posting's HTML. */
const escapeText = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function ashbyDescription(description: AshbyDescription | undefined): PostingDescriptionResult {
  if (!description) return { ok: false, reason: "posting_removed" };
  if (present(description.html)) return parseJobDescriptionContent(description.html, "html");
  if (present(description.plain)) return parseJobDescriptionContent(description.plain, "text");
  return { ok: false, reason: "no_description" };
}

/** Validate the provider's JSON for this exact posting and reduce it to text blocks. */
export function descriptionFromPayload(record: JobDescriptionRecord, payload: unknown): PostingDescriptionResult {
  if (record.provider === "greenhouse") {
    const posting = greenhousePostingSchema.safeParse(payload);
    if (!posting.success || String(posting.data.id) !== record.externalId) return { ok: false, reason: "invalid_content" };
    // The board API returns the description HTML-escaped.
    return present(posting.data.content) ? parseJobDescriptionContent(posting.data.content, "encoded_html") : { ok: false, reason: "no_description" };
  }
  if (record.provider === "lever") {
    const posting = leverPostingSchema.safeParse(payload);
    if (!posting.success || posting.data.id !== record.externalId) return { ok: false, reason: "invalid_content" };
    // Lever keeps the opening text, each titled list and the closing section as separate fields.
    const lists = (posting.data.lists ?? []).filter(list => present(list.content))
      .map(list => `${present(list.text) ? `<h3>${escapeText(list.text.trim())}</h3>` : ""}<ul>${list.content}</ul>`);
    const html = [posting.data.description, ...lists, posting.data.additional].filter(present).join("\n");
    if (html) return parseJobDescriptionContent(html, "html");
    return present(posting.data.descriptionPlain) ? parseJobDescriptionContent(posting.data.descriptionPlain, "text") : { ok: false, reason: "no_description" };
  }
  if (record.provider === "smartrecruiters") {
    const posting = smartRecruitersPostingSchema.safeParse(payload);
    if (!posting.success || posting.data.id !== record.externalId) return { ok: false, reason: "invalid_content" };
    // SmartRecruiters splits the posting into four titled HTML sections; an absent or blank section is skipped,
    // and a section this reader does not know is left alone.
    const sections = posting.data.jobAd?.sections;
    const html = SMARTRECRUITERS_SECTION_KEYS
      .map(key => sections?.[key])
      .flatMap(section => section && present(section.text)
        ? [`${present(section.title) ? `<h3>${escapeText(section.title.trim())}</h3>` : ""}${section.text}`]
        : [])
      .join("\n");
    return html ? parseJobDescriptionContent(html, "html") : { ok: false, reason: "no_description" };
  }
  // JOBPAGE-false-removal: the same guard as postingRequestFor. A payload from a provider this file has no
  // reader for is not an Ashby board, and parsing it as one would label a live posting invalid_content.
  // JOBS-description-no-reader (D-1301): no reader is a permanent limit, not a reachability failure.
  if (record.provider !== "ashby") return { ok: false, reason: "unsupported_source" };
  const board = ashbyBoardSchema.safeParse(payload);
  if (!board.success) return { ok: false, reason: "invalid_content" };
  const job = board.data.jobs.find(candidate => candidate.id === record.externalId);
  return ashbyDescription(job ? { html: job.descriptionHtml ?? null, plain: job.descriptionPlain ?? null } : undefined);
}

function failureReason(failure: GuardedFetchFailure): JobDescriptionUnavailableReason {
  if (failure.reason === "over_cap") return "over_cap";
  if (failure.reason === "invalid_json") return "invalid_content";
  if (failure.reason !== "http_error") return "source_unavailable";
  const status = failure.status ?? 0;
  if (status === 404 || status === 410) return "posting_removed";
  if (status === 429) return "busy";
  if (status === 401 || status === 403 || status === 451) return "policy_disallowed";
  return "source_unavailable";
}

export interface PostingDescriptionReader {
  read(record: JobDescriptionRecord): Promise<PostingDescriptionResult>;
}

/**
 * One reader per process. Its state is small and bounded: a pause per host, a queue per host and
 * the descriptions of a few Ashby boards for fifteen minutes.
 */
export function createPostingDescriptionReader(options: {
  fetchImpl?: typeof undiciFetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
} = {}): PostingDescriptionReader {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const paused = new Map<DescriptionHost, { until: number; reason: "busy" | "policy_disallowed" }>();
  const queues = new Map<DescriptionHost, Promise<unknown>>();
  const boards = new Map<string, { at: number; etag: string | null; descriptions: Map<string, AshbyDescription> }>();
  const postings = new Map<string, { etag: string; result: PostingDescriptionResult }>();
  const boardReads = new Map<string, Promise<{ ok: true; descriptions: Map<string, AshbyDescription> } | { ok: false; reason: JobDescriptionUnavailableReason }>>();

  const pauseOf = (host: DescriptionHost) => {
    const pause = paused.get(host);
    if (!pause) return null;
    if (now() >= pause.until) { paused.delete(host); return null; }
    return pause.reason;
  };

  /** D-452 (4): one request at a time per host. A failed turn never blocks the next one. */
  function onHost<T>(host: DescriptionHost, task: () => Promise<T>): Promise<T> {
    const turn = (queues.get(host) ?? Promise.resolve()).then(task, task);
    const settled = turn.then(() => undefined, () => undefined);
    queues.set(host, settled);
    void settled.then(() => { if (queues.get(host) === settled) queues.delete(host); });
    return turn;
  }

  /** `etag` is the validator this source sent for the same URL earlier, or null for a plain read. */
  async function fetchPayload(request: PostingRequest, etag: string | null): Promise<
    | { ok: true; unchanged: false; payload: unknown; etag: string | null }
    | { ok: true; unchanged: true }
    | { ok: false; reason: JobDescriptionUnavailableReason }
  > {
    return onHost(request.host, async () => {
      // Checked inside the turn: a request queued behind the one that drew the 429 must not go out.
      const pause = pauseOf(request.host);
      if (pause) return { ok: false as const, reason: pause };
      if (request.host === LEVER_API_HOST || request.host === LEVER_EU_API_HOST) await waitLeverCrawlDelay(now(), sleep);
      const guardedRead = request.board ? fetchGuardedJobBoardJson : fetchGuardedJobPostingJson;
      const result = await guardedRead(request.url, { allowedHost: request.host, fetchImpl: options.fetchImpl, etag });
      if (result.ok) {
        return result.notModified ? { ok: true as const, unchanged: true as const }
          : { ok: true as const, unchanged: false as const, payload: result.payload, etag: result.etag };
      }
      const reason = failureReason(result);
      if (reason === "busy") paused.set(request.host, { until: now() + DESCRIPTION_BUSY_BACKOFF_MS, reason });
      if (reason === "policy_disallowed") paused.set(request.host, { until: now() + DESCRIPTION_REFUSED_BACKOFF_MS, reason });
      return { ok: false as const, reason };
    });
  }

  function rememberBoard(token: string, etag: string | null, descriptions: Map<string, AshbyDescription>) {
    let chars = 0;
    descriptions.forEach(description => { chars += (description.html?.length ?? 0) + (description.plain?.length ?? 0); });
    boards.delete(token);
    if (chars > ASHBY_BOARD_CACHE_CHARS) return;
    boards.set(token, { at: now(), etag, descriptions });
    while (boards.size > ASHBY_BOARD_CACHE_BOARDS) {
      const oldest = boards.keys().next().value;
      if (oldest === undefined) break;
      boards.delete(oldest);
    }
  }

  async function readAshby(record: JobDescriptionRecord, request: PostingRequest): Promise<PostingDescriptionResult> {
    const cached = boards.get(record.boardToken);
    if (cached && now() - cached.at < JOB_DESCRIPTION_CACHE_TTL_MS) return ashbyDescription(cached.descriptions.get(record.externalId));
    let pending = boardReads.get(record.boardToken);
    if (!pending) {
      pending = (async () => {
        // `cached` is past its window here: it is reused only if the board answers 304 to its validator.
        const fetched = await fetchPayload(request, cached?.etag ?? null);
        if (!fetched.ok) {
          if (fetched.reason === "posting_removed") boards.delete(record.boardToken);
          return fetched;
        }
        if (fetched.unchanged) {
          if (!cached) return { ok: false as const, reason: "source_unavailable" as const };
          rememberBoard(record.boardToken, cached.etag, cached.descriptions);
          return { ok: true as const, descriptions: cached.descriptions };
        }
        const board = ashbyBoardSchema.safeParse(fetched.payload);
        if (!board.success) return { ok: false as const, reason: "invalid_content" as const };
        const descriptions = new Map<string, AshbyDescription>();
        for (const job of board.data.jobs) descriptions.set(job.id, { html: job.descriptionHtml ?? null, plain: job.descriptionPlain ?? null });
        rememberBoard(record.boardToken, fetched.etag, descriptions);
        return { ok: true as const, descriptions };
      })().finally(() => { boardReads.delete(record.boardToken); });
      boardReads.set(record.boardToken, pending);
    }
    const board = await pending;
    return board.ok ? ashbyDescription(board.descriptions.get(record.externalId)) : board;
  }

  async function readNow(record: JobDescriptionRecord): Promise<PostingDescriptionResult> {
    const request = postingRequestFor(record);
    if (!request) {
      // JOBS-description-no-reader (D-1301): a provider with no reader is a permanent limit; a reader
      // provider whose stored record cannot build a safe request stays the retryable source_unavailable.
      return { ok: false, reason: DESCRIPTION_READERS.has(record.provider) ? "source_unavailable" : "unsupported_source" };
    }
    if (request.board) return readAshby(record, request);
    const known = postings.get(request.url);
    const fetched = await fetchPayload(request, known?.etag ?? null);
    if (!fetched.ok) {
      if (fetched.reason === "posting_removed") postings.delete(request.url);
      return fetched;
    }
    // A 304 only ever answers the validator sent with this request: same URL, same bytes, same result.
    if (fetched.unchanged) return known ? known.result : { ok: false, reason: "source_unavailable" };
    const result = descriptionFromPayload(record, fetched.payload);
    postings.delete(request.url);
    if (fetched.etag) {
      postings.set(request.url, { etag: fetched.etag, result });
      while (postings.size > DESCRIPTION_VALIDATOR_POSTINGS) {
        const oldest = postings.keys().next().value;
        if (oldest === undefined) break;
        postings.delete(oldest);
      }
    }
    return result;
  }

  return {
    read(record) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<PostingDescriptionResult>(resolve => {
        timer = setTimeout(() => resolve({ ok: false, reason: "timeout" }), DESCRIPTION_SOURCE_TIMEOUT_MS);
      });
      // A read that throws (a defect, never a provider answer) still ends as a closed reason.
      const read = readNow(record).catch((): PostingDescriptionResult => ({ ok: false, reason: "source_unavailable" }));
      return Promise.race([read, deadline]).finally(() => { if (timer) clearTimeout(timer); });
    },
  };
}
