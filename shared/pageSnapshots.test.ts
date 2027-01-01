// PERF-jobs-cold-snapshot: the stored first page is only ever used while it is fresh, only for the default
// view, and never for a signed-in request; its age travels on every response that uses it.
import { describe, expect, it } from "vitest";
import {
  SNAPSHOT_AGE_HEADER,
  SNAPSHOT_CACHE_LABEL,
  SNAPSHOT_MAX_AGE_MS,
  SNAPSHOT_STORED_AT_HEADER,
  directorySnapshotKey,
  parseSnapshotCountries,
  snapshotAge,
  SNAPSHOT_FORMAT,
  snapshotBodyBytes,
  snapshotHeaders,
  snapshotKey,
  snapshotUsable,
} from "./pageSnapshots";
import { coalesceSnapshotWrite, servePageSnapshot, snapshotWritesInFlight, storePageSnapshot, warmDirectorySnapshot, warmPageSnapshots, type SnapshotStore } from "../src/pageSnapshots";
import { EMPTY_JOBS_RESULTS_FACETS } from "./jobsResults";

const NOW = Date.parse("2026-12-20T06:00:00.000Z");
const goodJson = () => JSON.stringify({ jobs: [], total: 0, facets: EMPTY_JOBS_RESULTS_FACETS, nextOffset: null });
const store = (rows: Record<string, { body: ArrayBuffer; storedAt: number; contentType: string | null }>) => {
  const writes: { key: string; storedAt: number }[] = [];
  const value: SnapshotStore & { writes: typeof writes } = {
    writes,
    async read(key) { return rows[key] ?? null; },
    async write(key, body, contentType, storedAt) { writes.push({ key, storedAt }); rows[key] = { body, storedAt, contentType }; },
  };
  return value;
};
const page = () => new TextEncoder().encode(goodJson()).buffer;

describe("the snapshot key", () => {
  it("separates builds and countries, and names the no-location page", () => {
    expect(snapshotKey("abc123", "India")).toBe("jobs-first|abc123|India");
    expect(snapshotKey("abc123", null)).toBe("jobs-first|abc123|none");
    expect(snapshotKey("def456", "India")).not.toBe(snapshotKey("abc123", "India"));
  });
});

describe("the snapshot key's format part", () => {
  // PERF-snapshot-format-key: the key used to carry the full forty-character API_RELEASE, so every deploy started a
  // new key space and orphaned the hourly warm - the seven-country warm at 19:25 on 29 Dec was unreachable by 19:40.
  // A format version survives an ordinary deploy and still cannot carry a copy across a page-shape change.
  it("is a format version, not a release sha, so a deploy does not orphan the stored copies", () => {
    expect(SNAPSHOT_FORMAT).not.toMatch(/^[a-f0-9]{40}$/);
    expect(snapshotKey(SNAPSHOT_FORMAT, "India")).toBe(`jobs-first|${SNAPSHOT_FORMAT}|India`);
    expect(directorySnapshotKey(SNAPSHOT_FORMAT)).toBe(`directory|${SNAPSHOT_FORMAT}`);
  });
  it("normalises every shape a driver can hand back, and refuses what it cannot read", () => {
    const bytes = new TextEncoder().encode(goodJson());
    expect(snapshotBodyBytes(bytes.buffer)).toBeInstanceOf(ArrayBuffer);
    expect(new TextDecoder().decode(snapshotBodyBytes(bytes)!)).toBe(goodJson());
    expect(new TextDecoder().decode(snapshotBodyBytes(goodJson())!)).toBe(goodJson());
    expect(new TextDecoder().decode(snapshotBodyBytes(Array.from(bytes))!)).toBe(goodJson());
    expect(snapshotBodyBytes(null)).toBeNull();
    expect(snapshotBodyBytes(42)).toBeNull();
    expect(snapshotBodyBytes({ nope: true })).toBeNull();
  });
});

describe("the countries worth keeping", () => {
  it("takes only labels the site can ask for, case and space insensitively, without duplicates", () => {
    expect(parseSnapshotCountries("India, united states ,INDIA,Not A Country,Germany")).toEqual(["India", "United States", "Germany"]);
  });
  it("is empty when unset, blank or all-invalid, which is how the feature is turned off", () => {
    expect(parseSnapshotCountries(undefined)).toEqual([]);
    expect(parseSnapshotCountries("  ")).toEqual([]);
    expect(parseSnapshotCountries("Atlantis")).toEqual([]);
  });
});

describe("freshness", () => {
  it("measures age from the stored time", () => {
    expect(snapshotAge(NOW - 1_000, NOW)).toBe(1_000);
    expect(snapshotAge(0, NOW)).toBeNull();
    expect(snapshotAge(NOW + 5_000, NOW)).toBeNull();
  });
  it("is usable up to the window and not a millisecond past it", () => {
    expect(snapshotUsable(NOW - SNAPSHOT_MAX_AGE_MS + 1, NOW)).toBe(true);
    expect(snapshotUsable(NOW - SNAPSHOT_MAX_AGE_MS, NOW)).toBe(false);
    expect(snapshotUsable(NOW - SNAPSHOT_MAX_AGE_MS * 10, NOW)).toBe(false);
  });
  it("puts its age on the response so it is never mistaken for live", () => {
    const headers = snapshotHeaders(NOW - 90_000, NOW, "application/json");
    expect(headers.get(SNAPSHOT_AGE_HEADER)).toBe("90");
    expect(headers.get(SNAPSHOT_STORED_AT_HEADER)).toBe(new Date(NOW - 90_000).toISOString());
    expect(headers.get("x-edge-cache")).toBe(SNAPSHOT_CACHE_LABEL);
    expect(headers.get("cache-control")).toBe("public, max-age=60");
    expect(headers.get("content-type")).toBe("application/json");
  });
});

describe("answering from a stored copy", () => {
  const url = "https://skipwait.me/api/jobs/results?offset=0&location=India";
  const context = (s: SnapshotStore | null) => ({ store: s, buildId: "b1", now: () => NOW });

  it("serves a fresh copy of the default page for that country", async () => {
    const rows = { [snapshotKey("b1", "India")]: { body: page(), storedAt: NOW - 60_000, contentType: "application/json" } };
    const response = await servePageSnapshot(new Request(url), context(store(rows)));
    expect(response?.status).toBe(200);
    expect(response?.headers.get(SNAPSHOT_AGE_HEADER)).toBe("60");
    expect(await response?.text()).toBe(goodJson());
  });

  // PERF-snapshot-format-key: the miss this covers was silent for days. Every copy was stored, fresh and keyed to the
  // serving build, and every request fell through to the container because the read validated whatever shape D1
  // handed back while the write had validated a fresh ArrayBuffer. A driver that returns a string or a byte array
  // must not turn a good copy into "invalid body".
  it("serves a copy whose stored body came back as a string or a byte array rather than an ArrayBuffer", async () => {
    const asString = { [snapshotKey("b1", "India")]: { body: goodJson() as unknown as ArrayBuffer, storedAt: NOW - 60_000, contentType: "application/json" } };
    const fromString = await servePageSnapshot(new Request(url), context(store(asString)));
    expect(fromString?.status).toBe(200);
    expect(await fromString?.text()).toBe(goodJson());

    const asBytes = { [snapshotKey("b1", "India")]: { body: new TextEncoder().encode(goodJson()) as unknown as ArrayBuffer, storedAt: NOW - 60_000, contentType: "application/json" } };
    const fromBytes = await servePageSnapshot(new Request(url), context(store(asBytes)));
    expect(fromBytes?.status).toBe(200);
    expect(await fromBytes?.text()).toBe(goodJson());

    const asArray = { [snapshotKey("b1", "India")]: { body: Array.from(new TextEncoder().encode(goodJson())) as unknown as ArrayBuffer, storedAt: NOW - 60_000, contentType: "application/json" } };
    const fromArray = await servePageSnapshot(new Request(url), context(store(asArray)));
    expect(fromArray?.status).toBe(200);
  });

  it("refuses an old copy rather than serving it as live", async () => {
    const rows = { [snapshotKey("b1", "India")]: { body: page(), storedAt: NOW - SNAPSHOT_MAX_AGE_MS - 1, contentType: null } };
    expect(await servePageSnapshot(new Request(url), context(store(rows)))).toBeNull();
  });

  it("answers nothing for a filtered view, a signed-in request, or a build with no copy", async () => {
    const rows = { [snapshotKey("b1", "India")]: { body: page(), storedAt: NOW, contentType: null } };
    const s = store(rows);
    expect(await servePageSnapshot(new Request("https://skipwait.me/api/jobs/results?offset=0&location=India&q=engineer"), context(s))).toBeNull();
    expect(await servePageSnapshot(new Request(url, { headers: { authorization: "Bearer t" } }), context(s))).toBeNull();
    expect(await servePageSnapshot(new Request(url), context(store({})))).toBeNull();
    expect(await servePageSnapshot(new Request(url), context(null))).toBeNull();
  });
});

describe("warming the copies", () => {
  it("stores each country's page and the no-location page, and reports a refusal without storing", async () => {
    const s = store({});
    const seen: string[] = [];
    const results = await warmPageSnapshots({
      store: s, countries: ["India", "Germany"], buildId: "b1", origin: "https://skipwait.me", now: () => NOW,
      fetchPage: async url => {
        seen.push(url);
        if (url.includes("Germany")) return new Response("no", { status: 500 });
        return new Response(goodJson(), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    expect(seen[0]).toBe("https://skipwait.me/api/jobs/results?offset=0");
    expect(seen[1]).toContain("location=India");
    expect(results.map(r => [r.country, r.stored])).toEqual([[null, true], ["India", true], ["Germany", false]]);
    expect(s.writes.map(w => w.key)).toEqual([snapshotKey("b1", null), snapshotKey("b1", "India")]);
  });

  it("does nothing at all when the feature is off", async () => {
    const results = await warmPageSnapshots({ store: store({}), countries: [], buildId: "b1", origin: "https://skipwait.me", now: () => NOW, fetchPage: async () => new Response("x") });
    expect(results).toEqual([]);
  });
});

describe("storing the page the first visitor just received", () => {
  const page = () => new Response(goodJson(), { status: 200, headers: { "content-type": "application/json" } });
  const context = (s: SnapshotStore) => ({ store: s, buildId: "build-1", now: () => NOW });

  it("stores a 200 for the default page under this build and country, so the second visitor reads bytes", async () => {
    const s = store({});
    const request = new Request("https://skipwait.me/api/jobs/results?offset=0&location=India");
    await expect(storePageSnapshot(request, page(), context(s))).resolves.toBe(true);
    expect(s.writes.map(w => w.key)).toEqual([snapshotKey("build-1", "India")]);
  });

  it("stores nothing for a response that sets a cookie, a non-200, a filtered view or a signed-in request", async () => {
    const s = store({});
    const base = "https://skipwait.me/api/jobs/results?offset=0&location=India";
    const withCookie = new Response("x", { status: 200, headers: { "set-cookie": "a=b" } });
    await expect(storePageSnapshot(new Request(base), withCookie, context(s))).resolves.toBe(false);
    await expect(storePageSnapshot(new Request(base), new Response("x", { status: 500 }), context(s))).resolves.toBe(false);
    await expect(storePageSnapshot(new Request("https://skipwait.me/api/jobs/results?offset=50&location=India"), page(), context(s))).resolves.toBe(false);
    await expect(storePageSnapshot(new Request(base, { headers: { authorization: "Bearer t" } }), page(), context(s))).resolves.toBe(false);
    expect(s.writes).toEqual([]);
  });

  it("does nothing when the feature is off, and never throws into a visitor's request", async () => {
    const request = new Request("https://skipwait.me/api/jobs/results?offset=0&location=India");
    await expect(storePageSnapshot(request, page(), { store: null, buildId: "b", now: () => NOW })).resolves.toBe(false);
    const broken = { read: async () => null, write: async () => { throw new Error("D1 down"); } } as SnapshotStore;
    await expect(storePageSnapshot(request, page(), context(broken))).resolves.toBe(false);
  });
});

describe("rejecting an empty or invalid body (P0-jobs-snapshot-empty-body)", () => {
  const warming = (s: SnapshotStore, fetchPage: (url: string) => Promise<Response>) => warmPageSnapshots({
    store: s, countries: ["India"], buildId: "b1", origin: "https://skipwait.me", now: () => NOW, fetchPage,
  });

  it("does not store a 0-byte or invalid warm answer and says why", async () => {
    for (const [body, reason] of [
      [new Uint8Array(), "empty body"],
      ["not json", "invalid body"],
      [JSON.stringify({ jobs: [] }), "invalid body"],
    ] as const) {
      const s = store({});
      const results = await warming(s, async () => new Response(body, { status: 200, headers: { "content-type": "application/json" } }));
      expect(results.map(r => [r.country, r.stored, r.status, r.reason]))
        .toEqual([[null, false, 200, reason], ["India", false, 200, reason]]);
      expect(s.writes).toEqual([]);
    }
  });

  it("never overwrites a good stored copy with a bad warm body", async () => {
    const key = snapshotKey("b1", null);
    const good = page();
    const s = store({ [key]: { body: good, storedAt: NOW - 30_000, contentType: "application/json" } });
    const results = await warming(s, async () => new Response("<html>oops</html>", { status: 200 }));
    expect(results.every(r => !r.stored && r.reason === "invalid body")).toBe(true);
    expect(s.writes).toEqual([]);
    const kept = await s.read(key);
    expect(kept?.storedAt).toBe(NOW - 30_000);
    expect(await new Response(kept?.body).text()).toBe(goodJson());
  });

  it("does not serve an empty or invalid stored body", async () => {
    const url = "https://skipwait.me/api/jobs/results?offset=0&location=India";
    for (const body of [new ArrayBuffer(0), new TextEncoder().encode("not json").buffer, new TextEncoder().encode(JSON.stringify({ jobs: [] })).buffer]) {
      const rows = { [snapshotKey("b1", "India")]: { body, storedAt: NOW, contentType: "application/json" } };
      expect(await servePageSnapshot(new Request(url), { store: store(rows), buildId: "b1", now: () => NOW })).toBeNull();
    }
  });

  it("does not store an empty or invalid body from the first visitor", async () => {
    const s = store({});
    const request = new Request("https://skipwait.me/api/jobs/results?offset=0&location=India");
    for (const body of [new Uint8Array(), "not json", JSON.stringify({ jobs: [] })]) {
      await expect(storePageSnapshot(request, new Response(body, { status: 200 }), { store: s, buildId: "b1", now: () => NOW })).resolves.toBe(false);
    }
    expect(s.writes).toEqual([]);
  });
});

describe("PERF-first-api-cold-start: the directory copy", () => {
  const directoryJson = () => JSON.stringify({ companies: [{ slug: "acme", name: "Acme", initials: "AC", industry: "", location: "", functions: [], blurb: "", domains: ["acme.com"] }] });
  const directoryPage = () => new TextEncoder().encode(directoryJson()).buffer;
  const url = "https://skipwait.me/api/companies";
  const context = (s: SnapshotStore | null) => ({ store: s, buildId: "b1", now: () => NOW });

  it("separates builds in the directory key", () => {
    expect(directorySnapshotKey("abc123")).toBe("directory|abc123");
    expect(directorySnapshotKey("def456")).not.toBe(directorySnapshotKey("abc123"));
  });

  it("serves a fresh directory copy for the plain directory read with its age", async () => {
    const rows = { [directorySnapshotKey("b1")]: { body: directoryPage(), storedAt: NOW - 60_000, contentType: "application/json" } };
    const response = await servePageSnapshot(new Request(url), context(store(rows)));
    expect(response?.status).toBe(200);
    expect(response?.headers.get(SNAPSHOT_AGE_HEADER)).toBe("60");
    expect(await response?.text()).toBe(directoryJson());
  });

  it("refuses an old, missing, invalid or signed-in directory copy and a query string", async () => {
    const fresh = { [directorySnapshotKey("b1")]: { body: directoryPage(), storedAt: NOW, contentType: null } };
    expect(await servePageSnapshot(new Request(url), context(store({ [directorySnapshotKey("b1")]: { body: directoryPage(), storedAt: NOW - SNAPSHOT_MAX_AGE_MS - 1, contentType: null } })))).toBeNull();
    expect(await servePageSnapshot(new Request(url), context(store({})))).toBeNull();
    expect(await servePageSnapshot(new Request(url, { headers: { authorization: "Bearer t" } }), context(store(fresh)))).toBeNull();
    expect(await servePageSnapshot(new Request("https://skipwait.me/api/companies?q=x"), context(store(fresh)))).toBeNull();
    const bad = { [directorySnapshotKey("b1")]: { body: new TextEncoder().encode(JSON.stringify({ companies: "nope" })).buffer, storedAt: NOW, contentType: null } };
    expect(await servePageSnapshot(new Request(url), context(store(bad)))).toBeNull();
  });

  it("stores the directory answer the first visitor received and rejects a bad body", async () => {
    const s = store({});
    const ok = new Response(directoryJson(), { status: 200, headers: { "content-type": "application/json" } });
    await expect(storePageSnapshot(new Request(url), ok, context(s))).resolves.toBe(true);
    expect(s.writes.map(w => w.key)).toEqual([directorySnapshotKey("b1")]);
    const bad = new Response(JSON.stringify({ companies: "nope" }), { status: 200 });
    await expect(storePageSnapshot(new Request(url), bad, context(store({})))).resolves.toBe(false);
  });

  it("warms the directory once and reports a refusal without storing", async () => {
    const s = store({});
    const seen: string[] = [];
    const result = await warmDirectorySnapshot({
      store: s, buildId: "b1", origin: "https://skipwait.me", now: () => NOW,
      fetchPage: async u => { seen.push(u); return new Response(directoryJson(), { status: 200, headers: { "content-type": "application/json" } }); },
    });
    expect(seen).toEqual(["https://skipwait.me/api/companies"]);
    expect(result).toMatchObject({ stored: true, status: 200 });
    expect(s.writes.map(w => w.key)).toEqual([directorySnapshotKey("b1")]);
    const refused = await warmDirectorySnapshot({ store: store({}), buildId: "b1", origin: "https://skipwait.me", now: () => NOW, fetchPage: async () => new Response("no", { status: 500 }) });
    expect(refused).toMatchObject({ stored: false, status: 500 });
    const invalid = await warmDirectorySnapshot({ store: store({}), buildId: "b1", origin: "https://skipwait.me", now: () => NOW, fetchPage: async () => new Response(JSON.stringify({ companies: "nope" }), { status: 200 }) });
    expect(invalid).toMatchObject({ stored: false, reason: "invalid body" });
  });
});

describe("a burst of reads writes once per source (JOBS-read-write-coalescing)", () => {
  const page = () => new Response(goodJson(), { status: 200, headers: { "content-type": "application/json" } });
  const context = (s: SnapshotStore) => ({ store: s, buildId: "build-1", now: () => NOW });
  const request = (location = "India") => new Request(`https://skipwait.me/api/jobs/results?offset=0&location=${location}`);

  it("turns eight concurrent reads of one source into exactly one write", async () => {
    const s = store({});
    let release: () => void = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    const gated: SnapshotStore = { ...s, async write(key, body, contentType, storedAt) { await gate; await s.write(key, body, contentType, storedAt); } };
    const reads = Array.from({ length: 8 }, () => storePageSnapshot(request(), page(), context(gated)));
    release();
    const results = await Promise.all(reads);
    expect(s.writes.map(w => w.key)).toEqual([snapshotKey("build-1", "India")]);
    expect(results.every(stored => stored === true)).toBe(true);
  });

  it("still writes once per source when the reads are for different countries", async () => {
    const s = store({});
    const countries = ["India", "Canada", "Germany", "Brazil"];
    const results = await Promise.all(countries.map(country => storePageSnapshot(request(country), page(), context(s))));
    expect(results.every(stored => stored === true)).toBe(true);
    expect(s.writes.map(w => w.key).sort()).toEqual(countries.map(country => snapshotKey("build-1", country)).sort());
  });

  it("does not suppress the next read: a later one writes again", async () => {
    const s = store({});
    await expect(storePageSnapshot(request(), page(), context(s))).resolves.toBe(true);
    await expect(storePageSnapshot(request(), page(), context(s))).resolves.toBe(true);
    expect(s.writes).toHaveLength(2);
  });

  it("empties the in-flight map when the write finishes or fails, so one bad write cannot wedge a source", async () => {
    snapshotWritesInFlight.clear();
    const broken = { read: async () => null, write: async () => { throw new Error("D1 down"); } } as SnapshotStore;
    await expect(storePageSnapshot(request(), page(), context(broken))).resolves.toBe(false);
    expect(snapshotWritesInFlight.size).toBe(0);
    const s = store({});
    await expect(storePageSnapshot(request(), page(), context(s))).resolves.toBe(true);
    expect(s.writes).toHaveLength(1);
  });

  it("joins the running write rather than starting a second, and reports its result", async () => {
    const inFlight = new Map<string, Promise<boolean>>();
    let started = 0;
    const slow = async () => { started += 1; await new Promise(resolve => setTimeout(resolve, 5)); return true; };
    const results = await Promise.all([
      coalesceSnapshotWrite("k", slow, inFlight),
      coalesceSnapshotWrite("k", slow, inFlight),
      coalesceSnapshotWrite("k", slow, inFlight),
    ]);
    expect(started).toBe(1);
    expect(results).toEqual([true, true, true]);
    expect(inFlight.size).toBe(0);
  });
});
