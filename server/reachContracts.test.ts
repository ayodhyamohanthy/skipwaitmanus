import { describe, expect, it } from "vitest";
import { companySearchResponseSchema, discoveredCompanySchema } from "../shared/companies";
import { searchResponseSchema } from "../shared/search";
import {
  reachCollectionDaySchema, reachCompanyDaySchema, reachDailySearcherSchema,
  reachResolutionReceiptSchema, reachResolutionResponseSchema,
} from "../shared/reach";

const dayUtc = "2026-12-01";
const companyKey = "directory:acme";
const counters = { resolvedSearches: 3, reachableSearches: 1, presentUnavailableSearches: 1, noReferrerSearches: 0, unknownSearches: 1 };
const companyDay = { dayUtc, companyKey, ...counters };
const receipt = { actionId: "7678abc1-49bd-4a13-a719-c79f112c9123", dayUtc, companyKey, evidence: "unknown", expiresAt: "2026-12-01T12:10:00.000Z" };
const searcher = { dayUtc, companyKey, searcherHash: "a".repeat(64), hashKeyEpoch: "b".repeat(64) };
const collection = { dayUtc, hashKeyEpoch: null, distinctState: "ok", startedAt: "2026-12-01T12:00:00.000Z" };

describe("minimal reach persistence boundaries", () => {
  it("round-trips the four dedicated row types without an actor FK or metadata", () => {
    expect(reachCompanyDaySchema.parse(companyDay)).toEqual(companyDay);
    expect(reachResolutionReceiptSchema.parse(receipt)).toEqual(receipt);
    expect(reachDailySearcherSchema.parse(searcher)).toEqual(searcher);
    expect(reachCollectionDaySchema.parse(collection)).toEqual(collection);
  });
  it.each(["userId", "canonicalPersonId", "query", "ip", "userAgent", "sessionId", "metadata", "url"])("rejects forbidden column %s on every row", field => {
    expect(reachCompanyDaySchema.safeParse({ ...companyDay, [field]: "private canary" }).success).toBe(false);
    expect(reachResolutionReceiptSchema.safeParse({ ...receipt, [field]: "private canary" }).success).toBe(false);
    expect(reachDailySearcherSchema.safeParse({ ...searcher, [field]: "private canary" }).success).toBe(false);
    expect(reachCollectionDaySchema.safeParse({ ...collection, [field]: "private canary" }).success).toBe(false);
  });
  it("keeps searcher hashes out of receipts and category totals exact", () => {
    expect(reachResolutionReceiptSchema.safeParse({ ...receipt, searcherHash: searcher.searcherHash }).success).toBe(false);
    expect(reachCompanyDaySchema.safeParse({ ...companyDay, resolvedSearches: 4 }).success).toBe(false);
    expect(reachCompanyDaySchema.safeParse({ ...companyDay, resolvedSearches: Number.MAX_SAFE_INTEGER, reachableSearches: Number.MAX_SAFE_INTEGER, unknownSearches: 1 }).success).toBe(false);
  });
  it("refuses invalid dates, digests, enums and cross-day timestamps", () => {
    expect(reachCompanyDaySchema.safeParse({ ...companyDay, dayUtc: "2026-02-30" }).success).toBe(false);
    expect(reachResolutionReceiptSchema.safeParse({ ...receipt, evidence: "available" }).success).toBe(false);
    expect(reachResolutionReceiptSchema.safeParse({ ...receipt, expiresAt: "2026-12-02T00:10:00.000Z" }).success).toBe(false);
    expect(reachDailySearcherSchema.safeParse({ ...searcher, searcherHash: "a".repeat(63) }).success).toBe(false);
    expect(reachDailySearcherSchema.safeParse({ ...searcher, hashKeyEpoch: "B".repeat(64) }).success).toBe(false);
    expect(reachCollectionDaySchema.safeParse({ ...collection, startedAt: "2026-12-02T00:00:00.000Z" }).success).toBe(false);
    expect(reachCollectionDaySchema.safeParse({ ...collection, distinctState: "unknown" }).success).toBe(false);
  });
  it("allows a midnight-crossing receipt only on its original action day", () => {
    expect(reachResolutionReceiptSchema.parse({ ...receipt, expiresAt: "2026-12-02T00:09:59.999Z" }).dayUtc).toBe(dayUtc);
  });
  it("returns only the neutral admission acknowledgment", () => {
    expect(reachResolutionResponseSchema.parse({ ok: true })).toEqual({ ok: true });
    expect(reachResolutionResponseSchema.safeParse({ ok: true, evidence: "none" }).success).toBe(false);
  });
});

describe("backward-compatible discovered response witnesses", () => {
  const discovered = { name: "Acme", domain: "acme.com", source: "wikidata" };
  const reachWitness = `${"a".repeat(80)}.${"b".repeat(64)}`;
  const search = { kind: "company-name", query: "Acme", companies: [], discovered: [discovered], jobLink: null, jobs: [], catalogState: "ok" };
  it("leaves an existing candidate and both responses unchanged when no witness is supplied", () => {
    expect(discoveredCompanySchema.parse(discovered)).toEqual(discovered);
    expect(companySearchResponseSchema.parse({ companies: [], discovered: [discovered] })).toEqual({ companies: [], discovered: [discovered] });
    expect(searchResponseSchema.parse(search)).toEqual(search);
  });
  it("preserves a bounded witness through both existing response parsers", () => {
    const candidates = [{ ...discovered, reachWitness }];
    expect(companySearchResponseSchema.parse({ companies: [], discovered: candidates }).discovered).toEqual(candidates);
    expect(searchResponseSchema.parse({ ...search, discovered: candidates }).discovered).toEqual(candidates);
    expect(searchResponseSchema.safeParse({ ...search, discovered: [{ ...discovered, reachWitness: "x".repeat(769) }] }).success).toBe(false);
  });
  it("does not add private measurement or witness fields to directory hits", () => {
    const directory = { slug: "acme", name: "Acme", initials: "A", primaryDomain: "acme.com", reachWitness };
    expect(companySearchResponseSchema.safeParse({ companies: [directory] }).success).toBe(false);
  });
});
