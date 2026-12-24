// PUBLIC-PAGE-READ (D-645): one bounded JSON read for the server-rendered public pages; the two bounds and
// the single retry live here and nowhere else.
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  PUBLIC_PAGE_READ_FIRST_TIMEOUT_MS,
  PUBLIC_PAGE_READ_RETRY_TIMEOUT_MS,
  readPublicPageJson,
  type PublicPageReadOptions,
} from "./publicPageRead";

const SCHEMA = z.object({ ok: z.boolean() });
type Data = { ok: boolean };
const DATA: Data = { ok: true };
const URL_UNDER_TEST = "https://skipwait.me/api/jobs/results?offset=50";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const timedOut = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });

function arrange(answers: Array<Response | Error>) {
  let call = 0;
  const calls: Array<{ input: Request | URL | string; init?: RequestInit }> = [];
  const fetcher = {
    fetch: vi.fn(async (input: Request | URL | string, init?: RequestInit) => {
      calls.push({ input, init });
      const answer = answers[call];
      call += 1;
      if (answer === undefined) throw new Error("unexpected fetch");
      if (answer instanceof Error) throw answer;
      return answer;
    }),
  };
  const read = (over: Partial<PublicPageReadOptions<Data>> = {}) => readPublicPageJson<Data>({
    url: URL_UNDER_TEST,
    schema: SCHEMA,
    fetcher,
    headers: { "user-agent": "skipwait-test/1.0" },
    ...over,
  });
  return { read, calls, fetcher };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("publicPageRead", () => {
  it("reads the JSON once on a first success with the JSON accept header and the caller's headers", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { read, calls } = arrange([json(DATA)]);
    expect(await read()).toEqual({ ok: true, data: DATA });
    expect(calls).toHaveLength(1);
    expect(String(calls[0].input)).toBe(URL_UNDER_TEST);
    expect(calls[0].init?.headers).toMatchObject({ accept: "application/json", "user-agent": "skipwait-test/1.0" });
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([PUBLIC_PAGE_READ_FIRST_TIMEOUT_MS]);
  });

  it("uses the service binding when one is given and never the global fetch", async () => {
    const globalFetch = vi.fn(async () => new Response("not found", { status: 404 }));
    vi.stubGlobal("fetch", globalFetch);
    const { read } = arrange([json(DATA)]);
    expect(await read()).toEqual({ ok: true, data: DATA });
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it("retries a timed-out first read once with a longer bound and answers from the retry", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { read, calls } = arrange([timedOut(), json(DATA)]);
    expect(await read()).toEqual({ ok: true, data: DATA });
    expect(calls).toHaveLength(2);
    expect(String(calls[1].input)).toBe(URL_UNDER_TEST);
    expect(calls[1].init?.headers).toMatchObject({ accept: "application/json", "user-agent": "skipwait-test/1.0" });
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([PUBLIC_PAGE_READ_FIRST_TIMEOUT_MS, PUBLIC_PAGE_READ_RETRY_TIMEOUT_MS]);
    expect(PUBLIC_PAGE_READ_FIRST_TIMEOUT_MS).toBe(2500);
    expect(PUBLIC_PAGE_READ_RETRY_TIMEOUT_MS).toBe(6000);
    expect(PUBLIC_PAGE_READ_RETRY_TIMEOUT_MS).toBeGreaterThan(PUBLIC_PAGE_READ_FIRST_TIMEOUT_MS);
    expect(PUBLIC_PAGE_READ_FIRST_TIMEOUT_MS + PUBLIC_PAGE_READ_RETRY_TIMEOUT_MS).toBeLessThan(30_000);
  });

  it("retries a 5xx first answer once and answers from the retry", async () => {
    for (const status of [500, 502, 503, 504]) {
      vi.restoreAllMocks();
      const { read, calls } = arrange([new Response("down", { status }), json(DATA)]);
      expect(await read()).toEqual({ ok: true, data: DATA });
      expect(calls).toHaveLength(2);
    }
  });

  it("retries a network failure and a 408/429 answer once", async () => {
    for (const first of [new Error("connect ECONNREFUSED"), new Response("slow", { status: 408 }), new Response("slow", { status: 429 })]) {
      vi.restoreAllMocks();
      const { read, calls } = arrange([first, json(DATA)]);
      expect(await read()).toEqual({ ok: true, data: DATA });
      expect(calls).toHaveLength(2);
    }
  });

  it("never retries a real 4xx: 400, 401, 403 and 404 come back after one read", async () => {
    for (const status of [400, 401, 403, 404]) {
      vi.restoreAllMocks();
      const { read, calls } = arrange([new Response("no", { status }), json(DATA)]);
      expect(await read()).toEqual({ ok: false, status });
      expect(calls).toHaveLength(1);
    }
  });

  it("never retries a 2xx that fails its schema or is not JSON", async () => {
    for (const body of [{ notOk: true }, "not json"] as const) {
      vi.restoreAllMocks();
      const response = typeof body === "string" ? new Response(body, { status: 200 }) : json(body);
      const { read, calls } = arrange([response, json(DATA)]);
      expect(await read()).toEqual({ ok: false, status: 200 });
      expect(calls).toHaveLength(1);
    }
  });

  it("gives up after the single retry and returns the second failure", async () => {
    const cases: Array<[Response | Error, Response | Error, { ok: false; status: number | null }]> = [
      [new Response("down", { status: 503 }), new Response("down", { status: 503 }), { ok: false, status: 503 }],
      [new Response("down", { status: 503 }), new Response("gone", { status: 404 }), { ok: false, status: 404 }],
      [timedOut(), timedOut(), { ok: false, status: null }],
      [timedOut(), new Error("reset"), { ok: false, status: null }],
      [new Response("down", { status: 500 }), json({ notOk: true }), { ok: false, status: 200 }],
    ];
    for (const [first, second, expected] of cases) {
      vi.restoreAllMocks();
      const { read, calls } = arrange([first, second]);
      expect(await read()).toEqual(expected);
      expect(calls).toHaveLength(2);
    }
  });

  it("never retries a non-5xx status that is not ok, such as 304", async () => {
    const { read, calls } = arrange([new Response(null, { status: 304 }), json(DATA)]);
    expect(await read()).toEqual({ ok: false, status: 304 });
    expect(calls).toHaveLength(1);
  });

  it("honours the caller's first and retry bounds", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { read } = arrange([timedOut(), json(DATA)]);
    expect(await read({ firstTimeoutMs: 1000, retryTimeoutMs: 4000 })).toEqual({ ok: true, data: DATA });
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([1000, 4000]);
  });
});
