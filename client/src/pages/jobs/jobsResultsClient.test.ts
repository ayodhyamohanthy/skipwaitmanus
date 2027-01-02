// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readReferralDraft, saveReferralDraft } from "@/lib/pwaContinuity";
import { JOBS_RESULTS_LOAD_ERROR, JOBS_RESULTS_TIMEOUT_MS, buildJobsResultsSearch, fetchJobById, fetchJobsResultsPage, jobsResultsAskHref, prepareJobsResultsReferral, readJobsResultsUrl } from "./jobsResultsClient";
import { jsonResponse, resultPage } from "./jobsResults.fixtures";

afterEach(() => { localStorage.clear(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("jobs-results client boundary", () => {
  it("carries legacy query/location, multi-select company slugs, sort and every job filter, then serializes canonical validated filter names", () => {
    const state = readJobsResultsUrl("?query=工程師&location=London&company=stripe&company=openai&workMode=hybrid&level=5&function=Engineering&posted=week&employmentType=full_time&postedSalary=posted&referrer=verified&industry=Technology&sort=relevant&job=2");
    expect(state.error).toBeNull();
    expect(state.filters).toEqual({ q: "工程師", location: "London", company: ["stripe", "openai"], workMode: "hybrid", level: 5, function: "Engineering", posted: "week", employmentType: "full_time", postedSalary: "posted", referrer: "verified", industry: "Technology", sort: "relevant" });
    const params = new URLSearchParams(buildJobsResultsSearch(state.filters, state.selectedId));
    expect(params.get("q")).toBe("工程師");
    expect(params.getAll("company")).toEqual(["stripe", "openai"]);
    expect(params.get("employmentType")).toBe("full_time");
    expect(params.get("postedSalary")).toBe("posted");
    expect(params.get("referrer")).toBe("verified");
    expect(params.get("industry")).toBe("Technology");
    expect(params.get("sort")).toBe("relevant");
    expect(params.has("query")).toBe(false);
    expect(params.get("job")).toBe("2");
  });

  it.each(["?level=11", "?level=1e0", "?posted=yesterday", "?workMode=office", "?employmentType=unknown", "?employmentType=freelance", "?employmentType=full_time&employmentType=contract", "?postedSalary=yes", "?referrer=present", "?sort=oldest", "?sort=newest&sort=relevant", "?company=BAD_SLUG", "?job=-1", "?job=9007199254740992", "?q=a&q=b", "?location=a&location=b"])("does not silently broaden malformed URL %s", search => {
    expect(readJobsResultsUrl(search).error).toBeTruthy();
  });

  it("uses q over legacy query and does not send selection, legacy or tracking parameters to the API", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(resultPage()));
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();
    const state = readJobsResultsUrl("?q=Engineer&query=ignored&job=1&utm_source=test");
    await fetchJobsResultsPage({ ...state.filters, offset: 0 }, controller.signal);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe("/api/jobs/results?q=Engineer&offset=0");
    // JOBS-results-timeout (2 Jan 2027): fetch is no longer handed the caller's own signal, so this asserts the
    // property that still holds here - what fetch was given is a live AbortSignal and it is not the caller's object.
    const sent = (init as { signal?: AbortSignal } | undefined)?.signal;
    expect(sent).toBeInstanceOf(AbortSignal);
    expect(sent?.aborted).toBe(false);
    // Not the caller's object any more: the fetch carries an internal signal so the timeout can abort it, and the
    // caller's abort is wired to that one while the request is in flight. That wiring is asserted where it can be
    // observed - in the timeout describe below, whose fetch is still pending when the caller aborts. Aborting here
    // would prove nothing: this call has already completed, so the listener has been removed by design.
    expect(sent).not.toBe(controller.signal);
  });

  it("sends the location-first ranking place to the API without turning it into a location filter (D-441)", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(resultPage()));
    vi.stubGlobal("fetch", fetchMock);
    await fetchJobsResultsPage({ q: "dev", location: undefined, industry: undefined, loc: "India", sort: "relevant", offset: 0 }, new AbortController().signal);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/api/jobs/results?q=dev&sort=relevant&loc=India&offset=0");
  });

  it("D-1029: reads loc from a /jobs link and sends it as the ranked place", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(resultPage()));
    vi.stubGlobal("fetch", fetchMock);
    const state = readJobsResultsUrl("?q=dev&loc=Bengaluru");
    expect(state.error).toBeNull();
    expect(buildJobsResultsSearch(state.filters)).toBe("?q=dev&loc=Bengaluru");
    await fetchJobsResultsPage({ ...state.filters, offset: 0 }, new AbortController().signal);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/api/jobs/results?q=dev&loc=Bengaluru&offset=0");
  });

  it.each([
    { ...resultPage(), total: "2" },
    { ...resultPage(), invented: true },
    { ...resultPage(), facets: { locations: {} } },
    { ...resultPage(), jobs: [{ ...resultPage().jobs[0], applyUrl: "javascript:alert(1)" }] },
  ])("refuses malformed server data instead of inventing zero matches", async payload => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(payload)));
    await expect(fetchJobsResultsPage({ q: "", offset: 0 }, new AbortController().signal)).rejects.toThrow(/load the job results/i);
  });

  it("rejects a non-advancing or skipped next offset", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ jobs: Array.from({ length: 50 }, (_, i) => ({ ...resultPage().jobs[0], id: i + 1 })), total: 500, nextOffset: 100 }))));
    await expect(fetchJobsResultsPage({ q: "", offset: 0 }, new AbortController().signal)).rejects.toThrow();
  });

  it("hands off the exact careers link and name, clearing only changed-target context", () => {
    saveReferralDraft({ name: "Fixture seeker", targetUrl: "https://old.example/jobs/1" });
    localStorage.setItem("bridge-target-compensation", "old");
    localStorage.setItem("bridge-company-confirmation", "old");
    localStorage.setItem("skipwait-job-source", "sample");
    prepareJobsResultsReferral("https://careers.synthetic.example/jobs/2");
    expect(readReferralDraft()).toMatchObject({ name: "Fixture seeker", targetUrl: "https://careers.synthetic.example/jobs/2" });
    expect(localStorage.getItem("bridge-target-url")).toBe("https://careers.synthetic.example/jobs/2");
    expect(localStorage.getItem("bridge-target-compensation")).toBeNull();
    expect(localStorage.getItem("bridge-company-confirmation")).toBeNull();
    expect(localStorage.getItem("skipwait-job-source")).toBeNull();
  });

  it("builds the direct ask composer target for the selected job with no /jobs query", () => {
    expect(jobsResultsAskHref("https://careers.synthetic.example/jobs/2")).toBe(`/ask?jobUrl=${encodeURIComponent("https://careers.synthetic.example/jobs/2")}`);
  });

  it("replaces an older tab prefill so the picked job, not an earlier company door, fills the composer", () => {
    sessionStorage.setItem("skipwait-ask-prefill", JSON.stringify({ companySlug: null, targetRoleUrl: "https://old.example/jobs/9", note: "old", savedAt: Date.now() }));
    prepareJobsResultsReferral("https://careers.synthetic.example/jobs/2");
    expect(JSON.parse(sessionStorage.getItem("skipwait-ask-prefill") ?? "{}")).toMatchObject({ companySlug: null, targetRoleUrl: "https://careers.synthetic.example/jobs/2", note: "" });
  });

  it("preserves same-target compensation and confirmation", () => {
    const targetUrl = "https://careers.synthetic.example/jobs/1";
    saveReferralDraft({ name: "Fixture seeker", targetUrl });
    localStorage.setItem("bridge-target-compensation", "keep");
    localStorage.setItem("bridge-company-confirmation", "keep");
    prepareJobsResultsReferral(targetUrl);
    expect(localStorage.getItem("bridge-target-compensation")).toBe("keep");
    expect(localStorage.getItem("bridge-company-confirmation")).toBe("keep");
  });

  it("makes even a swallowed draft-storage failure visible to the caller", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation((key: string) => { if (key === "skipwait-pwa-referral-draft") throw new Error("blocked"); });
    expect(() => prepareJobsResultsReferral("https://careers.synthetic.example/jobs/1")).toThrow(/device/);
  });

  it.each(["javascript:alert(1)", "mailto:jobs@synthetic.example", "https://user:password@synthetic.example/job"])("does not hand off unsafe link %s", url => {
    expect(() => prepareJobsResultsReferral(url)).toThrow(/job link/);
    expect(readReferralDraft()).toBeNull();
  });
});

describe("fetchJobById", () => {
  it("reads one role by id so a shared link renders that role", async () => {
    const job = { id: 91, companySlug: "acme", companyName: "Acme", title: "Engineer", locations: ["London"], workMode: "remote",
      department: null, jobFunction: null, level: 5, applyUrl: "https://acme.example/careers/engineer", snippet: "s", publishedAt: null, referrerPresence: "none",
      employmentType: "full_time", postedSalary: { min: 1000, max: 2000, currency: "USD", period: "month" } };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ job }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchJobById(91, new AbortController().signal)).resolves.toEqual(job);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/api/jobs/91");
    vi.unstubAllGlobals();
  });

  it("returns null for a closed, unlisted or unverified role", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Unknown job" }), { status: 404 })));
    await expect(fetchJobById(92, new AbortController().signal)).resolves.toBeNull();
    vi.unstubAllGlobals();
  });

  it("throws rather than showing a role the API did not return", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ job: { id: "91" } }), { status: 200 })));
    await expect(fetchJobById(91, new AbortController().signal)).rejects.toThrow();
    vi.unstubAllGlobals();
  });
});

describe("jobs-results fetch timeout (JOBS-results-timeout)", () => {
  // A fetch that mirrors the real one: it settles only when the signal it was given aborts.
  const hangingFetch = () => vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  }));

  it("turns a fetch that never answers into the ordinary load error, so the page can show its retry", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal("fetch", hangingFetch());
      const caller = new AbortController();
      const pending = fetchJobsResultsPage(readJobsResultsUrl("").filters, caller.signal);
      const settled = expect(pending).rejects.toThrow(JOBS_RESULTS_LOAD_ERROR);
      await vi.advanceTimersByTimeAsync(JOBS_RESULTS_TIMEOUT_MS);
      await settled;
      expect(caller.signal.aborted).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rethrows the caller's own abort untouched, so a navigation never paints an error", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal("fetch", hangingFetch());
      const caller = new AbortController();
      const pending = fetchJobsResultsPage(readJobsResultsUrl("").filters, caller.signal);
      const settled = expect(pending).rejects.toThrow(/Aborted/);
      caller.abort();
      await vi.advanceTimersByTimeAsync(0);
      await settled;
    } finally {
      vi.useRealTimers();
    }
  });
});
