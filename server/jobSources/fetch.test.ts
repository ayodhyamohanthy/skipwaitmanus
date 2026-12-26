import { describe, expect, it, vi } from "vitest";

vi.mock("../jobLinkPreview", () => ({
  pinnedDispatcher: vi.fn(async () => {
    throw new Error("DNS pin refused: private address");
  }),
}));

import { fetchGuardedJson, fetchGuardedText, fetchGuardedJobBoardJson, fetchGuardedJobPostingJson, parseJobSourceEtag } from "./fetch";

const boardUrl = "https://boards-api.greenhouse.io/v1/boards/x/jobs?content=true";
const boardOptions = { allowedHost: "boards-api.greenhouse.io" };

describe("conditional board JSON reads", () => {
  it.each(['"strong:ABC\\\\opaque"', 'W/"weak-ABC"', '""', `"${"a".repeat(253)}"`, '"\u0080\u00ff"'])
  ("preserves one valid entity-tag byte for byte: %s", async etag => {
    expect(parseJobSourceEtag(etag)).toBe(etag);
    const fetchImpl = vi.fn(async () => new Response('{"jobs":[]}', { headers: { etag } }));
    const result = await fetchGuardedJobBoardJson(boardUrl, { ...boardOptions, etag, fetchImpl });
    expect(result).toMatchObject({ ok: true, notModified: false, etag, payload: { jobs: [] } });
    expect(fetchImpl).toHaveBeenCalledWith(boardUrl, expect.objectContaining({
      redirect: "manual", headers: { accept: "application/json", "user-agent": expect.any(String), "if-none-match": etag },
    }));
  });

  it.each([undefined, null, "", "*", '"one", "two"', 'w/"lowercase"', "bare", ' "padded"', '"has space"',
    '"quote"inside"', '"line\nfeed"', '"carriage\rreturn"', '"tab\there"', '"nul\u0000"', '"delete\u007f"', '"\u0100"', `"${"a".repeat(254)}"`])
  ("never forwards or persists an invalid validator: %s", async etag => {
    expect(parseJobSourceEtag(etag)).toBeNull();
    const response = new Response('{"jobs":[]}');
    const getHeader = response.headers.get.bind(response.headers);
    vi.spyOn(response.headers, "get").mockImplementation(name => name.toLowerCase() === "etag" ? etag ?? null : getHeader(name));
    const fetchImpl = vi.fn(async () => response);
    expect(await fetchGuardedJobBoardJson(boardUrl, { ...boardOptions, etag, fetchImpl }))
      .toMatchObject({ ok: true, notModified: false, etag: null });
    expect(fetchImpl).toHaveBeenCalledWith(boardUrl, expect.objectContaining({
      headers: { accept: "application/json", "user-agent": expect.any(String) },
    }));
  });

  it.each(['"trailing-newline"\n', 'W/"trailing-carriage-return"\r', '"trailing-crlf"\r\n'])
  ("rejects controls after an otherwise valid closing quote: %s", etag => {
    expect(parseJobSourceEtag(etag)).toBeNull();
  });

  it("keeps unconditional JSON/text requests unconditional even with structural extra options", async () => {
    const fetchImpl = vi.fn<NonNullable<Parameters<typeof fetchGuardedJson>[1]["fetchImpl"]>>(async () => new Response("{}"));
    const options = { allowedHost: "careers.example", fetchImpl, etag: '"must-not-leak"', maxBytes: 100 };
    await fetchGuardedJson("https://careers.example/robots.txt", options);
    await fetchGuardedText("https://careers.example/robots.txt", options);
    for (const [, request] of fetchImpl.mock.calls) {
      expect(request?.headers).not.toHaveProperty("if-none-match");
    }
  });

  it("accepts a solicited bodyless 304 at zero bytes without touching the body or JSON", async () => {
    const response = new Response(null, { status: 304, headers: { etag: 'W/"same"', "content-length": "999999999" } });
    const json = vi.spyOn(response, "json");
    Object.defineProperty(response, "body", { get() { throw new Error("304 body must not be accessed"); } });
    expect(await fetchGuardedJobBoardJson(boardUrl, { ...boardOptions, etag: '"same"', fetchImpl: async () => response }))
      .toEqual({ ok: true, notModified: true, bytes: 0, etag: '"same"' });
    expect(json).not.toHaveBeenCalled();
  });

  it.each([undefined, "*", 'w/"bad"'])("refuses an unsolicited 304 instead of returning an empty board: %s", async etag => {
    const result = await fetchGuardedJobBoardJson(boardUrl, { ...boardOptions, etag, fetchImpl: async () => new Response(null, { status: 304 }) });
    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("payload");
  });

  it.each([
    ["https://evil.example/v1/boards/x/jobs?content=true", "evil.example"],
    ["https://127.0.0.1/v1/boards/x/jobs?content=true", "127.0.0.1"],
    ["https://boards-api.greenhouse.io/robots.txt", "boards-api.greenhouse.io"],
    ["http://boards-api.greenhouse.io/v1/boards/x/jobs?content=true", "boards-api.greenhouse.io"],
    ["https://boards-api.greenhouse.io:444/v1/boards/x/jobs?content=true", "boards-api.greenhouse.io"],
    ["https://user:pass@boards-api.greenhouse.io/v1/boards/x/jobs?content=true", "boards-api.greenhouse.io"],
  ])("never sends the validator outside a supported board API: %s", async (url, allowedHost) => {
    const fetchImpl = vi.fn(async () => new Response("{}"));
    expect((await fetchGuardedJobBoardJson(url, { allowedHost, etag: '"old"', fetchImpl })).ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("keeps DNS pinning and refuses redirects without forwarding a second request", async () => {
    expect(await fetchGuardedJobBoardJson(boardUrl, { ...boardOptions, etag: '"old"' }))
      .toEqual({ ok: false, reason: "unsafe_destination" });
    const fetchImpl = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://127.0.0.1/" } }));
    expect(await fetchGuardedJobBoardJson(boardUrl, { ...boardOptions, etag: '"old"', fetchImpl }))
      .toEqual({ ok: false, reason: "redirect_refused", status: 302 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("keeps unconditional discovery/careers JSON readers payload-only and unconditional", async () => {
    const fetchImpl = vi.fn(async () => new Response('{"jobs":[]}', { headers: { etag: '"not-for-this-reader"' } }));
    expect(await fetchGuardedJson(boardUrl, { ...boardOptions, fetchImpl })).toEqual({ ok: true, payload: { jobs: [] }, bytes: 11 });
    expect(fetchImpl).toHaveBeenCalledWith(boardUrl, expect.objectContaining({ headers: { accept: "application/json", "user-agent": expect.any(String) } }));
    expect((await fetchGuardedJson(boardUrl, { ...boardOptions, fetchImpl: async () => new Response(null, { status: 304 }) })).ok).toBe(false);
  });
});

describe("guarded board fetch failure taxonomy (PR #650 review finding)", () => {
  it("a DNS-pin rejection is unsafe_destination, not a generic network_error", async () => {
    const res = await fetchGuardedJson("https://boards-api.greenhouse.io/v1/boards/x/jobs?content=true", {
      allowedHost: "boards-api.greenhouse.io",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("unsafe_destination");
  });
});

describe("conditional reads of one posting (SEARCH-full-description, D-465 (6))", () => {
  const greenhousePosting = "https://boards-api.greenhouse.io/v1/boards/examplelabs/jobs/4012345";

  it.each([
    [greenhousePosting, "boards-api.greenhouse.io"],
    ["https://api.lever.co/v0/postings/examplelabs/0f1e2d3c-aaaa-bbbb-cccc-123456789abc", "api.lever.co"],
    ["https://api.eu.lever.co/v0/postings/example.labs/0f1e2d3c-aaaa-bbbb-cccc-123456789abc", "api.eu.lever.co"],
    ["https://api.smartrecruiters.com/v1/companies/BoschGroup/postings/744000168971898", "api.smartrecruiters.com"],
  ])("sends the validator to one posting on a supported board and accepts its 304: %s", async (url, allowedHost) => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 304 }));
    expect(await fetchGuardedJobPostingJson(url, { allowedHost, etag: 'W/"v1"', fetchImpl }))
      .toEqual({ ok: true, notModified: true, bytes: 0, etag: 'W/"v1"' });
    expect(fetchImpl).toHaveBeenCalledWith(url, expect.objectContaining({
      redirect: "manual", headers: { accept: "application/json", "user-agent": expect.any(String), "if-none-match": 'W/"v1"' },
    }));
  });

  it("returns the posting with the validator the source sent, and sends none it was not given", async () => {
    const fetchImpl = vi.fn(async () => new Response('{"id":4012345}', { headers: { etag: '"v2"' } }));
    expect(await fetchGuardedJobPostingJson(greenhousePosting, { allowedHost: "boards-api.greenhouse.io", fetchImpl }))
      .toEqual({ ok: true, notModified: false, payload: { id: 4012345 }, bytes: 14, etag: '"v2"' });
    expect(fetchImpl).toHaveBeenCalledWith(greenhousePosting, expect.objectContaining({
      headers: { accept: "application/json", "user-agent": expect.any(String) },
    }));
  });

  it("refuses an unsolicited 304, a redirect and a body that is not JSON", async () => {
    const options = { allowedHost: "boards-api.greenhouse.io" };
    expect((await fetchGuardedJobPostingJson(greenhousePosting, { ...options, fetchImpl: async () => new Response(null, { status: 304 }) })).ok).toBe(false);
    expect(await fetchGuardedJobPostingJson(greenhousePosting, { ...options, etag: '"v1"', fetchImpl: async () => new Response(null, { status: 301, headers: { location: "https://127.0.0.1/" } }) }))
      .toEqual({ ok: false, reason: "redirect_refused", status: 301 });
    expect(await fetchGuardedJobPostingJson(greenhousePosting, { ...options, fetchImpl: async () => new Response("<html>") }))
      .toEqual({ ok: false, reason: "invalid_json" });
  });

  it.each([
    "https://boards-api.greenhouse.io/v1/boards/examplelabs/jobs",
    "https://boards-api.greenhouse.io/v1/boards/examplelabs/jobs/4012345?questions=true",
    "https://boards-api.greenhouse.io/v1/boards/examplelabs/jobs/0",
    "https://boards-api.greenhouse.io/v1/boards/examplelabs/jobs/4012345/extra",
    "https://boards-api.greenhouse.io/v1/boards/examplelabs/jobs/%2e%2e",
    "https://boards-api.greenhouse.io/robots.txt",
    "http://boards-api.greenhouse.io/v1/boards/examplelabs/jobs/4012345",
    "https://boards-api.greenhouse.io:444/v1/boards/examplelabs/jobs/4012345",
    "https://user:pass@boards-api.greenhouse.io/v1/boards/examplelabs/jobs/4012345",
    "https://boards-api.greenhouse.io/v1/boards/examplelabs/jobs/4012345#fragment",
    "https://api.lever.co/v0/postings/examplelabs",
    "https://api.lever.co/v0/postings/examplelabs/abc/apply",
    "https://api.lever.co/v0/postings/examplelabs/abc?mode=json",
    "https://api.ashbyhq.com/posting-api/job-board/examplelabs/abc",
    "https://api.smartrecruiters.com/v1/companies/boschgroup/postings",
    "https://api.smartrecruiters.com/v1/companies/boschgroup/postings/744000168971898/apply",
    "https://api.smartrecruiters.com/v1/companies/boschgroup/postings/744000168971898?x=1",
    "https://api.smartrecruiters.com/v1/companies/bosch%2F..%2Fadmin/postings/744000168971898",
    "https://jobs.smartrecruiters.com/BoschGroup/744000168971898",
    "https://evil.example/v0/postings/examplelabs/abc",
    "https://127.0.0.1/v1/boards/examplelabs/jobs/4012345",
    "not a url",
  ])("makes no request for anything but one posting on a supported board: %s", async url => {
    const fetchImpl = vi.fn(async () => new Response("{}"));
    let allowedHost = "boards-api.greenhouse.io";
    try { allowedHost = new URL(url).hostname; } catch { /* the unparseable case keeps the default */ }
    expect((await fetchGuardedJobPostingJson(url, { allowedHost, etag: '"old"', fetchImpl })).ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("keeps the allowlisted host and the DNS pin in force", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}"));
    expect(await fetchGuardedJobPostingJson(greenhousePosting, { allowedHost: "api.lever.co", etag: '"old"', fetchImpl }))
      .toEqual({ ok: false, reason: "refused_host" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await fetchGuardedJobPostingJson(greenhousePosting, { allowedHost: "boards-api.greenhouse.io", etag: '"old"' }))
      .toEqual({ ok: false, reason: "unsafe_destination" });
  });
});
