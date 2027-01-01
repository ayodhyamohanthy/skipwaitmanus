import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => [] as Array<{ error: unknown; context?: Record<string, unknown> }>);
vi.mock("./sentry", () => ({
  captureClientError: (error: unknown, context?: Record<string, unknown>) => { captured.push({ error, context }); },
}));

import { apiFetch, apiRouteTemplate, installValidatingRetry, reportQueryCacheError, resetApiFetchReportsForTests } from "./apiFetch";
import { POOL_BUSY_MESSAGE } from "../../../shared/poolBusy";
import { isApiErrorReported, markApiErrorReported } from "./apiResponse";

const fetchMock = vi.fn();

function reportText(): string {
  return JSON.stringify(captured.map(entry => ({
    message: entry.error instanceof Error ? entry.error.message : String(entry.error),
    context: entry.context,
  })));
}

describe("apiFetch (REL-client-capture)", () => {
  beforeEach(() => {
    captured.length = 0;
    resetApiFetchReportsForTests();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("reports a 503 once per route per page load", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: "down" }), { status: 503, headers: { "content-type": "application/json" } }));
    await apiFetch("/api/auth/otp/send", { method: "POST" });
    await apiFetch("/api/auth/otp/send", { method: "POST" });
    expect(captured).toHaveLength(1);
    expect(captured[0].context).toMatchObject({ source: "api-fetch", kind: "api_5xx", status: 503, route: "/api/auth/otp/send", method: "POST" });
  });

  it("reports an HTML body where JSON was expected once", async () => {
    fetchMock.mockImplementation(async () => new Response("<!DOCTYPE html><html></html>", { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }));
    await apiFetch("/api/work-email/otp/verify", { method: "POST" });
    await apiFetch("/api/work-email/otp/verify", { method: "POST" });
    expect(captured).toHaveLength(1);
    expect(captured[0].context).toMatchObject({ kind: "api_html_response", status: 200, route: "/api/work-email/otp/verify" });
  });

  it("reports a network failure once and rethrows the same error", async () => {
    const failure = new TypeError("Failed to fetch");
    fetchMock.mockRejectedValue(failure);
    await expect(apiFetch("/api/chargebee/subscription-recovery", { method: "POST" })).rejects.toBe(failure);
    await expect(apiFetch("/api/chargebee/subscription-recovery", { method: "POST" })).rejects.toBe(failure);
    expect(captured).toHaveLength(1);
    expect(captured[0].context).toMatchObject({ kind: "api_network_error" });
  });

  it("does not report a user abort", async () => {
    const abort = new DOMException("The operation was aborted.", "AbortError");
    fetchMock.mockRejectedValue(abort);
    await expect(apiFetch("/api/auth/otp/send")).rejects.toBe(abort);
    expect(captured).toHaveLength(0);
  });

  it("returns exactly the response fetch returned and passes the arguments through unchanged", async () => {
    const response = new Response(JSON.stringify({ sent: true }), { status: 200, headers: { "content-type": "application/json" } });
    fetchMock.mockResolvedValue(response);
    const init: RequestInit = { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "a@b.co" }) };
    const result = await apiFetch("/api/auth/otp/send", init);
    expect(result).toBe(response);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]).toEqual(["/api/auth/otp/send", init]);
    expect(fetchMock.mock.calls[0][1]).toBe(init);
    await expect(result.json()).resolves.toEqual({ sent: true });
    expect(captured).toHaveLength(0);
  });

  it("keeps the call arity when no init is given", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    await apiFetch("/api/health");
    expect(fetchMock.mock.calls[0]).toEqual(["/api/health"]);
  });

  it("leaves the body of a reported response unread for the caller", async () => {
    const response = new Response("<html>gateway</html>", { status: 502, headers: { "content-type": "text/html" } });
    fetchMock.mockResolvedValue(response);
    const result = await apiFetch("/api/auth/otp/send");
    expect(result).toBe(response);
    expect(result.bodyUsed).toBe(false);
    await expect(result.text()).resolves.toBe("<html>gateway</html>");
    expect(captured).toHaveLength(1);
  });

  it("returns a test double without headers untouched and never throws from inspection", async () => {
    const double = { ok: false, json: async () => ({ error: "x" }) };
    fetchMock.mockResolvedValue(double);
    await expect(apiFetch("/api/auth/otp/send")).resolves.toBe(double);
    expect(captured).toHaveLength(0);
  });

  it("does not report a 400, 401, 404 or 429", async () => {
    for (const status of [400, 401, 404, 429]) {
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "no" }), { status, headers: { "content-type": "application/json" } }));
      await apiFetch(`/api/route-${status}`);
    }
    expect(captured).toHaveLength(0);
  });

  it("tags reports with a route template that carries no token, id or query", async () => {
    const token = "Zx81_qL0-aB3cD4eF5gH6";
    fetchMock.mockResolvedValue(new Response("oops", { status: 500 }));
    await apiFetch(`/api/referrer-review-links/${token}?email=someone%40example.com&code=123456`);
    await apiFetch(new URL("https://skipwait.me/api/requests/48213/withdraw?x=1"));
    expect(captured).toHaveLength(2);
    // The packet's rule is literal: any 16+ character [A-Za-z0-9_-] segment becomes :id,
    // route words included, so this tag is lossy by design and can never keep a token.
    expect(captured[0].context?.route).toBe("/api/:id/:id");
    expect(captured[1].context?.route).toBe("/api/requests/:id/withdraw");
    const text = reportText();
    for (const secret of [token, "48213", "someone", "example.com", "123456", "?"]) expect(text).not.toContain(secret);
  });

  it("templates paths with the packet's rule", () => {
    expect(apiRouteTemplate("/api/auth/otp/send")).toBe("/api/auth/otp/send");
    expect(apiRouteTemplate("/api/thing/12/sub/abcdefghijklmnop")).toBe("/api/thing/:id/sub/:id");
    expect(apiRouteTemplate("/api/thing/abcdefghijklmno")).toBe("/api/thing/abcdefghijklmno");
    expect(apiRouteTemplate("https://skipwait.me/api/x/99?y=2#z")).toBe("/api/x/:id");
  });
});

describe("reportQueryCacheError (REL-client-capture, main.tsx handlers)", () => {
  beforeEach(() => { captured.length = 0; resetApiFetchReportsForTests(); });

  it("reports the HTML-instead-of-JSON parse error as api_html_response instead of dropping it", () => {
    reportQueryCacheError(new SyntaxError("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON"), "query");
    expect(captured).toHaveLength(1);
    expect((captured[0].error as Error).message).toBe("api_html_response");
    expect(captured[0].context).toMatchObject({ source: "react-query", kind: "api_html_response" });
    expect(reportText()).not.toContain("DOCTYPE");
  });

  it("reports a 5xx or untyped error from a query or mutation", () => {
    const serverError = Object.assign(new Error("Internal server error"), { data: { httpStatus: 500 } });
    reportQueryCacheError(serverError, "mutation");
    reportQueryCacheError(new Error("boom"), "query");
    expect(captured.map(entry => entry.error)).toEqual([serverError, expect.any(Error)]);
    expect(captured[0].context).toMatchObject({ source: "react-mutation" });
  });

  it("does not report a 4xx", () => {
    reportQueryCacheError(Object.assign(new Error("Please login (10001)"), { data: { httpStatus: 401 } }), "query");
    reportQueryCacheError(Object.assign(new Error("Not found"), { data: { httpStatus: 404 } }), "mutation");
    reportQueryCacheError(Object.assign(new Error("Bad request"), { status: 400 }), "query");
    expect(captured).toHaveLength(0);
  });

  it("skips an error whose owning request already reported it without dropping other failures", () => {
    const error = Object.assign(new Error("Search hit a problem on our side."), { status: 503 });
    expect(markApiErrorReported(error)).toBe(error);
    expect(isApiErrorReported(error)).toBe(true);
    expect(isApiErrorReported(new Error(error.message))).toBe(false);
    expect(isApiErrorReported(null)).toBe(false);
    reportQueryCacheError(error, "query");
    reportQueryCacheError(error, "mutation");
    expect(captured).toHaveLength(0);
    reportQueryCacheError(new Error("another failure"), "query");
    expect(captured).toHaveLength(1);
  });

  it("does not report caller cancellation", () => {
    reportQueryCacheError(new DOMException("Cancelled", "AbortError"), "query");
    expect(captured).toHaveLength(0);
  });

  it("reports the same failure at most once per page load", () => {
    const error = Object.assign(new Error("Internal server error"), { data: { httpStatus: 500 } });
    reportQueryCacheError(error, "query");
    reportQueryCacheError(error, "query");
    reportQueryCacheError(new SyntaxError("Unexpected token '<'"), "query");
    reportQueryCacheError(new SyntaxError("Unexpected token '<'"), "mutation");
    expect(captured).toHaveLength(2);
  });
});

// DEPLOY-validating-503-retry (29 Dec 2026): the gate that answers 503 state:"validating" sits in front of the routes,
// so that request never reached a handler and can be sent again. These pin the retry to that one answer, once, with
// the caller's own init.
describe("apiFetch retries the API's own still-validating answer once", () => {
  const validating = (retryAfter = "0") => new Response(JSON.stringify({ ok: false, state: "validating", service: "skipwait-api" }), { status: 503, headers: { "content-type": "application/json", "retry-after": retryAfter } });

  beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("retries a 503 whose body says validating, and returns the answer to the retry", async () => {
    const ok = new Response(JSON.stringify({ saved: true }), { status: 200, headers: { "content-type": "application/json" } });
    fetchMock.mockResolvedValueOnce(validating()).mockResolvedValueOnce(ok);
    const result = await apiFetch("/api/work-email/otp/verify", { method: "POST", body: JSON.stringify({ code: "123456" }) });
    expect(result).toBe(ok);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry any other 503", async () => {
    const down = new Response(JSON.stringify({ error: "down" }), { status: 503, headers: { "content-type": "application/json" } });
    fetchMock.mockResolvedValue(down);
    const result = await apiFetch("/api/work-email/otp/verify", { method: "POST" });
    expect(result).toBe(down);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries once and no more", async () => {
    fetchMock.mockResolvedValue(validating());
    const result = await apiFetch("/api/work-email/otp/verify", { method: "POST" });
    expect(result.status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("passes the caller's own init through on the retry, so an idempotency key travels with both attempts", async () => {
    const init: RequestInit = { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": "ask-7f3c" }, body: JSON.stringify({ ask: 1 }) };
    fetchMock.mockResolvedValueOnce(validating()).mockResolvedValueOnce(new Response("{}", { status: 200 }));
    await apiFetch("/api/asks", init);
    expect(fetchMock.mock.calls[0][1]).toBe(init);
    expect(fetchMock.mock.calls[1][1]).toBe(init);
    expect((fetchMock.mock.calls[1][1] as RequestInit).headers).toEqual({ "Content-Type": "application/json", "Idempotency-Key": "ask-7f3c" });
  });

  it("does not retry a body it cannot send twice", async () => {
    const stream = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode("x")); controller.close(); } });
    fetchMock.mockResolvedValue(validating());
    const result = await apiFetch("/api/uploads", { method: "POST", body: stream as unknown as BodyInit });
    expect(result.status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// DEPLOY-validating-503-retry-every-call-site (1 Jan 2027): the retry used to reach only the call sites that import
// apiFetch. A form that posts with a bare fetch is the one that was lost, so the retry is installed on fetch itself.
describe("installValidatingRetry puts the retry in front of every fetch on the page", () => {
  const validating = (retryAfter = "0") => new Response(JSON.stringify({ ok: false, state: "validating", service: "skipwait-api" }), { status: 503, headers: { "content-type": "application/json", "retry-after": retryAfter } });

  beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("retries a plain form POST that never went through apiFetch, once", async () => {
    const ok = new Response(JSON.stringify({ saved: true }), { status: 200, headers: { "content-type": "application/json" } });
    fetchMock.mockResolvedValueOnce(validating()).mockResolvedValueOnce(ok);
    installValidatingRetry();
    const result = await fetch("/api/company-referrals/1/review", { method: "POST", body: new URLSearchParams({ decision: "save" }) });
    expect(result).toBe(ok);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry any other 503, and does not retry a body it cannot send twice", async () => {
    installValidatingRetry();
    const down = new Response(JSON.stringify({ error: "down" }), { status: 503, headers: { "content-type": "application/json" } });
    fetchMock.mockResolvedValue(down);
    expect((await fetch("/api/asks", { method: "POST", body: "{}" })).status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const stream = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode("x")); controller.close(); } });
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(validating());
    expect((await fetch("/api/uploads", { method: "POST", body: stream as unknown as BodyInit })).status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("installs once, so a second import cannot stack a second retry", async () => {
    installValidatingRetry();
    installValidatingRetry();
    fetchMock.mockResolvedValue(validating());
    await fetch("/api/asks", { method: "POST", body: "{}" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("leaves the retry to the wrapper when apiFetch is used, so the request is never sent three times", async () => {
    installValidatingRetry();
    fetchMock.mockResolvedValue(validating());
    const result = await apiFetch("/api/work-email/otp/verify", { method: "POST", body: "{}" });
    expect(result.status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

// POOL-queue-bound (1 Jan 2027): a refusal from the request pool answers 503 carrying the pool-busy sentence, before
// the handler runs, so the request can be sent again - and it must be, because otherwise a bound turns a slow success
// into a fast error the person reads. These pin the retry to that sentence, once, and leave every other 503 alone.
describe("a pool-busy 503 is retried once, and only that answer", () => {
  const busy = () => new Response(JSON.stringify({ error: POOL_BUSY_MESSAGE }), { status: 503, headers: { "content-type": "application/json", "retry-after": "1" } });

  beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("retries it and returns the retry's answer", async () => {
    const ok = new Response(JSON.stringify({ jobs: [] }), { status: 200, headers: { "content-type": "application/json" } });
    fetchMock.mockResolvedValueOnce(busy()).mockResolvedValueOnce(ok);
    const result = await apiFetch("/api/jobs/results?q=engineer");
    expect(result).toBe(ok);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries once and no more, so a refusal that persists is not hammered", async () => {
    fetchMock.mockResolvedValue(busy());
    expect((await apiFetch("/api/jobs/results?q=engineer")).status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("recognises the sentence inside a tRPC error envelope, not only a REST body", async () => {
    const envelope = () => new Response(JSON.stringify([{ error: { json: { message: POOL_BUSY_MESSAGE, code: -32603 } } }]), { status: 503, headers: { "content-type": "application/json" } });
    fetchMock.mockResolvedValueOnce(envelope()).mockResolvedValueOnce(new Response("{}", { status: 200 }));
    expect((await apiFetch("/api/trpc/companies.search")).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("leaves a 503 without that sentence alone, and a body it cannot send twice", async () => {
    const down = new Response(JSON.stringify({ error: "down" }), { status: 503, headers: { "content-type": "application/json" } });
    fetchMock.mockResolvedValue(down);
    expect((await apiFetch("/api/jobs/results")).status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const stream = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode("x")); controller.close(); } });
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(busy());
    expect((await apiFetch("/api/uploads", { method: "POST", body: stream as unknown as BodyInit })).status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// DEPLOY-validating-503-request-input (1 Jan 2027): the replayability check reads init.body, so a caller that passes
// a Request object slips past it and the second send throws "body already used". A copy has to be taken before the
// first send, and a Request whose body cannot be copied must not be retried at all.
describe("a Request passed as the fetch input is replayed by copy, never by re-sending the consumed one", () => {
  const validating = (retryAfter = "0") => new Response(JSON.stringify({ ok: false, state: "validating", service: "skipwait-api" }), { status: 503, headers: { "content-type": "application/json", "retry-after": retryAfter } });

  beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("retries a POST Request once, and the retry still carries the body", async () => {
    const ok = new Response(JSON.stringify({ saved: true }), { status: 200, headers: { "content-type": "application/json" } });
    fetchMock.mockResolvedValueOnce(validating()).mockResolvedValueOnce(ok);
    installValidatingRetry();
    const request = new Request("http://route.invalid/api/company-referrals/1/review", { method: "POST", body: JSON.stringify({ decision: "save" }), headers: { "content-type": "application/json" } });
    const result = await fetch(request);
    expect(result).toBe(ok);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retried = fetchMock.mock.calls[1][0] as Request;
    // A different Request object, with the same request on it - not the consumed original.
    expect(retried).not.toBe(request);
    expect(retried.method).toBe("POST");
    expect(retried.url).toBe(request.url);
    expect(await retried.text()).toBe(JSON.stringify({ decision: "save" }));
  });

  it("sends a Request whose body cannot be copied exactly once, and does not pretend to have retried", async () => {
    fetchMock.mockResolvedValue(validating());
    installValidatingRetry();
    const request = new Request("http://route.invalid/api/company-referrals/1/review", { method: "POST", body: "{}" });
    await request.text(); // the caller already read it, so clone() throws and the request cannot be sent twice
    const result = await fetch(request);
    expect(result.status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("replays a bodyless Request as itself, since there is nothing to consume", async () => {
    const ok = new Response("{}", { status: 200 });
    fetchMock.mockResolvedValueOnce(validating()).mockResolvedValueOnce(ok);
    installValidatingRetry();
    const request = new Request("http://route.invalid/api/referrer-search/aggregate");
    expect(await fetch(request)).toBe(ok);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe(request);
  });

  it("does the same in apiFetch when the page-wide wrapper is not installed", async () => {
    const ok = new Response("{}", { status: 200 });
    fetchMock.mockResolvedValueOnce(validating()).mockResolvedValueOnce(ok);
    const request = new Request("http://route.invalid/api/asks", { method: "POST", body: JSON.stringify({ ask: 1 }) });
    expect(await apiFetch(request)).toBe(ok);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).not.toBe(request);
    expect(await (fetchMock.mock.calls[1][0] as Request).text()).toBe(JSON.stringify({ ask: 1 }));
  });
});
