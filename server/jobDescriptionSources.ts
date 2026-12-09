// SEARCH-full-description (D-465 (6)): read one posting's own description from the board that
// proved it. D-452 (4) binds every read: only the three public, keyless board APIs the catalog
// already reads; a request named as SkipWait's crawler; one request at a time per host; a pause
// after a 429 or a refusal; no redirect followed and no link from a caller ever fetched. The
// request is built from the validated store record alone, and only text nodes leave
// (jobDescriptionContent). Nothing here is stored: storage cost stays flat (D-465 (6)).
import type { fetch as undiciFetch } from "undici";
import { z } from "zod";
import { JOB_DESCRIPTION_CACHE_TTL_MS, type JobDescriptionBlock, type JobDescriptionUnavailableReason } from "../shared/jobDescription";
import { parseJobDescriptionContent } from "./jobDescriptionContent";
import type { JobDescriptionRecord } from "./jobDescriptionStore";
import { ASHBY_API_HOST } from "./jobSources/ashby";
import { fetchGuardedJson, type GuardedFetchFailure } from "./jobSources/fetch";
import { GREENHOUSE_API_HOST } from "./jobSources/greenhouse";
import { LEVER_API_HOST, LEVER_EU_API_HOST, waitLeverCrawlDelay } from "./jobSources/lever";

export type PostingDescriptionResult =
  | { ok: true; blocks: JobDescriptionBlock[] }
  | { ok: false; reason: JobDescriptionUnavailableReason };

type DescriptionHost = typeof GREENHOUSE_API_HOST | typeof ASHBY_API_HOST | typeof LEVER_API_HOST | typeof LEVER_EU_API_HOST;
/** `board` is true when the provider has no single-posting endpoint and the whole board is read (Ashby). */
export type PostingRequest = { host: DescriptionHost; url: string; board: boolean };

/** The reader gives up after this long; the guarded fetch has its own, longer abort. */
export const DESCRIPTION_SOURCE_TIMEOUT_MS = 12_000;
/** D-452 (4): after a 429 the host is left alone for this long. */
export const DESCRIPTION_BUSY_BACKOFF_MS = 5 * 60_000;
/** After a refusal (401, 403, 451) the host is left alone for longer; a block is never worked around. */
export const DESCRIPTION_REFUSED_BACKOFF_MS = 60 * 60_000;
/** An Ashby board answers every posting on it, so its descriptions are kept for the 15-minute window. */
export const ASHBY_BOARD_CACHE_BOARDS = 4;
const ASHBY_BOARD_CACHE_CHARS = 8_000_000;

// Tokens and ids are slugs, never URL parts: anything with URL anatomy is refused before a request.
const GREENHOUSE_TOKEN = /^[a-z0-9][a-z0-9-]{0,119}$/i;
const DOTTED_TOKEN = /^[a-z0-9][a-z0-9.-]{0,119}$/i;
const GREENHOUSE_ID = /^[1-9]\d{0,18}$/;
const OPAQUE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/i;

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
  const boards = new Map<string, { at: number; descriptions: Map<string, AshbyDescription> }>();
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

  async function fetchPayload(request: PostingRequest): Promise<{ ok: true; payload: unknown } | { ok: false; reason: JobDescriptionUnavailableReason }> {
    return onHost(request.host, async () => {
      // Checked inside the turn: a request queued behind the one that drew the 429 must not go out.
      const pause = pauseOf(request.host);
      if (pause) return { ok: false as const, reason: pause };
      if (request.host === LEVER_API_HOST || request.host === LEVER_EU_API_HOST) await waitLeverCrawlDelay(now(), sleep);
      const result = await fetchGuardedJson(request.url, { allowedHost: request.host, fetchImpl: options.fetchImpl });
      if (result.ok) return { ok: true as const, payload: result.payload };
      const reason = failureReason(result);
      if (reason === "busy") paused.set(request.host, { until: now() + DESCRIPTION_BUSY_BACKOFF_MS, reason });
      if (reason === "policy_disallowed") paused.set(request.host, { until: now() + DESCRIPTION_REFUSED_BACKOFF_MS, reason });
      return { ok: false as const, reason };
    });
  }

  function rememberBoard(token: string, descriptions: Map<string, AshbyDescription>) {
    let chars = 0;
    descriptions.forEach(description => { chars += (description.html?.length ?? 0) + (description.plain?.length ?? 0); });
    if (chars > ASHBY_BOARD_CACHE_CHARS) return;
    boards.delete(token);
    boards.set(token, { at: now(), descriptions });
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
        const fetched = await fetchPayload(request);
        if (!fetched.ok) return fetched;
        const board = ashbyBoardSchema.safeParse(fetched.payload);
        if (!board.success) return { ok: false as const, reason: "invalid_content" as const };
        const descriptions = new Map<string, AshbyDescription>();
        for (const job of board.data.jobs) descriptions.set(job.id, { html: job.descriptionHtml ?? null, plain: job.descriptionPlain ?? null });
        rememberBoard(record.boardToken, descriptions);
        return { ok: true as const, descriptions };
      })().finally(() => { boardReads.delete(record.boardToken); });
      boardReads.set(record.boardToken, pending);
    }
    const board = await pending;
    return board.ok ? ashbyDescription(board.descriptions.get(record.externalId)) : board;
  }

  async function readNow(record: JobDescriptionRecord): Promise<PostingDescriptionResult> {
    const request = postingRequestFor(record);
    if (!request) return { ok: false, reason: "source_unavailable" };
    if (request.board) return readAshby(record, request);
    const fetched = await fetchPayload(request);
    return fetched.ok ? descriptionFromPayload(record, fetched.payload) : fetched;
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
