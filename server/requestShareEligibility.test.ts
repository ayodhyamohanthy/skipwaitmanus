import { describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, companies, companyDomains, jobs, profiles, referralRequests, userBlocks, users, verifiedLoginAliases,
} from "../drizzle/schema";
import { prepareRequestShare, requestSharePublicationSchema } from "../shared/requestSharing";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";
import {
  readRequestShareEligibility, RequestShareEligibilityUnavailableError, type RequestShareEligibilityInput,
} from "./requestShareEligibility";

const verifiedAt = new Date("2026-11-01T00:00:00.000Z");
const account = (id: number, canonicalPersonId: number | null, extra: Row = {}): Row =>
  ({ id, canonicalPersonId, suspended: false, email: `account-${id}@example.test`, ...extra });
const person = (id: number, extra: Row = {}): Row =>
  ({ id, suspended: false, reviewReason: null, normalizedVerifiedEmail: null, ...extra });
const alias = (canonicalUserId: number, canonicalPersonId: number, extra: Row = {}): Row =>
  ({ id: canonicalUserId, canonicalUserId, canonicalPersonId, normalizedVerifiedEmail: null, ...extra });
const requestRow: Row = { id: 91, jobId: 51, jobSeekerId: 1, status: "pending", waitingForCoverage: true,
  idempotencyKey: "historic-request", personalPitch: "PRIVATE NOTE", referrerId: null };
const jobRow: Row = { id: 51, company: "acme.example", title: "PRIVATE ORIGINAL TITLE", description: "Public job",
  referralRoleTitle: "Staff Engineer", isPrivateReferral: false, targetRoleUrl: "https://private.example/secret" };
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
  return createInMemoryDrizzle(seed.map(([table, rows]) => [table, replacements.find(([changed]) => changed === table)?.[1] ?? rows]));
}
async function read(replacements: Seed = [], input: RequestShareEligibilityInput = owner) {
  return readRequestShareEligibility(fixture(replacements).db, input);
}

describe("read-only request-share eligibility through real Drizzle predicates", () => {
  it("authorizes an existing owner alias and exposes only the parsed publication plus internal IDs", async () => {
    const result = await read();
    expect(result).toEqual({ state: "eligible", requestId: 91, ownerUserId: 1, canonicalPersonId: 10,
      companyId: 71, companyDomain: "acme.example", companyDomains: ["acme.example", "acme-alternate.example"],
      publication: { companyName: "Acme", status: "pending", visibility: "waiting", isPrivate: false,
        role: { source: "presentation", title: "Staff Engineer" } } });
    if (result.state !== "eligible") throw new Error("Expected eligible fixture");
    expect(requestSharePublicationSchema.parse(result.publication)).toEqual(result.publication);
    expect(prepareRequestShare(result.publication).text).toBe("Anyone at Acme who can refer me for Staff Engineer? I'm on SkipWait.");
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|secret|example\.test/);
  });

  it("refuses a different canonical owner, including when the request ID is known", async () => {
    expect(await read([], { mode: "owner", requestId: 91, userId: 3 })).toEqual(unavailable);
    expect(await read([], { mode: "owner", requestId: 92, userId: 2 })).toEqual(unavailable);
  });

  it.for([
    [[users, [account(1, null), account(2, 10)]]],
    [[canonicalPeople, [person(20)]]],
    [[canonicalPeople, [person(10, { reviewReason: "ambiguous_verified_email" }), person(20)]]],
    [[verifiedLoginAliases, [alias(2, 20)]]],
    [[verifiedLoginAliases, [alias(99, 10)]]],
  ] satisfies Seed[])("never invents per-user ownership for missing or ambiguous canonical identity (%#)", async rows => {
    await expect(read(rows)).rejects.toBeInstanceOf(RequestShareEligibilityUnavailableError);
  });

  it.for([
    [[canonicalPeople, [person(10, { suspended: true }), person(20)]]],
    [[users, [account(1, 10, { suspended: true }), account(2, 10), account(3, 20), account(4, 20)]]],
    [[users, [account(1, 10), account(2, 10, { suspended: true }), account(3, 20), account(4, 20)]]],
  ] satisfies Seed[])("denies suspension of the owner person or any owner account (%#)", async rows => {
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

  it.each([
    { isPrivateReferral: true },
    { title: "Role from shared job link" },
    { description: "Private referral request routed from a Target Role URL." },
    { description: "Private referral request to this company, with no specific job selected." },
  ])("refuses current/legacy private targets despite a trusted presentation title: %j", async patch => {
    expect(await read([[jobs, [{ ...jobRow, ...patch }]]])).toEqual(unavailable);
  });

  it.each([null, "", "   "])("uses an open role for a missing snapshot (%j), never jobs.title or a URL", async referralRoleTitle => {
    const result = await read([[jobs, [{ ...jobRow, referralRoleTitle }]]]);
    expect(result).toMatchObject({ state: "eligible", publication: { role: { source: "missing" } } });
    if (result.state !== "eligible") throw new Error("Expected missing-title fixture");
    expect(prepareRequestShare(result.publication).roleTitle).toBe("an open role");
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE ORIGINAL TITLE|private\.example/);
  });

  it.each(["<b>Engineer</b>", "Engineer\nprivate", "https://private.example/role", "person@example.test", "A".repeat(201)])(
    "refuses unsafe trusted snapshots instead of publishing or repairing them: %j", async referralRoleTitle => {
      expect(await read([[jobs, [{ ...jobRow, referralRoleTitle }]]])).toEqual(unavailable);
    });

  it.for([
    [[companies, []]], [[companyDomains, []]], [[jobs, []]],
    [[companies, [{ ...directory, name: "https://private.example" }]]],
    [[companies, [{ ...directory, status: "hidden" }]]],
    [[jobs, [{ ...jobRow, company: "Acme" }]]],
  ] satisfies Seed[])("refuses absent/unsafe directory identity or job (%#)", async rows => {
    expect(await read(rows)).toEqual(unavailable);
  });

  it.each(["acme.example", "acme-alternate.example", "division.acme-alternate.example"])(
    "freshly refuses historical own-employer requests through any alias/domain (%s)", async workEmailDomain => {
      expect(await read([[profiles, [{ id: 1, userId: 2, accountType: "job_seeker", workEmailDomain, workEmailVerifiedAt: verifiedAt }]]])).toEqual(unavailable);
    });

  it("ignores another person's employment and unverified employment, without taking a replay exception", async () => {
    expect(await read([[profiles, [
      { id: 1, userId: 2, workEmailDomain: "acme.example", workEmailVerifiedAt: null },
      { id: 2, userId: 3, workEmailDomain: "acme.example", workEmailVerifiedAt: verifiedAt },
    ]]])).toMatchObject({ state: "eligible" });
  });

  it("rechecks changes on the next read rather than caching eligibility", async () => {
    const f = fixture();
    expect(await readRequestShareEligibility(f.db, owner)).toMatchObject({ state: "eligible" });
    await f.db.update(jobs).set({ isPrivateReferral: true }).where(undefined);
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
    expect(await read([[userBlocks, [{ id: 1, blockerUserId: 4, blockedUserId: 99 }]]], publicViewer)).toMatchObject({ state: "eligible" });
  });

  it.for([
    [[users, [account(1, 10), account(2, 10), account(3, null), account(4, 20)]]],
    [[users, [account(1, 10), account(2, 10)]]],
    [[canonicalPeople, [person(10)]]],
    [[canonicalPeople, [person(10), person(20, { reviewReason: "ambiguous" })]]],
  ] satisfies Seed[])("fails closed for missing/ambiguous supplied viewer identity (%#)", async rows => {
    await expect(read(rows, publicViewer)).rejects.toBeInstanceOf(RequestShareEligibilityUnavailableError);
  });

  it.for([
    [[canonicalPeople, [person(10), person(20, { suspended: true })]]],
    [[users, [account(1, 10), account(2, 10), account(3, 20, { suspended: true }), account(4, 20)]]],
    [[users, [account(1, 10), account(2, 10), account(3, 20), account(4, 20, { suspended: true })]]],
  ] satisfies Seed[])("refuses the viewer person's/account's suspension (%#)", async rows => {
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
