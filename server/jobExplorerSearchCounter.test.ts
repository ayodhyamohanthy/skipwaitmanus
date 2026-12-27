// FUNNEL-drawer-open: search_executed is counted on the server, in the jobs-results route, so the
// count does not depend on the page staying open to report it. These tests pin the three cases that
// decide whether the number is usable: a served search counts, a rejected search does not, and a
// search whose catalog read fails still counts (the person searched; the catalog is what failed).
import { describe, expect, it, vi } from "vitest";
import { registerJobExplorerRoutes, type JobExplorerRouteDeps } from "./jobExplorerRoutes";

const NOW = Date.parse("2026-12-27T10:00:00.000Z");
const MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

type Handler = (req: unknown, res: unknown) => Promise<void> | void;

function mount(overrides: Partial<JobExplorerRouteDeps> = {}) {
  const countSearch = vi.fn(() => true);
  let handler: Handler | null = null;
  const app = {
    get: (path: string, ...rest: unknown[]) => {
      if (path === "/api/jobs/results") handler = rest[rest.length - 1] as Handler;
    },
  };
  const store = {
    results: vi.fn(async () => { throw new Error("catalog read failed"); }),
    sitemapPage: vi.fn(async () => { throw new Error("unused"); }),
    job: vi.fn(async () => { throw new Error("unused"); }),
  };
  registerJobExplorerRoutes(app as never, {
    store: store as never,
    enabled: () => true,
    now: () => NOW,
    reportError: () => {},
    countSearch,
    ...overrides,
  });
  if (!handler) throw new Error("route was not registered");
  return { handler: handler as Handler, countSearch };
}

const response = () => {
  // `locals` is part of the response object the route touches: fail() marks res.locals.errorReported so the error
  // handler does not report the same failure twice. The stub carries it so the route can run; no assertion changes.
  const res = { locals: {} as Record<string, unknown>, set: vi.fn(), status: vi.fn(), json: vi.fn() };
  res.set.mockReturnValue(res);
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
};

describe("search_executed counted in the jobs-results route (FUNNEL-drawer-open)", () => {
  it("counts a served search by closed source and device, even when the catalog read then fails", async () => {
    const { handler, countSearch } = mount();
    const res = response();
    await handler({ query: { q: "engineer" }, get: (name: string) => (name === "user-agent" ? MOBILE_UA : name === "host" ? "skipwait.me" : null), ip: "203.0.113.7" }, res);
    expect(countSearch).toHaveBeenCalledWith("direct", "mobile", NOW);
    // The store threw, so the person got an error page - and the search still counted, which is the
    // point: a counter that only fired on success would flatter the catalog.
    expect(res.status).toHaveBeenCalledWith(503);
  });

  it("does not count a rejected query", async () => {
    const { handler, countSearch } = mount();
    await handler({ query: { offset: "not-a-number" }, get: () => MOBILE_UA, ip: "203.0.113.7" }, response());
    expect(countSearch).not.toHaveBeenCalled();
  });

  it("does not count a crawler", async () => {
    const { handler, countSearch } = mount();
    await handler({ query: { q: "engineer" }, get: () => "Slackbot-LinkExpanding 1.0", ip: "203.0.113.7" }, response());
    expect(countSearch).not.toHaveBeenCalled();
  });

  it("does not count a search the route refused with the rate limit", async () => {
    const { handler, countSearch } = mount();
    const req = { query: { q: "engineer" }, get: () => MOBILE_UA, ip: "203.0.113.7" };
    for (let i = 0; i < 60; i += 1) await handler(req, response());
    const before = countSearch.mock.calls.length;
    const res = response();
    await handler(req, res);
    expect(res.status).toHaveBeenCalledWith(429);
    expect(countSearch.mock.calls.length).toBe(before);
  });
});
