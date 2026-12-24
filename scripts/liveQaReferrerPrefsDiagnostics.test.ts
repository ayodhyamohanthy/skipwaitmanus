// @vitest-environment jsdom
// BUG-5265: a referrer-prefs capture that failed as "still loading" said nothing about what it was waiting for, and the
// page guard kept only a count of what it blocked. These pin the diagnostics; every check and timeout is unchanged.
import { describe, expect, it } from "vitest";
import { busySectionsIn, homeProblems, markdownOf, newSummary, pendingApiRequests, requestLabel, setupProblems } from "./liveQaReferrerPrefs.mjs";
import { installPageGuard } from "./live-qa-referrer-prefs.mjs";

const ORIGIN = "https://skipwait.me";
// A fictional request id, so a test can prove no label ever carries one.
const ID = 91017;

describe("request labels never carry an id, a query or a third-party path", () => {
  it("masks numeric segments and drops the query on our own origin", () => {
    expect(requestLabel("POST", `${ORIGIN}/api/company-referrals/${ID}/save?token=secret`, ORIGIN)).toBe("POST /api/company-referrals/:id/save");
    expect(requestLabel("GET", `${ORIGIN}/api/referrer/home-bundle`, ORIGIN)).toBe("GET /api/referrer/home-bundle");
  });

  it("keeps only the host for another origin, and says so when the address cannot be read", () => {
    expect(requestLabel("POST", "https://o1.ingest.de.sentry.io/api/5/envelope/?sentry_key=k", ORIGIN)).toBe("POST o1.ingest.de.sentry.io");
    expect(requestLabel("GET", "not a url", ORIGIN)).toBe("GET (unreadable)");
  });
});

describe("pending API requests", () => {
  it("lists our own API calls still open, longest wait first, at most five", () => {
    const now = 100_000;
    const open = [
      { method: "GET", url: `${ORIGIN}/api/referrer/home-bundle`, startedMs: now - 31_200 },
      { method: "GET", url: `${ORIGIN}/assets/index.js`, startedMs: now - 40_000 },
      { method: "GET", url: "https://cloudflareinsights.com/api/x", startedMs: now - 50_000 },
      { method: "GET", url: `${ORIGIN}/api/company-referrals/${ID}?x=1`, startedMs: now - 2_000 },
      ...Array.from({ length: 6 }, (_, index) => ({ method: "GET", url: `${ORIGIN}/api/n${index}`, startedMs: now - 1_000 })),
    ];
    const pending = pendingApiRequests(open, ORIGIN, now);
    expect(pending[0]).toBe("GET /api/referrer/home-bundle 31200ms");
    expect(pending[1]).toBe("GET /api/company-referrals/:id 2000ms");
    expect(pending).toHaveLength(5);
    expect(pending.join(" ")).not.toMatch(/assets|cloudflare|91017|x=1/);
    expect(pendingApiRequests([], ORIGIN, now)).toEqual([]);
  });
});

describe("a loading capture says what it was waiting for", () => {
  const home = (over: Record<string, unknown> = {}) => ({
    path: "/referrer-home", status: 200, redirected: false, alerts: 0, reason: null, primary: [], editLinks: [], waitingCount: 0, waitingRows: 0, ...over,
  });
  const setup = (over: Record<string, unknown> = {}) => ({ path: "/referrer-setup", status: 200, redirected: false, alerts: 0, ...over });

  it("names the busy sections, the checking step and the open API calls", () => {
    const facts = home({ loading: true, busy: ["Roles you refer for"], checking: true, pending: ["GET /api/referrer/home-bundle 31200ms"] });
    expect(homeProblems(facts)).toEqual([
      "the page was still loading (busy: Roles you refer for; the next step still says it is checking; waiting on: GET /api/referrer/home-bundle 31200ms)",
    ]);
    expect(setupProblems(setup({ loading: true, busy: [], checking: true, pending: [] }), null)).toEqual([
      "the page was still loading (the next step still says it is checking)",
    ]);
  });

  it("keeps the plain sentence when there is nothing more to say", () => {
    expect(homeProblems(home({ loading: true }))).toEqual(["the page was still loading"]);
  });
});

describe("busy sections are named by their heading, test id or label", () => {
  it("reads each aria-busy element inside the page", () => {
    document.body.innerHTML = `
      <main data-goal-page="referrer-home">
        <section aria-busy="true" aria-labelledby="roles-h"><h2 id="roles-h">Roles   you refer for</h2></section>
        <div aria-busy="true" data-testid="wall-careers-picks"></div>
        <div aria-busy="true" aria-label="Loading your impact card"></div>
        <ul aria-busy="true"></ul>
        <section aria-busy="false" aria-labelledby="roles-h"></section>
      </main>`;
    const main = document.querySelector("main") as HTMLElement;
    expect(busySectionsIn(main)).toEqual(["Roles you refer for", "wall-careers-picks", "Loading your impact card", "ul"]);
  });
});

describe("the page guard records what it blocked", () => {
  it("keeps masked labels, at most ten, beside the count", async () => {
    let handler: ((route: unknown) => Promise<void>) | null = null;
    const context = { route: async (_pattern: string, fn: (route: unknown) => Promise<void>) => { handler = fn; } };
    const blocked = await installPageGuard(context, ORIGIN);
    const send = async (method: string, url: string, isNavigation = false) => {
      const outcome: string[] = [];
      const route = {
        request: () => ({ method: () => method, url: () => url, isNavigationRequest: () => isNavigation }),
        continue: async () => { outcome.push("continue"); },
        abort: async () => { outcome.push("abort"); },
      };
      await (handler as unknown as (route: unknown) => Promise<void>)(route);
      return outcome[0];
    };
    expect(await send("GET", `${ORIGIN}/api/referrer/home-bundle`)).toBe("continue");
    expect(await send("POST", `${ORIGIN}/api/company-referrals/${ID}/save`)).toBe("abort");
    expect(await send("POST", `${ORIGIN}/api/company-referrals/${ID + 1}/save`)).toBe("abort");
    for (let index = 0; index < 12; index += 1) await send("POST", `${ORIGIN}/api/w${index}`);
    expect(blocked.count).toBe(14);
    expect(blocked.paths[0]).toBe("POST /api/company-referrals/:id/save");
    expect(blocked.paths).toHaveLength(10);
    expect(blocked.paths.join(" ")).not.toMatch(/91017|91018/);
  });
});

describe("the step summary lists the blocked page requests", () => {
  it("adds one line only when something was blocked", () => {
    const summary = { ...newSummary(), blockedPageRequests: 2, blockedPageRequestPaths: ["POST /api/a", "POST o1.ingest.de.sentry.io"] };
    expect(markdownOf(summary)).toContain("- Blocked page requests: 2 (POST /api/a, POST o1.ingest.de.sentry.io)");
    expect(markdownOf({ ...newSummary(), blockedPageRequests: 0, blockedPageRequestPaths: [] })).not.toContain("Blocked page requests");
  });
});
