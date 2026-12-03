import { describe, expect, it, vi } from "vitest";
import {
  COMPANY_SEO_ENABLED, COMPANY_SEO_MAX_AGE_MS, COMPANY_SEO_MAX_BYTES,
  createCompanySeoDocumentSchema, createCompanySeoPublicationSchema,
} from "../shared/companySeo";
import {
  createCompanySeoSnapshotSchema, parseCompanySeoSnapshot, serializeCompanySeoSnapshot,
  type CompanySeoSnapshotInput,
} from "./companySeoSnapshot";

const NOW = Date.parse("2026-12-03T12:00:00.000Z");
const iso = (time: number) => new Date(time).toISOString();
const ERROR = "Invalid company SEO snapshot";
const PINNED_DIGEST = "4364ddf46a89b1bda6e31631de7c54fbc915c11c95b6cf8085fc0f4d3f9af696";
function ready(): CompanySeoSnapshotInput {
  return {
    version: 1, state: "ready", identity: { kind: "directory", slug: "cedar-labs", domain: "cedar-labs.com" },
    canonicalPath: "/explore/cedar-labs", name: "Cedar Labs", officialWebsite: "https://cedar-labs.com/careers",
    jobs: [{ id: "public-role-1", sourceKey: "careers", title: "Platform engineer", locations: ["Remote"],
      level: 4, jobFunction: "Engineering", publishedAt: iso(NOW - 86_400_000), applyUrl: "https://boards.cedar-ats.com/cedar-labs/jobs/role-1" }],
    sources: [{ key: "careers", provider: "greenhouse", boardUrl: "https://boards.cedar-ats.com/cedar-labs", checkedAt: iso(NOW - 60_000) }],
    checkedAt: iso(NOW - 60_000), total: 1, truncated: false, generatedAt: iso(NOW), validUntil: iso(NOW + 60_000),
  };
}
function rejectInput(patch: object) {
  expect(() => serializeCompanySeoSnapshot(Object.assign(ready(), patch), NOW)).toThrow(ERROR);
}
function rejectStored(value: object | string) {
  expect(() => parseCompanySeoSnapshot(value, NOW)).toThrow(ERROR);
  if (typeof value === "object") expect(createCompanySeoSnapshotSchema(() => NOW).safeParse(value).success).toBe(false);
}

describe("healthy aggregate-free company SEO snapshots", () => {
  it("roundtrips ready, empty and worldwide evidence without activating anything", () => {
    const empty: CompanySeoSnapshotInput = { ...ready(), state: "empty", jobs: [], sources: [], total: 0 };
    const world: CompanySeoSnapshotInput = { ...ready(), identity: { kind: "worldwide", domain: "cedar-labs.com" }, canonicalPath: "/companies/cedar-labs.com" };
    for (const input of [ready(), empty, world]) {
      const { payload, json, digest } = serializeCompanySeoSnapshot(input, NOW);
      expect(payload).toEqual({ ...input, digest });
      expect(parseCompanySeoSnapshot(json, NOW)).toEqual(payload);
      expect(parseCompanySeoSnapshot(payload, NOW)).toEqual(payload);
      expect(createCompanySeoSnapshotSchema(() => NOW).parse(payload)).toEqual(payload);
      expect(Object.keys(payload)).toEqual(["version", "state", "identity", "canonicalPath", "name", "officialWebsite", "jobs", "sources", "checkedAt", "total", "truncated", "generatedAt", "validUntil", "digest"]);
      expect(createCompanySeoDocumentSchema(() => NOW).safeParse({ ...payload, presence: "unknown", indexable: input.state === "ready" }).success).toBe(true);
    }
    expect(COMPANY_SEO_ENABLED).toBe(false);
  });
  it("pins the exact SHA-256 content digest and canonical nested field order", () => {
    const original = serializeCompanySeoSnapshot(ready(), NOW);
    expect(original.digest).toBe(PINNED_DIGEST);
    expect(original.payload.digest).toBe(PINNED_DIGEST);
    const input = ready();
    const { version, state, ...rest } = input;
    const reordered: CompanySeoSnapshotInput = { ...rest, state, version,
      identity: { domain: "cedar-labs.com", slug: "cedar-labs", kind: "directory" },
      jobs: input.jobs.map(job => ({ applyUrl: job.applyUrl, publishedAt: job.publishedAt, jobFunction: job.jobFunction, level: job.level,
        locations: job.locations, title: job.title, sourceKey: job.sourceKey, id: job.id })),
      sources: input.sources.map(source => ({ checkedAt: source.checkedAt, boardUrl: source.boardUrl, provider: source.provider, key: source.key })),
    };
    expect(serializeCompanySeoSnapshot(reordered, NOW)).toEqual(original);
    const stored = Object.fromEntries(Object.entries({ ...original.payload, ...reordered }).reverse());
    expect(JSON.stringify(parseCompanySeoSnapshot(stored, NOW))).toBe(original.json);
  });
  it("keeps content stable through source/check/generation/expiry refresh and deterministic retry", () => {
    const input = ready();
    const first = serializeCompanySeoSnapshot(input, NOW);
    const refreshed = { ...input, checkedAt: iso(NOW), sources: input.sources.map(source => ({ ...source, checkedAt: iso(NOW + 30_000) })),
      generatedAt: iso(NOW + 60_000), validUntil: iso(NOW + 120_000) };
    expect(serializeCompanySeoSnapshot(refreshed, NOW + 60_000).digest).toBe(first.digest);
    expect(serializeCompanySeoSnapshot(refreshed, NOW + 60_000).json).not.toBe(first.json);
    expect(serializeCompanySeoSnapshot(input, NOW)).toEqual(first);
  });
  it.each([
    ["name", { name: "Cedar Research" }], ["website", { officialWebsite: "https://cedar-labs.com/jobs" }],
    ["canonical identity", { identity: { kind: "directory", slug: "cedar-research", domain: "cedar-labs.com" }, canonicalPath: "/explore/cedar-research" }],
    ["official domain", { identity: { kind: "worldwide", domain: "cedar-research.com" }, canonicalPath: "/companies/cedar-research.com", officialWebsite: "https://cedar-research.com" }],
    ["total/truncation", { total: 2, truncated: true }],
    ["state", { state: "empty", jobs: [], total: 0 }],
  ])("changes digest for real company content: %s", (_name, patch) => {
    expect(serializeCompanySeoSnapshot(Object.assign(ready(), patch), NOW).digest).not.toBe(PINNED_DIGEST);
  });
  it("hashes every public job field and source identity/content, preserving list ordering", () => {
    const input = ready(), job = input.jobs[0], source = input.sources[0];
    for (const change of [{ id: "role-2" }, { title: "Senior engineer" }, { locations: ["Bengaluru", "Remote"] }, { level: 5 },
      { jobFunction: null }, { publishedAt: null }, { applyUrl: "https://cedar-labs.com/jobs/1" }]) {
      expect(serializeCompanySeoSnapshot({ ...input, jobs: [{ ...job, ...change }] }, NOW).digest).not.toBe(PINNED_DIGEST);
    }
    for (const changed of [{ ...source, provider: "lever" as const }, { ...source, boardUrl: `${source.boardUrl}/jobs` }])
      expect(serializeCompanySeoSnapshot({ ...input, sources: [changed] }, NOW).digest).not.toBe(PINNED_DIGEST);
    expect(serializeCompanySeoSnapshot({ ...input, sources: [{ ...source, key: "new-source" }], jobs: [{ ...job, sourceKey: "new-source" }] }, NOW).digest).not.toBe(PINNED_DIGEST);
    const multiple = { ...input, jobs: [job, { ...job, id: "role-2" }], sources: [source, { ...source, key: "second", boardUrl: "https://careers.cedar-labs.com" }], total: 2 };
    const digest = serializeCompanySeoSnapshot(multiple, NOW).digest;
    expect(serializeCompanySeoSnapshot({ ...multiple, jobs: [...multiple.jobs].reverse() }, NOW).digest).not.toBe(digest);
    expect(serializeCompanySeoSnapshot({ ...multiple, sources: [...multiple.sources].reverse() }, NOW).digest).not.toBe(digest);
    const locations = { ...input, jobs: [{ ...job, locations: ["Remote", "Bengaluru"] }] };
    expect(serializeCompanySeoSnapshot({ ...locations, jobs: [{ ...job, locations: ["Bengaluru", "Remote"] }] }, NOW).digest)
      .not.toBe(serializeCompanySeoSnapshot(locations, NOW).digest);
  });
  it.each(["presence", "demand", "indexable", "userId", "email", "referrerId", "referrerCount", "capacity", "plan", "wallet", "request", "resume", "privateTarget", "descriptionHtml", "rawBody"])("rejects %s before projection at every object boundary", key => {
    const input = ready(), payload = serializeCompanySeoSnapshot(input, NOW).payload, extra = { [key]: "PRIVATE_SENTINEL" };
    rejectInput(extra);
    for (const value of [{ ...payload, ...extra }, { ...payload, identity: { ...payload.identity, ...extra } },
      { ...payload, jobs: [{ ...payload.jobs[0], ...extra }] }, { ...payload, sources: [{ ...payload.sources[0], ...extra }] }]) rejectStored(value);
  });
  it("rejects failure states, unknown versions, strict nested data and contradictory totals/references", () => {
    const input = ready(), job = input.jobs[0], source = input.sources[0];
    for (const patch of [{ version: 2 }, { state: "unavailable" }, { state: "not_found" }, { checkedAt: null }, { total: null },
      { canonicalPath: "/explore/wrong" }, { name: "x".repeat(161) }, { total: 0 }, { total: 2 }, { truncated: true },
      { jobs: [] }, { sources: [] }, { jobs: [job, job], total: 2 }, { sources: [source, source] },
      { jobs: [{ ...job, sourceKey: "missing" }] }, { jobs: [{ ...job, level: "Senior" }] },
      { jobs: [{ ...job, jobFunction: "Invented team" }] }, { state: "empty", total: 0 },
      { identity: { ...input.identity, secret: undefined } }, { jobs: [{ ...job, secret: undefined }] },
      { sources: [{ ...source, secret: undefined }] }, { digest: PINNED_DIGEST }]) rejectInput(patch);
  });
  it("verifies digest on schema/object/string reads and never echoes malformed or private input", () => {
    const { payload } = serializeCompanySeoSnapshot(ready(), NOW);
    for (const value of [{ ...payload, name: "Tampered" }, { ...payload, digest: "a".repeat(64) }, { ...payload, digest: PINNED_DIGEST.toUpperCase() },
      { ...payload, jobs: [{ ...payload.jobs[0], title: "Tampered" }] }, { ...payload, sources: [{ ...payload.sources[0], provider: "lever" }] }]) {
      rejectStored(value); rejectStored(JSON.stringify(value));
    }
    for (const value of ["PRIVATE_SENTINEL", "{\"secret\":", "null", "1", '"text"', "[]"]) {
      try { parseCompanySeoSnapshot(value, NOW); throw new Error("Unexpected acceptance"); }
      catch (error) { expect(error).toBeInstanceOf(Error); expect(error instanceof Error && error.message).toBe(ERROR); }
    }
  });
  it("rejects non-JSON own values, hidden/symbol properties, accessors, prototypes, cycles and sparse arrays", () => {
    const { payload } = serializeCompanySeoSnapshot(ready(), NOW);
    const getter = vi.fn(() => "PRIVATE_SENTINEL");
    const cycle = { ...payload }; Object.assign(cycle, { cycle });
    const sparse = [...payload.jobs]; delete sparse[0];
    for (const value of [{ ...payload, extra: undefined }, { ...payload, extra: () => 1 }, { ...payload, extra: BigInt(1) },
      { ...payload, total: NaN }, { ...payload, total: Infinity }, { ...payload, jobs: sparse }, cycle,
      Object.assign(Object.create({ privateTarget: "PRIVATE_SENTINEL" }), payload),
      Object.defineProperty({ ...payload }, "hidden", { value: "PRIVATE_SENTINEL" }), { ...payload, [Symbol("private")]: "PRIVATE_SENTINEL" },
      Object.defineProperty({ ...payload }, "extra", { enumerable: true, get: getter }),
      { ...payload, jobs: Object.assign([...payload.jobs], { secret: undefined }) },
      { ...payload, sources: [{ ...payload.sources[0], checkedAt: new Date(NOW) }] },
      { ...payload, toJSON: () => payload }]) rejectStored(value);
    expect(getter).not.toHaveBeenCalled();
    rejectInput({ extra: undefined }); rejectInput({ extra: () => "PRIVATE_SENTINEL" });
  });
  it("rejects descriptor-spoofing proxies without throwing or executing their hidden getter", () => {
    const getter = vi.fn(() => { throw new Error("PRIVATE_SENTINEL"); });
    function spoof<T extends { name: string }>(target: T): T {
      Object.defineProperty(target, "name", { configurable: true, enumerable: true, get: getter });
      return new Proxy(target, { getOwnPropertyDescriptor(object, key) {
        return key === "name" ? { configurable: true, enumerable: true, writable: true, value: "Cedar Labs" }
          : Reflect.getOwnPropertyDescriptor(object, key);
      } });
    }
    const payload = spoof(serializeCompanySeoSnapshot(ready(), NOW).payload);
    const schema = createCompanySeoSnapshotSchema(() => NOW);
    expect(() => schema.safeParse(payload)).not.toThrow();
    expect(schema.safeParse(payload).success).toBe(false);
    expect(() => parseCompanySeoSnapshot(payload, NOW)).toThrow(new RegExp(`^${ERROR}$`));
    expect(() => serializeCompanySeoSnapshot(spoof(ready()), NOW)).toThrow(new RegExp(`^${ERROR}$`));
    expect(getter).not.toHaveBeenCalled();
  });
  it("rejects root and nested proxies before ownKeys can conceal configurable private fields", () => {
    const ownKeys = vi.fn((target: object) => Reflect.ownKeys(target).filter(key => key !== "privateTarget"));
    function concealed<T extends object>(target: T): T {
      Object.defineProperty(target, "privateTarget", { configurable: true, enumerable: true, value: "PRIVATE_SENTINEL" });
      return new Proxy(target, { ownKeys });
    }
    const { payload } = serializeCompanySeoSnapshot(ready(), NOW), job = payload.jobs[0], source = payload.sources[0];
    for (const value of [new Proxy(payload, {}), concealed({ ...payload }),
      { ...payload, identity: concealed({ ...payload.identity }) }, { ...payload, jobs: [concealed({ ...job })] },
      { ...payload, sources: [concealed({ ...source })] }, { ...payload, jobs: concealed([...payload.jobs]) },
      { ...payload, sources: concealed([...payload.sources]) }, { ...payload, jobs: [{ ...job, locations: concealed([...job.locations]) }] }])
      rejectStored(value);
    const revoked = Proxy.revocable(payload, {}); revoked.revoke(); rejectStored(revoked.proxy);
    expect(ownKeys).not.toHaveBeenCalled();
    expect(parseCompanySeoSnapshot(JSON.stringify(payload), NOW)).toEqual(payload);
  });
});

describe("shared evidence, time and UTF-8 bounds", () => {
  it("accepts validity up to six hours and rejects the exact expiration instant", () => {
    const input = ready();
    const boundary = { ...input, checkedAt: iso(NOW), sources: input.sources.map(source => ({ ...source, checkedAt: iso(NOW) })), validUntil: iso(NOW + COMPANY_SEO_MAX_AGE_MS) };
    const { payload } = serializeCompanySeoSnapshot(boundary, NOW);
    expect(parseCompanySeoSnapshot(payload, NOW + COMPANY_SEO_MAX_AGE_MS - 1)).toEqual(payload);
    expect(() => parseCompanySeoSnapshot(payload, NOW + COMPANY_SEO_MAX_AGE_MS)).toThrow(ERROR);
    const checkedAt = iso(NOW - COMPANY_SEO_MAX_AGE_MS + 1);
    expect(serializeCompanySeoSnapshot({ ...input, checkedAt, sources: input.sources.map(source => ({ ...source, checkedAt })), validUntil: iso(NOW + 1) }, NOW).payload.checkedAt).toBe(checkedAt);
  });
  it("evaluates the injected clock per parse and rejects nonfinite clocks", () => {
    let clock = NOW;
    const schema = createCompanySeoSnapshotSchema(() => clock), { payload } = serializeCompanySeoSnapshot(ready(), NOW);
    expect(schema.safeParse(payload).success).toBe(true);
    clock += 60_000;
    expect(schema.safeParse(payload).success).toBe(false);
    for (const now of [NaN, Infinity, -Infinity]) {
      expect(() => serializeCompanySeoSnapshot(ready(), now)).toThrow(ERROR);
      expect(() => parseCompanySeoSnapshot(payload, now)).toThrow(ERROR);
    }
  });
  it("fails closed on future, stale, unordered and contradictory checks or posted times", () => {
    const { payload } = serializeCompanySeoSnapshot(ready(), NOW);
    for (const patch of [{ generatedAt: iso(NOW + 1) }, { generatedAt: iso(NOW - 60_001) },
      { validUntil: iso(NOW) }, { validUntil: iso(NOW - 1) }, { validUntil: iso(NOW + COMPANY_SEO_MAX_AGE_MS) },
      { checkedAt: iso(NOW + 1) }, { checkedAt: iso(NOW - COMPANY_SEO_MAX_AGE_MS) },
      { checkedAt: iso(NOW - COMPANY_SEO_MAX_AGE_MS - 1) },
      { sources: [{ ...payload.sources[0], checkedAt: iso(NOW + 1) }] },
      { sources: [{ ...payload.sources[0], checkedAt: iso(NOW - 60_001) }] }]) rejectStored({ ...payload, ...patch });
    rejectInput({ jobs: [{ ...ready().jobs[0], publishedAt: iso(NOW - 59_999) }] });
  });
  it.each(["javascript:alert(1)", "https://user:pass@cedar-labs.com/job", "http://127.0.0.1/job", "http://[::1]/job",
    "https://corp.local/job", "https://careers.gmail.com/job", "https://cedar-labs.com:8443/job", "https://cedar-labs.com/%2fprivate"])("rejects unsafe website/source/apply URLs: %s", url => {
    rejectInput({ officialWebsite: url }); rejectInput({ sources: [{ ...ready().sources[0], boardUrl: url }] });
    rejectInput({ jobs: [{ ...ready().jobs[0], applyUrl: url }] });
  });
  it("enforces official-domain, exact canonical and checked board path containment", () => {
    for (const url of ["https://cedar-labs.com.attacker.com/job", "https://boards.cedar-ats.com/other/jobs/1", "https://boards.cedar-ats.com/cedar-labs-evil/1"])
      rejectInput({ jobs: [{ ...ready().jobs[0], applyUrl: url }] });
    rejectInput({ officialWebsite: "https://another-company.com" });
    const input = ready();
    expect(serializeCompanySeoSnapshot({ ...input, jobs: [{ ...input.jobs[0], applyUrl: "https://careers.cedar-labs.com/1" }] }, NOW).payload.state).toBe("ready");
  });
  it("bounds serialized UTF-8 including the eventual public document and publication wrapper", () => {
    const input = ready();
    input.jobs = Array.from({ length: 50 }, (_, i) => ({ ...input.jobs[0], id: `public-${i}`, locations: Array.from({ length: 20 }, () => "x".repeat(200)) }));
    input.total = 50;
    const initial = serializeCompanySeoSnapshot(input, NOW).payload;
    const wrap = (payload: typeof initial) => ({ version: 1, document: { ...payload, presence: "unknown", indexable: true }, lastmod: payload.generatedAt });
    let remaining = COMPANY_SEO_MAX_BYTES - Buffer.byteLength(JSON.stringify(wrap(initial)), "utf8");
    expect(remaining).toBeGreaterThan(0);
    for (const job of input.jobs) job.locations = job.locations.map(location => {
      const count = Math.min(remaining, location.length); remaining -= count;
      return "é".repeat(count) + "x".repeat(location.length - count);
    });
    expect(remaining).toBe(0);
    const { payload, json } = serializeCompanySeoSnapshot(input, NOW);
    expect(Buffer.byteLength(JSON.stringify(wrap(payload)), "utf8")).toBe(COMPANY_SEO_MAX_BYTES);
    expect(Buffer.byteLength(json, "utf8")).toBeLessThan(COMPANY_SEO_MAX_BYTES);
    expect(createCompanySeoPublicationSchema(() => NOW).safeParse(wrap(payload)).success).toBe(true);
    expect(parseCompanySeoSnapshot(json, NOW)).toEqual(payload);
    input.jobs[0].title += "x";
    expect(() => serializeCompanySeoSnapshot(input, NOW)).toThrow(ERROR);
    input.jobs = input.jobs.map(job => ({ ...job, locations: Array.from({ length: 20 }, () => "界".repeat(200)) }));
    expect(JSON.stringify(input).length).toBeLessThan(COMPANY_SEO_MAX_BYTES);
    expect(Buffer.byteLength(JSON.stringify(input), "utf8")).toBeGreaterThan(COMPANY_SEO_MAX_BYTES);
    expect(() => serializeCompanySeoSnapshot(input, NOW)).toThrow(ERROR);
  });
  it("reserves canonical DATETIME(3) lastmod bytes even when generatedAt omits milliseconds", () => {
    const input = { ...ready(), generatedAt: "2026-12-03T12:00:00Z" };
    expect(serializeCompanySeoSnapshot(input, NOW).digest).toBe(PINNED_DIGEST);
    input.jobs = Array.from({ length: 50 }, (_, i) => ({ ...input.jobs[0], id: `public-${i}`, locations: Array.from({ length: 20 }, () => "x".repeat(200)) }));
    input.total = 50;
    const initial = serializeCompanySeoSnapshot(input, NOW).payload;
    const wrap = (payload: typeof initial, lastmod: string) => ({ version: 1, document: { ...payload, presence: "unknown", indexable: true }, lastmod });
    const canonicalLastmod = iso(Date.parse(input.generatedAt));
    let remaining = COMPANY_SEO_MAX_BYTES - Buffer.byteLength(JSON.stringify(wrap(initial, input.generatedAt)), "utf8");
    expect(remaining).toBeGreaterThan(0);
    for (const job of input.jobs) job.locations = job.locations.map(location => {
      const count = Math.min(remaining, location.length); remaining -= count;
      return "é".repeat(count) + "x".repeat(location.length - count);
    });
    expect(remaining).toBe(0);
    const candidate = { ...input, digest: initial.digest };
    expect(Buffer.byteLength(JSON.stringify(wrap(candidate, input.generatedAt)), "utf8")).toBe(COMPANY_SEO_MAX_BYTES);
    expect(Buffer.byteLength(JSON.stringify(wrap(candidate, canonicalLastmod)), "utf8")).toBe(COMPANY_SEO_MAX_BYTES + 4);
    expect(createCompanySeoPublicationSchema(() => NOW).safeParse(wrap(candidate, input.generatedAt)).success).toBe(true);
    expect(createCompanySeoPublicationSchema(() => NOW).safeParse(wrap(candidate, canonicalLastmod)).success).toBe(false);
    expect(() => serializeCompanySeoSnapshot(input, NOW)).toThrow(ERROR);
    input.jobs[0].title = input.jobs[0].title.slice(0, -4);
    const { payload, json } = serializeCompanySeoSnapshot(input, NOW);
    expect(payload.generatedAt).toBe(input.generatedAt);
    expect(Buffer.byteLength(JSON.stringify(wrap(payload, canonicalLastmod)), "utf8")).toBe(COMPANY_SEO_MAX_BYTES);
    expect(createCompanySeoPublicationSchema(() => NOW).safeParse(wrap(payload, canonicalLastmod)).success).toBe(true);
    expect(parseCompanySeoSnapshot(json, NOW)).toEqual(payload);
  });
  it("does not mutate or retain mutable input references, including frozen nested inputs", () => {
    const input = ready(), before = JSON.stringify(input);
    Object.freeze(input.identity);
    for (const job of input.jobs) { Object.freeze(job.locations); Object.freeze(job); }
    for (const source of input.sources) Object.freeze(source);
    Object.freeze(input.jobs); Object.freeze(input.sources); Object.freeze(input);
    const { payload } = serializeCompanySeoSnapshot(input, NOW);
    payload.jobs[0].title = "Changed output"; payload.sources[0].boardUrl = "https://other-company.com";
    expect(JSON.stringify(input)).toBe(before);
  });
});
