// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMPANY_SEO_MAX_BYTES, companySeoDocumentSchema, companySeoMetadata, type CompanySeoDocument, type CompanySeoLookup } from "@shared/companySeo";
import type * as CompanySeoContracts from "@shared/companySeo";
import { COMPANY_SEO_BOOTSTRAP_ID, fetchCompanySeo, readCompanySeoBootstrap, useCompanySeo, useCompanySeoMetadata } from "./companySeo";
import { applySeo } from "./seo";
import { captureClientError } from "./sentry";

const feature = vi.hoisted(() => ({ enabled: true }));
vi.mock("@shared/companySeo", async importOriginal => {
  const actual = await importOriginal<typeof CompanySeoContracts>();
  return { ...actual, get COMPANY_SEO_ENABLED() { return feature.enabled; } };
});
vi.mock("./sentry", () => ({ captureClientError: vi.fn() }));
const NOW = Date.parse("2026-12-06T12:00:00.000Z");
const iso = (time: number) => new Date(time).toISOString();
const lookup: CompanySeoLookup = { version: 1, kind: "directory", slug: "cedar-labs" };
const worldwide: CompanySeoLookup = { version: 1, kind: "worldwide", domain: "cedar-labs.com" };
function ready(expires = NOW + 60_000): CompanySeoDocument {
  return companySeoDocumentSchema.parse({
    version: 1, state: "ready", identity: { kind: "directory", slug: "cedar-labs", domain: "cedar-labs.com" },
    canonicalPath: "/explore/cedar-labs", name: "Cedar Labs", officialWebsite: "https://cedar-labs.com/careers",
    jobs: [{ id: "role-1", sourceKey: "careers", title: "Platform engineer", locations: ["Remote"], level: 4,
      jobFunction: "Engineering", publishedAt: null, applyUrl: "https://cedar-labs.com/jobs/role-1" }],
    sources: [{ key: "careers", provider: "greenhouse", boardUrl: "https://boards.cedar-ats.com/cedar-labs", checkedAt: iso(NOW - 1000) }],
    checkedAt: iso(NOW - 1000), total: 1, truncated: false, generatedAt: iso(NOW), validUntil: iso(expires),
    digest: "a".repeat(64), indexable: true, presence: "unknown",
  });
}
function notFound(): CompanySeoDocument {
  return companySeoDocumentSchema.parse({ version: 1, state: "not_found", generatedAt: iso(NOW), validUntil: iso(NOW + 60_000), digest: "b".repeat(64), indexable: false });
}
function unavailable(): CompanySeoDocument {
  return companySeoDocumentSchema.parse({ ...ready(), state: "unavailable", jobs: [], sources: [], checkedAt: null, total: null, truncated: false, indexable: false });
}
function bootstrap(value: object | string) {
  const script = document.createElement("script");
  script.id = COMPANY_SEO_BOOTSTRAP_ID;
  script.type = "application/json";
  script.textContent = typeof value === "string" ? value : JSON.stringify(value);
  document.body.append(script);
  return script;
}
function response(value: object | string, status = 200, type = "application/json", headers: Record<string, string> = {}) {
  return new Response(typeof value === "string" ? value : JSON.stringify(value), { status, headers: { "content-type": type, ...headers } });
}
type RequestFailure = Error & { status?: number; retryAfterSeconds?: number };
function failed(promise: Promise<unknown>): Promise<RequestFailure> {
  return promise.then(() => { throw new Error("expected the request to fail"); }, (reason: unknown) => reason as RequestFailure);
}
function provider() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return { client, wrapper: ({ children }: PropsWithChildren) => createElement(QueryClientProvider, { client }, children) };
}
const clients: QueryClient[] = [];
function mount(lookupValue = lookup) {
  const setup = provider();
  clients.push(setup.client);
  return { ...setup, ...renderHook(({ target }) => useCompanySeo(target), { wrapper: setup.wrapper, initialProps: { target: lookupValue } }) };
}
beforeEach(() => {
  feature.enabled = true;
  vi.mocked(captureClientError).mockClear();
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  history.replaceState(null, "", "/explore/cedar-labs");
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

describe("company public bootstrap boundary", () => {
  it("accepts only the exact current directory or worldwide identity", () => {
    bootstrap(ready());
    expect(readCompanySeoBootstrap(lookup)?.state).toBe("ready");
    expect(readCompanySeoBootstrap({ version: 1, kind: "directory", slug: "other-labs" })).toBeUndefined();
    expect(readCompanySeoBootstrap(worldwide)).toBeUndefined();
    document.getElementById(COMPANY_SEO_BOOTSTRAP_ID)?.remove();
    bootstrap({ ...ready(), identity: { kind: "worldwide", domain: worldwide.domain }, canonicalPath: "/companies/cedar-labs.com" });
    expect(readCompanySeoBootstrap(worldwide)?.state).toBe("ready");
    expect(readCompanySeoBootstrap({ ...worldwide, domain: "other-labs.com" })).toBeUndefined();
  });
  it("rechecks expiry at each supplied clock and rejects future generation", () => {
    bootstrap(ready());
    expect(readCompanySeoBootstrap(lookup, NOW + 59_999)?.state).toBe("ready");
    expect(readCompanySeoBootstrap(lookup, NOW + 60_000)).toBeUndefined();
    expect(readCompanySeoBootstrap(lookup, NOW - 1)).toBeUndefined();
  });
  it.each(["{", "<script>private</script>", " ".repeat(COMPANY_SEO_MAX_BYTES + 1)])("ignores malformed or oversized JSON", value => {
    bootstrap(value);
    expect(readCompanySeoBootstrap(lookup)).toBeUndefined();
  });
  it("bounds UTF-8 bytes, rejects private fields and non-JSON scripts", () => {
    const script = bootstrap(" ".repeat(10) + "é".repeat(COMPANY_SEO_MAX_BYTES / 2));
    expect(readCompanySeoBootstrap(lookup)).toBeUndefined();
    script.textContent = JSON.stringify({ ...ready(), wallet: "private sentinel" });
    expect(readCompanySeoBootstrap(lookup)).toBeUndefined();
    script.textContent = JSON.stringify(ready());
    script.type = "application/ld+json";
    expect(readCompanySeoBootstrap(lookup)).toBeUndefined();
  });
  it("binds identity-free not-found bootstrap to the actual route", () => {
    bootstrap(notFound());
    expect(readCompanySeoBootstrap(lookup)?.state).toBe("not_found");
    expect(readCompanySeoBootstrap(worldwide)).toBeUndefined();
  });
  it("does no script read or fetch when disabled, including hook refetch", async () => {
    feature.enabled = false;
    const read = vi.spyOn(document, "getElementById");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(readCompanySeoBootstrap(lookup)).toBeUndefined();
    expect(await fetchCompanySeo(lookup)).toEqual({ document: undefined, redirectPath: null });
    const view = mount();
    act(() => view.result.current.refetch());
    expect(view.result.current.document).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(captureClientError).not.toHaveBeenCalled();
  });
});

describe("public company fetch", () => {
  it("uses the public endpoint without credentials or cache and passes cancellation", async () => {
    const fetch = vi.fn().mockResolvedValue(response(ready()));
    vi.stubGlobal("fetch", fetch);
    const signal = new AbortController().signal;
    expect((await fetchCompanySeo(lookup, signal)).document?.state).toBe("ready");
    expect(fetch).toHaveBeenCalledWith("/api/company-seo/directory/cedar-labs", {
      credentials: "omit", cache: "no-store", signal, headers: { Accept: "application/json" },
    });
  });
  it("keeps 404 and 503 distinct from healthy empty", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(response(notFound(), 404)).mockResolvedValueOnce(response(unavailable(), 503)));
    expect((await fetchCompanySeo(lookup)).document?.state).toBe("not_found");
    expect(captureClientError).not.toHaveBeenCalled();
    expect((await fetchCompanySeo(lookup)).document?.state).toBe("unavailable");
    expect(captureClientError).toHaveBeenCalledExactlyOnceWith(new Error("Company information could not be refreshed. Please try again."), { source: "company-seo", status: 503 });
  });
  // COMPANY-seo-503-sentence: the bare-503 server sentence was thrown inside the try and replaced by PUBLIC_ERROR in
  // the catch, and the Retry-After wait the server sent with it was never read.
  it("surfaces the server's sentence and wait on a bare 503", async () => {
    const sentence = "Company pages are unavailable right now. Try again in a minute.";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({ error: sentence }, 503, "application/json", { "retry-after": "60" })));
    const error = await failed(fetchCompanySeo(lookup));
    expect(error.message).toBe(sentence);
    expect(error.status).toBe(503);
    expect(error.retryAfterSeconds).toBe(60);
    expect(captureClientError).toHaveBeenCalledExactlyOnceWith(new Error("Company information could not be refreshed. Please try again."), { source: "company-seo", status: 503 });
  });
  it("reads an HTTP-date Retry-After and bounds a wait to 24 hours", async () => {
    const sentence = "Company pages are unavailable right now. Try again in a minute.";
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(response({ error: sentence }, 503, "application/json", { "retry-after": new Date(NOW + 60_000).toUTCString() }))
      .mockResolvedValueOnce(response({ error: sentence }, 503, "application/json", { "retry-after": "999999999" }))
      .mockResolvedValueOnce(response({ error: sentence }, 503, "application/json", { "retry-after": "soon" })));
    expect((await failed(fetchCompanySeo(lookup))).retryAfterSeconds).toBe(60);
    expect((await failed(fetchCompanySeo(lookup))).retryAfterSeconds).toBe(86_400);
    expect((await failed(fetchCompanySeo(lookup))).retryAfterSeconds).toBeUndefined();
  });
  it("falls back to PUBLIC_ERROR on an unreadable or empty 503 body while still exposing the wait", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(response("", 503, "application/json", { "retry-after": "60" }))
      .mockResolvedValueOnce(response("{not json", 503, "application/json", { "retry-after": "60" })));
    const empty = await failed(fetchCompanySeo(lookup));
    expect(empty.message).toBe("Company information could not be refreshed. Please try again.");
    expect(empty.retryAfterSeconds).toBe(60);
    const malformed = await failed(fetchCompanySeo(lookup));
    expect(malformed.message).toBe("Company information could not be refreshed. Please try again.");
    expect(malformed.retryAfterSeconds).toBe(60);
  });
  it("keeps PUBLIC_ERROR and no wait for a non-503 failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({ error: "Internal provider detail" }, 502, "application/json", { "retry-after": "60" })));
    const error = await failed(fetchCompanySeo(lookup));
    expect(error.message).toBe("Company information could not be refreshed. Please try again.");
    expect(error.retryAfterSeconds).toBeUndefined();
  });
  // COMPANY-seo-thin-page: 200 with state "unavailable" is the thin page the directory door answers now, so that pair
  // is legal and pinned below. Every other mismatched pair is still refused, and the state is what tells a thin page
  // from a real one, never the status.
  it.each([404, 503, 500])("rejects a ready body under inconsistent HTTP %s", async status => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(ready(), status)));
    await expect(fetchCompanySeo(lookup)).rejects.toThrow("Company information could not be refreshed.");
  });
  it("accepts 200 with state unavailable, the thin page for a company we know", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(unavailable(), 200)));
    const result = await fetchCompanySeo(lookup);
    expect(result.document?.state).toBe("unavailable");
  });
  it.each([
    () => response("<html>private server detail</html>", 200, "text/html"),
    () => response("{private server detail"),
    () => response({ ...ready(), userId: "private server detail" }),
    () => response(" ".repeat(COMPANY_SEO_MAX_BYTES + 1)),
  ])("rejects HTML, malformed, private or oversized payload without exposing details", async makeResponse => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(makeResponse()));
    await expect(fetchCompanySeo(lookup)).rejects.toThrow(/^Company information could not be refreshed\. Please try again\.$/);
    expect(captureClientError).toHaveBeenCalledExactlyOnceWith(new Error("Company information could not be refreshed. Please try again."), { source: "company-seo", status: 200 });
  });
  it("rejects a different company's valid document", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(ready())));
    await expect(fetchCompanySeo({ version: 1, kind: "directory", slug: "other-labs" })).rejects.toThrow("could not be refreshed");
  });
  it("accepts same-origin canonical 308 and rebuilds only strict action context", async () => {
    history.replaceState(null, "", "/companies/cedar-labs.com?open=1&post=88&returnUrl=https://attacker.com&job=https://cedar-labs.com/job");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 308, headers: { location: "/explore/cedar-labs" } })));
    expect(await fetchCompanySeo(worldwide)).toEqual({ document: undefined, redirectPath: "/explore/cedar-labs?open=1&post=88" });
  });
  it("accepts a browser-followed canonical directory redirect without parsing its HTML", async () => {
    const followed = response("<html>directory page</html>", 200, "text/html");
    Object.defineProperties(followed, { redirected: { value: true }, url: { value: `${location.origin}/explore/cedar-labs` } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(followed));
    expect((await fetchCompanySeo(worldwide)).redirectPath).toBe("/explore/cedar-labs");
  });
  it.each(["https://attacker.com/explore/cedar-labs", "/sign-in", "/explore/cedar-labs?returnUrl=bad", "/explore/cedar-labs#bad", "/explore/%2fprivate", "/explore/cedar-labs/"])("rejects noncanonical redirect %s", async target => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 308, headers: { location: target } })));
    await expect(fetchCompanySeo(worldwide)).rejects.toThrow("could not be refreshed");
  });
  it.each(["?post=01", "?open=0", "?open=1&open=1", "?post=88&post=99"])("rejects malformed redirect action context %s", async search => {
    history.replaceState(null, "", `/companies/cedar-labs.com${search}`);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 308, headers: { location: "/explore/cedar-labs" } })));
    await expect(fetchCompanySeo(worldwide)).rejects.toThrow("could not be refreshed");
  });
  it("preserves the abort rejection rather than server details", async () => {
    const controller = new AbortController();
    controller.abort();
    const aborted = new DOMException("Aborted", "AbortError");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(aborted));
    await expect(fetchCompanySeo(lookup, controller.signal)).rejects.toBe(aborted);
    expect(captureClientError).not.toHaveBeenCalled();
  });
  it("reports a network failure using only a fixed public error and source", async () => {
    history.replaceState(null, "", "/companies/cedar-labs.com?token=private-sentinel");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("private-sentinel https://cedar-labs.com?token=secret")));
    await expect(fetchCompanySeo(worldwide)).rejects.toThrow("Company information could not be refreshed.");
    expect(captureClientError).toHaveBeenCalledExactlyOnceWith(new Error("Company information could not be refreshed. Please try again."), { source: "company-seo" });
  });
});

describe("company query lifecycle", () => {
  it("shows matching bootstrap immediately while revalidating on mount", async () => {
    bootstrap(ready());
    const fetch = vi.fn().mockResolvedValue(response(unavailable(), 503));
    vi.stubGlobal("fetch", fetch);
    const view = mount();
    expect(view.result.current.document?.state).toBe("ready");
    expect(view.result.current.isPending).toBe(false);
    expect(document.getElementById(COMPANY_SEO_BOOTSTRAP_ID)).toBeNull();
    await waitFor(() => expect(view.result.current.document?.state).toBe("unavailable"));
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("carries the server's bare-503 sentence and wait in the query error state", async () => {
    const sentence = "Company pages are unavailable right now. Try again in a minute.";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({ error: sentence }, 503, "application/json", { "retry-after": "60" })));
    const view = mount();
    await waitFor(() => expect(view.result.current.isError).toBe(true));
    expect(view.result.current.error?.message).toBe(sentence);
    expect((view.result.current.error as RequestFailure).retryAfterSeconds).toBe(60);
  });
  it.each(["empty", "not_found", "unavailable"] as const)("an older successful %s response permanently replaces ready bootstrap", async state => {
    bootstrap(ready());
    const data = state === "not_found" ? notFound() : state === "unavailable" ? unavailable()
      : { ...ready(), state: "empty", jobs: [], total: 0, indexable: false };
    const document = companySeoDocumentSchema.parse({ ...data, generatedAt: iso(NOW - 500), validUntil: iso(NOW + 1000) });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(document, state === "not_found" ? 404 : state === "unavailable" ? 503 : 200)));
    const view = mount();
    expect(view.result.current.document?.state).toBe("ready");
    await waitFor(() => expect(view.result.current.document?.state).toBe(state));
    vi.mocked(Date.now).mockReturnValue(NOW + 1001);
    view.rerender({ target: lookup });
    expect(view.result.current.document).toBeUndefined();
  });

  it("an authoritative directory redirect drops ready bootstrap immediately", async () => {
    bootstrap(ready());
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 308, headers: { location: "/explore/cedar-labs" } })));
    const view = mount();
    await waitFor(() => expect(view.result.current.redirectPath).toBe("/explore/cedar-labs"));
    expect(view.result.current.document).toBeUndefined();
  });
  it("cannot bleed data across company changes or reuse the consumed bootstrap on return", async () => {
    bootstrap(ready());
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => new Promise<Response>(() => {})));
    const view = mount();
    expect(view.result.current.document?.state).toBe("ready");
    view.rerender({ target: { version: 1, kind: "directory", slug: "other-labs" } });
    expect(view.result.current.document).toBeUndefined();
    view.client.removeQueries({ queryKey: ["company-seo", "directory", "cedar-labs"] });
    view.rerender({ target: lookup });
    expect(view.result.current.document).toBeUndefined();
  });
  it("suppresses already-expired query cache immediately when mounting offline", () => {
    const doc = ready(NOW + 1000);
    vi.mocked(Date.now).mockReturnValue(NOW + 1001);
    onlineManager.setOnline(false);
    const setup = provider();
    clients.push(setup.client);
    setup.client.setQueryData(["company-seo", "directory", "cedar-labs"], { document: doc, redirectPath: null });
    const view = renderHook(() => useCompanySeo(lookup), { wrapper: setup.wrapper });
    expect(view.result.current.document).toBeUndefined();
    expect(view.result.current.isError).toBe(true);
    expect(captureClientError).not.toHaveBeenCalled();
  });

  it("aborts its active public request on unmount", () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal("fetch", vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>(() => {});
    }));
    const view = mount();
    expect(signals[0]?.aborted).toBe(false);
    view.unmount();
    expect(signals[0]?.aborted).toBe(true);
  });

  it.each(["error", "offline"])("actively expires cached jobs and indexing while refresh is %s", async mode => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.spyOn(Date, "now").mockRestore();
    bootstrap(ready(NOW + 1000));
    const fetch = vi.fn().mockRejectedValue(new Error("private provider detail"));
    vi.stubGlobal("fetch", fetch);
    const view = mount();
    expect(view.result.current.document?.state).toBe("ready");
    if (mode === "offline") onlineManager.setOnline(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(1001); });
    expect(view.result.current.document).toBeUndefined();
    expect(view.result.current.isError).toBe(true);
    expect(view.result.current.error?.message).not.toContain("private provider detail");
    if (mode === "error") expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe("company metadata lifecycle", () => {
  it("applies shared metadata before paint and survives a generic same-route loader", () => {
    const doc = ready();
    const view = renderHook(() => useCompanySeoMetadata(doc, "/explore/cedar-labs"));
    const metadata = companySeoMetadata(doc, NOW);
    expect(document.title).toBe(metadata.title);
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe(metadata.robots);
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(metadata.canonicalUrl);
    applySeo({ title: "Loading", path: "/explore/cedar-labs" });
    expect(document.title).toBe(metadata.title);
    view.unmount();
    expect(document.querySelector('link[rel="canonical"]')).toBeNull();
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
  });
  it("expires indexability without a successful response", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.spyOn(Date, "now").mockRestore();
    const doc = ready(NOW + 1000);
    renderHook(() => useCompanySeoMetadata(doc, "/explore/cedar-labs"));
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("index,follow");
    await act(async () => { await vi.advanceTimersByTimeAsync(1001); });
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,follow");
    expect(document.querySelector('link[rel="canonical"]')).toBeNull();
  });
  it("keeps ordinary page metadata when company cleanup runs after navigation", () => {
    bootstrap(ready());
    const view = renderHook(() => useCompanySeoMetadata(ready(), "/explore/cedar-labs"));
    applySeo({ title: "Browse jobs", description: "Published roles", path: "/jobs", jsonLd: { "@type": "ItemList" } });
    view.unmount();
    expect(document.title).toBe("Browse jobs · skipwait.me");
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://skipwait.me/jobs");
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
    expect(document.getElementById("route-jsonld")?.textContent).toContain("ItemList");
    expect(document.getElementById(COMPANY_SEO_BOOTSTRAP_ID)).toBeNull();
  });
  it("noindexes not-found without a canonical and leaves feature-off metadata untouched", () => {
    const view = renderHook(() => useCompanySeoMetadata(notFound(), "/explore/cedar-labs"));
    expect(document.querySelector('link[rel="canonical"]')).toBeNull();
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,follow");
    view.unmount();
    feature.enabled = false;
    applySeo({ title: "Original company", path: "/explore/cedar-labs" });
    renderHook(() => useCompanySeoMetadata(ready(), "/explore/cedar-labs"));
    expect(document.title).toBe("Original company · skipwait.me");
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
  });
});
