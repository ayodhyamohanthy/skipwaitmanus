// ANALYTICS-search-executed-route (D-1393): GET /api/search is the one-box route the landing bar and
// /explore call, so it counts one search_executed per admitted, non-crawler request — the same
// admission boundary as /api/jobs/results. Invalid, rate-limited and crawler requests write nothing,
// and a counter failure never fails the search.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { SEARCH_RATE_LIMIT, type SearchResponse } from "../shared/search";
import { registerSearchRoutes, type SearchRouteDeps } from "./searchRoutes";

const NOW = Date.parse("2026-12-28T10:00:00.000Z");
const MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const answer: SearchResponse = {
  kind: "job-title",
  query: "engineer",
  companies: [],
  discovered: [],
  jobLink: null,
  jobs: [],
  catalogState: "ok",
};

function appWith(over: Partial<SearchRouteDeps> = {}) {
  const app = express();
  registerSearchRoutes(app, { search: async () => answer, ...over });
  return app;
}

describe("search_executed counted in the /api/search route (ANALYTICS-search-executed-route)", () => {
  it("counts an admitted non-crawler search once with its closed source and device labels", async () => {
    const countSearch = vi.fn(() => true);
    const app = appWith({ countSearch, now: () => NOW });
    const response = await request(app).get("/api/search?q=engineer")
      .set("User-Agent", MOBILE_UA)
      .set("Referer", "https://skipwait.me/explore?q=engineer")
      .set("Host", "skipwait.me");
    expect(response.status).toBe(200);
    expect(response.body).toEqual(answer);
    expect(countSearch).toHaveBeenCalledExactlyOnceWith("internal", "mobile", NOW);
  });

  it("does not count a crawler user agent", async () => {
    const countSearch = vi.fn(() => true);
    const app = appWith({ countSearch });
    const response = await request(app).get("/api/search?q=engineer").set("User-Agent", "Slackbot-LinkExpanding 1.0");
    expect(response.status).toBe(200);
    expect(countSearch).not.toHaveBeenCalled();
  });

  it("does not count an invalid (400) query", async () => {
    const countSearch = vi.fn(() => true);
    const app = appWith({ countSearch });
    const response = await request(app).get("/api/search").set("User-Agent", MOBILE_UA);
    expect(response.status).toBe(400);
    expect(countSearch).not.toHaveBeenCalled();
  });

  it("does not count a rate-limited (429) request", async () => {
    const countSearch = vi.fn(() => true);
    const app = appWith({ countSearch, now: () => NOW });
    for (let i = 0; i < SEARCH_RATE_LIMIT; i += 1) {
      const admitted = await request(app).get("/api/search?q=engineer").set("User-Agent", MOBILE_UA);
      expect(admitted.status).toBe(200);
    }
    const before = countSearch.mock.calls.length;
    const limited = await request(app).get("/api/search?q=engineer").set("User-Agent", MOBILE_UA);
    expect(limited.status).toBe(429);
    expect(countSearch.mock.calls.length).toBe(before);
  });

  it("swallows a counting failure and still answers the search", async () => {
    const thrown = appWith({ countSearch: () => { throw new Error("counter down"); } });
    const answered = await request(thrown).get("/api/search?q=engineer").set("User-Agent", MOBILE_UA);
    expect(answered.status).toBe(200);
    expect(answered.body).toEqual(answer);

    const rejected = appWith({ countSearch: async () => { throw new Error("counter down"); } });
    const stillAnswered = await request(rejected).get("/api/search?q=engineer").set("User-Agent", MOBILE_UA);
    expect(stillAnswered.status).toBe(200);
    expect(stillAnswered.body).toEqual(answer);
  });
});
