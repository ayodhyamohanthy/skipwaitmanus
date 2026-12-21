import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const captureClientError = vi.hoisted(() => vi.fn());
vi.mock("./sentry", () => ({ captureClientError }));

import { reportQueryCacheError, resetApiFetchReportsForTests } from "./apiFetch";
import { searchRequest, SEARCH_OFFLINE_ERROR, SEARCH_SERVER_ERROR } from "./searchRequest";

const schema = z.object({ count: z.number() }).strict();
const fetchMock = vi.fn<typeof fetch>();
const response = (status: number, body: string = '{"count":1}') => new Response(body, { status });
const invalid = () => new Error("Invalid search");
const request = (signal?: AbortSignal) => searchRequest("/api/search", new URLSearchParams({ q: "private@example.com", loc: "Private place" }), schema, { invalidError: invalid, signal });

beforeEach(() => {
  vi.useFakeTimers();
  captureClientError.mockReset();
  resetApiFetchReportsForTests();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("navigator", { onLine: true });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("bounded search recovery (D-499)", () => {
  it.each(["5xx", "network"])("retries %s once at 1 second without an interim report or failure", async kind => {
    if (kind === "5xx") fetchMock.mockResolvedValueOnce(response(503));
    else fetchMock.mockRejectedValueOnce(new TypeError("private transport details"));
    fetchMock.mockResolvedValueOnce(response(200));
    const pending = request();
    let settled = false;
    void pending.then(() => { settled = true; }, () => { settled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(settled).toBe(false);
    expect(captureClientError).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toEqual({ count: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]).toEqual(fetchMock.mock.calls[1]);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: "same-origin" });
    expect(captureClientError).not.toHaveBeenCalled();
  });

  it.each([true, false])("reports a terminal 5xx once through the real query cache (online %s)", async onLine => {
    vi.stubGlobal("navigator", { onLine });
    fetchMock.mockImplementation(async () => response(503, '{"error":"private server details"}'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: "always" } } });
    client.getQueryCache().subscribe(event => {
      if (event.type === "updated" && event.action.type === "error") reportQueryCacheError(event.query.state.error, "query");
    });
    const failed = client.fetchQuery({ queryKey: ["terminal-search"], queryFn: () => request() }).catch((error: Error) => error);
    await vi.advanceTimersByTimeAsync(999);
    expect(captureClientError).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const error = await failed;
    expect(error).toBeInstanceOf(Error);
    expect(error).toHaveProperty("message", SEARCH_SERVER_ERROR);
    expect(error).toHaveProperty("status", 503);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(captureClientError).toHaveBeenCalledTimes(1);
    expect(captureClientError).toHaveBeenCalledWith(error, { source: "search-request", route: "/api/search", kind: "server", status: 503 });
    reportQueryCacheError(error, "query");
    expect(captureClientError).toHaveBeenCalledTimes(1);
    const telemetry = JSON.stringify(captureClientError.mock.calls);
    for (const privateText of ["private@example.com", "Private place", "private server details", "?", "q="]) expect(telemetry).not.toContain(privateText);
    client.clear();
  });

  it.each([true, false])("uses connection copy only for a terminal fetch throw while offline (online %s)", async onLine => {
    vi.stubGlobal("navigator", { onLine });
    fetchMock.mockRejectedValue(new TypeError("private transport details"));
    const failed = request().catch((error: Error) => error);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await failed).toHaveProperty("message", onLine ? SEARCH_SERVER_ERROR : SEARCH_OFFLINE_ERROR);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(captureClientError).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(captureClientError.mock.calls)).not.toContain("private transport details");
  });

  it.each([400, 401, 403, 404, 429])("does not retry or report HTTP %s", async status => {
    fetchMock.mockResolvedValue(response(status));
    const error = await request().catch((failure: Error) => failure);
    expect(error).toBeInstanceOf(Error);
    expect(error).toHaveProperty("status", status);
    if (status === 400) expect(error).toHaveProperty("message", "Invalid search");
    reportQueryCacheError(error, "query");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(captureClientError).not.toHaveBeenCalled();
  });

  it.each(['{"count":"invalid"}', '<html>private upstream response</html>'])("does not retry a malformed successful response", async body => {
    fetchMock.mockResolvedValue(response(200, body));
    const error = await request().catch((failure: Error) => failure);
    expect(error).toHaveProperty("message", SEARCH_SERVER_ERROR);
    reportQueryCacheError(error, "query");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(captureClientError).toHaveBeenCalledTimes(1);
    expect(captureClientError).toHaveBeenCalledWith(error, { source: "search-request", route: "/api/search", kind: "invalid-response", status: 200 });
  });

  it("preserves a fetch AbortError without retrying or reporting it", async () => {
    const aborted = new DOMException("Cancelled", "AbortError");
    fetchMock.mockRejectedValue(aborted);
    await expect(request()).rejects.toBe(aborted);
    reportQueryCacheError(aborted, "query");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(captureClientError).not.toHaveBeenCalled();
  });

  it("cancels the retry delay when the caller aborts", async () => {
    fetchMock.mockResolvedValue(response(502));
    const controller = new AbortController();
    const aborted = new DOMException("Cancelled", "AbortError");
    const failed = request(controller.signal).catch((error: Error) => error);
    await vi.advanceTimersByTimeAsync(999);
    controller.abort(aborted);
    expect(await failed).toBe(aborted);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(captureClientError).not.toHaveBeenCalled();
  });

  it("does not start an already-aborted request", async () => {
    const controller = new AbortController();
    const aborted = new DOMException("Cancelled", "AbortError");
    controller.abort(aborted);
    await expect(request(controller.signal)).rejects.toBe(aborted);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(captureClientError).not.toHaveBeenCalled();
  });

  it("reports each terminal search separately even when its fixed message is the same", async () => {
    fetchMock.mockImplementation(async () => response(500));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const failed = request().catch((error: Error) => error);
      await vi.advanceTimersByTimeAsync(1_000);
      reportQueryCacheError(await failed, "query");
    }
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(captureClientError).toHaveBeenCalledTimes(2);
  });
});
