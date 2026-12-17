import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, companies, companyDomains, jobs, profiles, referralRequests, userBlocks, users, verifiedLoginAliases,
} from "../drizzle/schema";
import { prepareRequestShare, requestSharePublicationSchema } from "../shared/requestSharing";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";
import {
  readRequestShareEligibility, RequestShareEligibilityUnavailableError, requestSharePreviewFor,
  requestSharePublicationDigest, REQUEST_SHARE_PUBLICATION_VERSION, type RequestShareEligibilityInput,
} from "./requestShareEligibility";

const verifiedAt = new Date("2026-11-01T00:00:00.000Z");
const account = (id: number, canonicalPersonId: number | null, extra: Row = {}): Row =>
  ({ id, canonicalPersonId, suspended: false, email: `account-${id}@example.test`, ...extra });
const person = (id: number, extra: Row = {}): Row =>
  ({ id, suspended: false, reviewReason: null, normalizedVerifiedEmail: null, ...extra });
const alias = (canonicalUserId: number, canonicalPersonId: number, extra: Row = {}): Row =>
  ({ id: canonicalUserId, canonicalUserId, canonicalPersonId, normalizedVerifiedEmail: null, ...extra });
const requestRow: Row = { id: 91, jobId: 51, jobSeekerId: 1, status: "pending", waitingForCoverage: true,
  coverageHeldAt: null, idempotencyKey: "native-company-request" };
const jobRow: Row = { id: 51, company: "acme.example", title: "PRIVATE ORIGINAL TITLE", description: "Public job",
  referralRoleTitle: "Staff Engineer", isPrivateReferral: true, targetRoleUrl: "https://private.example/secret" };
const directory: Row = { id: 71, name: "Acme", status: "listed" };
const owner: RequestShareEligibilityInput = { mode: "owner", requestId: 91, userId: 2 };
const publicViewer: RequestShareEligibilityInput = { mode: "public", requestId: 91, viewerUserId: 3 };
const unavailable = { state: "unavailable" };
const seed: Seed = [
  [canonicalPeople, [person(10), person(20)]],
  [users, [account(1, 10), account(2, 10), account(3, 20), account(4, 20)]],
  [verifiedLoginAliases, [alias(1, 10), alias(2, 10), alias(3, 20), alias(4, 20)]],
  [referralRequests, [requestRow]], [jobs, [jobRow]], [companies, [directory]],
  [companyDomains, [{ id: 1, companyId: 71, domain: "acme.example" }, { id: 2, companyId: 71, domain: "acme-alternate.example" }]],
  [profiles, []], [userBlocks, []],
];
function fixture(replacements: Seed = []) {
  return createInMemoryDrizzle(seed.map(([table, rows]) => [table,
    replacements.find(([changed]) => changed === table)?.[1] ?? rows] as const));
}
async function read(replacements: Seed = [], input: RequestShareEligibilityInput = owner) {
  return readRequestShareEligibility(fixture(replacements).db, input);
}

describe("read-only request-share eligibility through the §3.1.1 witness chain", () => {
  it("authorizes an owner alias and extracts only the allowlisted company/role projection", async () => {
    const result = await read();
    expect(result).toEqual({ state: "eligible", requestId: 91, ownerUserId: 1, canonicalPersonId: 10,
      companyId: 71, companyDomain: "acme.example", companyDomains: ["acme.example", "acme-alternate.example"],
      publication: { companyName: "Acme", status: "pending", visibility: "waiting", kind: "company_request",
        role: { source: "presentation", title: "Staff Engineer" } } });
    if (result.state !== "eligible") throw new Error("Expected eligible fixture");
    expect(requestSharePublicationSchema.parse(result.publication)).toEqual(result.publication);
    expect(prepareRequestShare(result.publication).text).toBe("Anyone at Acme who can refer me for Staff Engineer? I'm on SkipWait.");
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|secret|example\.test|native-company-request/);
  });

  it("refuses a different canonical owner or an unknown request", async () => {
    expect(await read([], { mode: "owner", requestId: 91, userId: 3 })).toEqual(unavailable);
    expect(await read([], { mode: "owner", requestId: 92, userId: 2 })).toEqual(unavailable);
  });

  it.each([
    ["null canonicalPersonId", [[users, [account(1, null), account(2, 10), account(3, 20), account(4, 20)]]]],
    ["missing canonical person", [[canonicalPeople, [person(20)]]]],
    ["operator review", [[canonicalPeople, [person(10, { reviewReason: "ambiguous_verified_email" }), person(20)]]]],
    ["alias points at another person", [[verifiedLoginAliases, [alias(2, 20), alias(3, 20), alias(4, 20)]]]],
    ["extra alias points at unknown user", [[verifiedLoginAliases, [alias(1, 10), alias(2, 10), alias(99, 10), alias(3, 20), alias(4, 20)]]]],
  ] satisfies Array<[string, Seed]>)("never invents per-user ownership for %s", async (_label, rows) => {
    await expect(read(rows)).rejects.toBeInstanceOf(RequestShareEligibilityUnavailableError);
  });

  it.each([
    ["owner person suspended", [[canonicalPeople, [person(10, { suspended: true }), person(20)]]]],
    ["owner account suspended", [[users, [account(1, 10), account(2, 10, { suspended: true }), account(3, 20), account(4, 20)]]]],
    ["owner alias account suspended", [[users, [account(1, 10, { suspended: true }), account(2, 10), account(3, 20), account(4, 20)]]]],
  ] satisfies Array<[string, Seed]>)("denies %s", async (_label, rows) => {
    expect(await read(rows)).toEqual(unavailable);
  });

  it.each(["approved", "declined", "intro_made", "interview", "offer", "closed", "withdrawn"])("refuses %s requests", async status => {
    expect(await read([[referralRequests, [{ ...requestRow, status }]]])).toEqual(unavailable);
  });

  it.each([true, false])("accepts only pending waiting/visible state (waiting=%s)", async waitingForCoverage => {
    expect(await read([[referralRequests, [{ ...requestRow, waitingForCoverage }]]])).toMatchObject({
      state: "eligible", publication: { visibility: waitingForCoverage ? "waiting" : "visible" },
    });
  });

  it("treats a held request as not visible to referrers", async () => {
    expect(await read([[referralRequests, [{ ...requestRow, waitingForCoverage: true,
      coverageHeldAt: new Date("2026-12-01T00:00:00.000Z") }]]])).toMatchObject({
      state: "eligible", publication: { visibility: "waiting" },
    });
    expect(await read([[referralRequests, [{ ...requestRow, waitingForCoverage: false,
      coverageHeldAt: new Date("2026-12-01T00:00:00.000Z") }]]])).toMatchObject({
      state: "eligible", publication: { visibility: "waiting" },
    });
  });

  it.each([
    ["missing request idempotency key (private marker only)", { idempotencyKey: null }, {}],
    ["missing private backing-job marker (key only)", {}, { isPrivateReferral: false }],
    ["public job and legacy existing-job referral", { idempotencyKey: null }, { isPrivateReferral: false }],
    ["legacy sentinel title without native witness", { idempotencyKey: null }, { isPrivateReferral: false, title: "Role from shared job link" }],
  ] satisfies Array<[string, Row, Row]>)("refuses %s", async (_label, requestPatch, jobPatch) => {
    expect(await read([[referralRequests, [{ ...requestRow, ...requestPatch }]], [jobs, [{ ...jobRow, ...jobPatch }]]])).toEqual(unavailable);
  });

  it("uses presentation for every XP snapshot and never infers a catalog tag from title or URL", async () => {
    const result = await read([[jobs, [{ ...jobRow, referralRoleTitle: "Platform Engineer — 東京",
      targetRoleUrl: "https://boards.example.test/jobs/1" }]]]);
    expect(result).toMatchObject({ state: "eligible", publication: { role: { source: "presentation", title: "Platform Engineer — 東京" } } });
  });

  it.each([null, "", "   ", "Open referral request", "Role from shared job link", "an open role",
    "<b>Engineer</b>", "Engineer\nprivate", "Engineer\u0000", "Engineer\u202e", "https://private.example/role",
    "person@example.test", "A".repeat(201), " Leading", "Trailing "])(
    "turns missing, generic, sentinel or unsafe role snapshot %j into missing, never jobs.title or a URL", async referralRoleTitle => {
      const result = await read([[jobs, [{ ...jobRow, referralRoleTitle }]]]);
      expect(result).toMatchObject({ state: "eligible", publication: { role: { source: "missing" } } });
      if (result.state !== "eligible") throw new Error("Expected missing-title fixture");
      expect(prepareRequestShare(result.publication).roleTitle).toBe("an open role");
      expect(JSON.stringify(result)).not.toMatch(/PRIVATE ORIGINAL TITLE|private\.example/);
    },
  );

  it.each([
    ["unlisted company", [[companies, [{ ...directory, status: "hidden" }]]]],
    ["missing directory company", [[companies, []]]],
    ["missing directory domain", [[companyDomains, []]]],
    ["missing jobs row", [[jobs, []]]],
    ["unsafe directory company name", [[companies, [{ ...directory, name: "https://private.example" }]]]],
    ["company name is a URL address", [[companies, [{ ...directory, name: "person@example.test" }]]]],
    ["job.company is not a domain", [[jobs, [{ ...jobRow, company: "Acme" }]]]],
  ] satisfies Array<[string, Seed]>)("refuses %s", async (_label, rows) => {
    expect(await read(rows)).toEqual(unavailable);
  });

  it.each(["acme.example", "acme-alternate.example", "division.acme-alternate.example"])(
    "refuses historical own-employer requests through any alias/domain (%s)", async workEmailDomain => {
      expect(await read([[profiles, [{ id: 1, userId: 2, workEmailDomain, workEmailVerifiedAt: verifiedAt }]]])).toEqual(unavailable);
    },
  );

  it("ignores another person's employment and unverified employment, without taking a replay exception", async () => {
    expect(await read([[profiles, [
      { id: 1, userId: 2, workEmailDomain: "acme.example", workEmailVerifiedAt: null },
      { id: 2, userId: 3, workEmailDomain: "acme.example", workEmailVerifiedAt: verifiedAt },
    ]]])).toMatchObject({ state: "eligible" });
  });

  it("rechecks changes on the next read rather than caching eligibility", async () => {
    const f = fixture();
    expect(await readRequestShareEligibility(f.db, owner)).toMatchObject({ state: "eligible" });
    await f.db.update(jobs).set({ isPrivateReferral: false }).where(undefined);
    expect(await readRequestShareEligibility(f.db, owner)).toEqual(unavailable);
  });

  it("works within the caller's transaction and performs no writes", async () => {
    const f = fixture(), writes = [vi.spyOn(f.db, "insert"), vi.spyOn(f.db, "update"), vi.spyOn(f.db, "delete")];
    const before = seed.map(([table]) => f.rows(table));
    expect(await f.db.transaction(tx => readRequestShareEligibility(tx, owner))).toMatchObject({ state: "eligible" });
    for (const write of writes) expect(write).not.toHaveBeenCalled();
    expect(seed.map(([table]) => f.rows(table))).toEqual(before);
  });
});

describe("supplied-viewer checks never degrade to anonymous access", () => {
  it("allows an anonymous real request and an unblocked supplied viewer", async () => {
    expect(await read([], { mode: "public", requestId: 91 })).toMatchObject({ state: "eligible" });
    expect(await read([], publicViewer)).toMatchObject({ state: "eligible" });
  });

  it.each([[2, 4], [4, 2], [1, 3], [3, 1]])("denies a block in either direction across canonical aliases (%s -> %s)", async (blockerUserId, blockedUserId) => {
    expect(await read([[userBlocks, [{ id: 1, blockerUserId, blockedUserId }]]], publicViewer)).toEqual(unavailable);
  });

  it("does not treat an unrelated person's block as this pair's block", async () => {
    expect(await read([[userBlocks, [{ id: 1, blockerUserId: 3, blockedUserId: 99 }]]], publicViewer)).toMatchObject({ state: "eligible" });
  });

  it.each([
    ["supplied viewer has null canonical person", [[users, [account(1, 10), account(2, 10), account(3, null), account(4, 20)]]]],
    ["supplied viewer row missing", [[users, [account(1, 10), account(2, 10)]]]],
    ["supplied viewer person missing", [[canonicalPeople, [person(10)]]]],
    ["supplied viewer under operator review", [[canonicalPeople, [person(10), person(20, { reviewReason: "ambiguous" })]]]],
  ] satisfies Array<[string, Seed]>)("fails closed for %s", async (_label, rows) => {
    await expect(read(rows, publicViewer)).rejects.toBeInstanceOf(RequestShareEligibilityUnavailableError);
  });

  it.each([
    ["viewer person suspended", [[canonicalPeople, [person(10), person(20, { suspended: true })]]]],
    ["viewer account suspended", [[users, [account(1, 10), account(2, 10), account(3, 20, { suspended: true }), account(4, 20)]]]],
    ["viewer alias account suspended", [[users, [account(1, 10), account(2, 10), account(3, 20), account(4, 20, { suspended: true })]]]],
  ] satisfies Array<[string, Seed]>)("refuses %s", async (_label, rows) => {
    expect(await read(rows, publicViewer)).toEqual(unavailable);
  });

  it("keeps sandbox requests away from anonymous/real viewers and real requests away from demo aliases", async () => {
    const sandboxUsers = [account(1, 10, { email: SANDBOX_SEEKER_EMAIL }), account(2, 10), account(3, 20), account(4, 20)];
    expect(await read([[users, sandboxUsers]], { mode: "public", requestId: 91 })).toEqual(unavailable);
    expect(await read([[users, sandboxUsers]], publicViewer)).toEqual(unavailable);
    expect(await read([[verifiedLoginAliases, [alias(1, 10), alias(2, 10), alias(3, 20),
      alias(4, 20, { normalizedVerifiedEmail: SANDBOX_REFERRER_EMAIL })]]], publicViewer)).toEqual(unavailable);
    expect(await read([[users, [account(1, 10, { email: SANDBOX_SEEKER_EMAIL }), account(2, 10),
      account(3, 20, { email: SANDBOX_REFERRER_EMAIL }), account(4, 20)]]], publicViewer)).toMatchObject({ state: "eligible" });
    expect(await read([[users, sandboxUsers]], { mode: "owner", requestId: 91, userId: 2 })).toMatchObject({ state: "eligible" });
  });

  it.each([referralRequests, jobs, users, canonicalPeople, verifiedLoginAliases, companies, companyDomains, profiles, userBlocks])(
    "sanitizes a failed authorization read (%#) without anonymous fallback", async table => {
      const f = fixture(); f.failReads(table);
      const result = readRequestShareEligibility(f.db, publicViewer);
      await expect(result).rejects.toBeInstanceOf(RequestShareEligibilityUnavailableError);
      await expect(result).rejects.toMatchObject({ code: "temporarily_unavailable", message: "Request sharing is temporarily unavailable" });
      await result.catch(error => {
        expect(String(error)).not.toMatch(/ER_NO_SUCH_TABLE|select|example|PRIVATE|Table/);
        expect(error.cause).toBeUndefined();
      });
    });
});

describe("D-507 publication digest and exact preview", () => {
  const publication = { companyName: "Example Labs", status: "pending" as const, visibility: "waiting" as const,
    kind: "company_request" as const, role: { source: "presentation" as const, title: "Platform Engineer" } };
  const eligible = { state: "eligible" as const, requestId: 91, ownerUserId: 1, canonicalPersonId: 10, companyId: 71,
    companyDomain: "example.test", companyDomains: ["example.test"], publication };

  it("locks the versioned tuple and lowercase SHA-256 encoding", () => {
    const expected = createHash("sha256").update(JSON.stringify([
      "skipwait.request-share.publication.v1", 71, "Example Labs", "presentation", "Platform Engineer",
    ])).digest("hex");
    expect(REQUEST_SHARE_PUBLICATION_VERSION).toBe("skipwait.request-share.publication.v1");
    expect(requestSharePublicationDigest(eligible)).toBe(expected);
    expect(requestSharePublicationDigest(eligible)).toMatch(/^[a-f0-9]{64}$/);
  });

  it("changes with company id, company name, role source or role title, and not with non-public fields", () => {
    const base = requestSharePublicationDigest(eligible);
    expect(requestSharePublicationDigest({ ...eligible, companyId: 72 })).not.toBe(base);
    expect(requestSharePublicationDigest({ ...eligible, publication: { ...publication, companyName: "Example Labs Inc" } })).not.toBe(base);
    expect(requestSharePublicationDigest({ ...eligible, publication: { ...publication, role: { source: "presentation", title: "Senior Engineer" } } })).not.toBe(base);
    expect(requestSharePublicationDigest({ ...eligible, publication: { ...publication, role: { source: "missing" } } }))
      .toBe(createHash("sha256").update(JSON.stringify([
        "skipwait.request-share.publication.v1", 71, "Example Labs", "missing", "an open role",
      ])).digest("hex"));
    expect(requestSharePublicationDigest({ ...eligible, publication: { ...publication, visibility: "visible" } })).toBe(base);
  });

  it("prepares the exact preview byte-for-byte with the digest the create path expects", () => {
    const preview = requestSharePreviewFor(eligible);
    expect(preview).toEqual({
      companyName: "Example Labs", roleTitle: "Platform Engineer",
      text: "Anyone at Example Labs who can refer me for Platform Engineer? I'm on SkipWait.",
      publicationDigest: requestSharePublicationDigest(eligible),
    });
    expect(Object.keys(preview).sort()).toEqual(["companyName", "publicationDigest", "roleTitle", "text"]);
  });

  it("refuses invalid digest inputs rather than computing a malformed receipt", () => {
    expect(() => requestSharePublicationDigest({ ...eligible, companyId: 0 })).toThrow();
    expect(() => requestSharePublicationDigest({ ...eligible, publication: { ...publication, companyName: "<bad>" } })).toThrow();
  });
});
