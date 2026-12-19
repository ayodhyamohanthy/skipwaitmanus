// @vitest-environment node
// P0-jobs-page-fallback (D-645): one bounded read that retries a slow or failing answer once, never retries a
// real answer, and marks a genuine fallback so it is neither presented nor cached as a rendered page.
import { describe, expect, it, vi } from "vitest";
import { PUBLIC_PAGE_READ_BOUNDS, publicPageFallback, readPublicPageJson } from "../shared/publicPageRead";

type Answer = Response | "throw" | "timeout";

/** A fetcher that answers each call in order, then repeats the last answer. */
function fetcherOf(...answers: Answer[]) {
  const calls: { url: string; timeout: number | null }[] = [];
  let index = 0;
  return {
    calls,
    fetch: vi.fn(async (input: Request | URL | string, init?: RequestInit) => {
      const signal = init?.signal as AbortSignal | undefined;
      calls.push({ url: String(input), timeout: signal ? 0 : null });
      const answer = answers[Math.min(index, answers.length - 1)]!;
      index += 1;
      if (answer === "throw") throw new Error("network");
      if (answer === "timeout") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      return answer;
    }),
  };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("shared/publicPageRead", () => {
  it("keeps the two bounds ordered, so a retry is always given more time than the first attempt", () => {
    expect(PUBLIC_PAGE_READ_BOUNDS.retryTimeoutMs).toBeGreaterThan(PUBLIC_PAGE_READ_BOUNDS.firstTimeoutMs);
    expect(PUBLIC_PAGE_READ_BOUNDS.firstTimeoutMs).toBe(2500);
    expect(PUBLIC_PAGE_READ_BOUNDS.retryTimeoutMs).toBe(6000);
  });

  it("refuses two bounds that would retry inside the same window", async () => {
    const fetcher = fetcherOf(json({}));
    await expect(readPublicPageJson(fetcher, "https://skipwait.me/api/x", { firstTimeoutMs: 6000, retryTimeoutMs: 2500 }))
      .rejects.toThrow(/retryTimeoutMs must be longer/);
    expect(fetcher.calls).toHaveLength(0);
  });

  it("reads once and answers when the first attempt is fine", async () => {
    const fetcher = fetcherOf(json({ ok: true }));
    const read = await readPublicPageJson(fetcher, "https://skipwait.me/api/jobs/results", PUBLIC_PAGE_READ_BOUNDS);
    expect(read).toEqual({ status: 200, json: { ok: true } });
    expect(fetcher.calls).toHaveLength(1);
  });

  it("retries a timed-out first attempt and answers the second", async () => {
    const fetcher = fetcherOf("timeout", json({ ok: true }));
    const read = await readPublicPageJson(fetcher, "https://skipwait.me/api/jobs/results", PUBLIC_PAGE_READ_BOUNDS);
    expect(read).toEqual({ status: 200, json: { ok: true } });
    expect(fetcher.calls).toHaveLength(2);
  });

  it("retries a 503 and answers the second attempt", async () => {
    const fetcher = fetcherOf(new Response("busy", { status: 503 }), json({ ok: true }));
    const read = await readPublicPageJson(fetcher, "https://skipwait.me/api/jobs/results", PUBLIC_PAGE_READ_BOUNDS);
    expect(read).toEqual({ status: 200, json: { ok: true } });
    expect(fetcher.calls).toHaveLength(2);
  });

  it("retries a network error and a throttled answer", async () => {
    for (const first of ["throw", new Response("slow down", { status: 429 }), new Response("timeout", { status: 408 })] as const) {
      const fetcher = fetcherOf(first as Answer, json({ ok: true }));
      const read = await readPublicPageJson(fetcher, "https://skipwait.me/api/jobs/results", PUBLIC_PAGE_READ_BOUNDS);
      expect(read).toEqual({ status: 200, json: { ok: true } });
      expect(fetcher.calls).toHaveLength(2);
    }
  });

  it("never retries a real 404, and reports it so the caller can answer it", async () => {
    const fetcher = fetcherOf(new Response("nope", { status: 404 }), json({ ok: true }));
    const read = await readPublicPageJson(fetcher, "https://skipwait.me/api/jobs/1", PUBLIC_PAGE_READ_BOUNDS);
    expect(read).toEqual({ status: 404, json: null });
    expect(fetcher.calls).toHaveLength(1);
  });

  it("never retries a 200 whose body is not JSON, and reports it as an unreadable read", async () => {
    const fetcher = fetcherOf(new Response("<html>not json</html>", { status: 200 }), json({ ok: true }));
    const read = await readPublicPageJson(fetcher, "https://skipwait.me/api/jobs/results", PUBLIC_PAGE_READ_BOUNDS);
    expect(read).toEqual({ status: 200, json: null });
    expect(fetcher.calls).toHaveLength(1);
  });

  it("gives up after the second retryable failure", async () => {
    const fetcher = fetcherOf("timeout", new Response("busy", { status: 502 }), json({ ok: true }));
    const read = await readPublicPageJson(fetcher, "https://skipwait.me/api/jobs/results", PUBLIC_PAGE_READ_BOUNDS);
    expect(read).toBeNull();
    expect(fetcher.calls).toHaveLength(2);
  });

  it("sends the caller's headers on both attempts", async () => {
    const fetcher = fetcherOf("timeout", json({ ok: true }));
    await readPublicPageJson(fetcher, "https://skipwait.me/api/jobs/results", {
      ...PUBLIC_PAGE_READ_BOUNDS, headers: { accept: "application/json", "user-agent": "skipwait-jobs-page/1.0" },
    });
    const fetchMock = fetcher.fetch;
    for (const call of fetchMock.mock.calls) {
      expect(call[1]?.headers).toEqual({ accept: "application/json", "user-agent": "skipwait-jobs-page/1.0" });
      expect(call[1]?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("reads the global fetch when no binding is given", async () => {
    const globalFetch = vi.fn(async () => json({ ok: true }));
    vi.stubGlobal("fetch", globalFetch);
    try {
      const read = await readPublicPageJson(undefined, "https://skipwait.me/api/jobs/results", PUBLIC_PAGE_READ_BOUNDS);
      expect(read).toEqual({ status: 200, json: { ok: true } });
      expect(globalFetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("marks a real fallback so it is not cached and not passed off as a rendered page", async () => {
    const response = publicPageFallback("<html>shell</html>");
    expect(response).not.toBeNull();
    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    expect(response?.headers.get("x-skipwait-snapshot-fallback")).toBe("1");
    expect(response?.headers.get("x-skipwait-snapshot")).toBeNull();
    expect(await response?.text()).toBe("<html>shell</html>");
  });

  it("answers null when the shell itself could not be read, so the caller keeps today's response", () => {
    expect(publicPageFallback(null)).toBeNull();
  });
});
