// REFERRAL-proof-link store (D-556, D-558, D-569): hash-only, two-sided consent and live eligibility.
// Uses the in-memory drizzle testkit so the store runs its real queries and constraints against
// plain rows: create/consent/revoke, deterministic token derivation, expiry, blocks, suspension,
// sandbox isolation, role ownership and the minimal public projection.
import { describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/mysql-core";
import {
  canonicalPeople, companies, companyDomains, jobs, profiles, referralProofLinks, referralRequests,
  referralTransitionEvents, userBlocks, users, verifiedLoginAliases,
} from "../drizzle/schema";
import { REFERRAL_PROOF_TTL_MS, referralProofTokenSchema, referralProofUrl } from "../shared/referralProof";
import { SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";
import {
  createReferralProofStore, deriveReferralProofToken, referralProofTokenHash, ReferralProofStoreError,
  type ReferralProofDb,
} from "./referralProofStore";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";

const BASE = Date.parse("2026-12-18T10:00:00.000Z");
const ACCEPTED_AT = new Date("2026-12-17T08:30:00.000Z");
const REFERRED_AT = new Date("2026-12-17T12:00:00.000Z");
const VERIFIED_AT = new Date("2026-11-01T00:00:00.000Z");
const OP = "123e4567-e89b-42d3-a456-426614174000";
const OP2 = "223e4567-e89b-42d3-a456-426614174000";

const account = (id: number, canonicalPersonId: number | null, extra: Row = {}): Row =>
  ({ id, canonicalPersonId, suspended: false, email: `account-${id}@example.test`, ...extra });
const person = (id: number, extra: Row = {}): Row => ({ id, suspended: false, reviewReason: null, ...extra });
const alias = (canonicalUserId: number, canonicalPersonId: number): Row => ({ id: canonicalUserId, canonicalUserId, canonicalPersonId });
const profile = (userId: number, workEmailDomain: string, extra: Row = {}): Row =>
  ({ id: userId, userId, workEmailDomain, workEmailVerifiedAt: VERIFIED_AT, ...extra });
const job = (id: number, extra: Row = {}): Row => ({
  id, company: "acme.example", title: "Career title", referralRoleTitle: "Platform Engineer", isPrivateReferral: true, ...extra,
});
const request = (id: number, extra: Row = {}): Row => ({
  id, jobId: 101, jobSeekerId: 1, referrerId: 3, status: "approved", createdAt: ACCEPTED_AT,
  updatedAt: REFERRED_AT, ...extra,
});
const event = (id: number, action: string, resultingStatus: string, createdAt: Date, extra: Row = {}): Row => ({
  id, referralRequestId: 41, action, fromStatus: resultingStatus === "approved" ? "pending" : "approved",
  resultingStatus, actorUserId: 3, createdAt, ...extra,
});

type SeedTables = {
  people?: Row[]; accounts?: Row[]; aliases?: Row[]; profiles?: Row[]; companies?: Row[]; domains?: Row[];
  jobs?: Row[]; requests?: Row[]; events?: Row[]; blocks?: Row[];
};
function seedTables(over: SeedTables = {}): Seed {
  return [
    [canonicalPeople, over.people ?? [person(10), person(20), person(30)]],
    [users, over.accounts ?? [account(1, 10, { email: "seeker@example.test" }), account(2, 10, { email: "seeker2@example.test" }), account(3, 20, { email: "referrer@example.test" }), account(4, 30)]],
    [verifiedLoginAliases, over.aliases ?? [alias(1, 10), alias(2, 10), alias(3, 20), alias(4, 30)]],
    [profiles, over.profiles ?? [profile(3, "acme.example")]],
    [companies, over.companies ?? [{ id: 71, name: "Acme", status: "listed" }]],
    [companyDomains, over.domains ?? [{ id: 1, companyId: 71, domain: "acme.example" }]],
    [jobs, over.jobs ?? [job(101)]],
    [referralRequests, over.requests ?? [request(41), request(42, { referrerId: null, status: "pending" })]],
    [referralTransitionEvents, over.events ?? [event(1, "approve", "approved", ACCEPTED_AT), event(2, "progress", "intro_made", REFERRED_AT)]],
    [userBlocks, over.blocks ?? []],
    [referralProofLinks, []],
  ];
}

function fixture(over: SeedTables = {}) {
  const f = createInMemoryDrizzle(seedTables(over));
  const clock = { now: BASE };
  const store = createReferralProofStore(f.db as unknown as ReferralProofDb, { clock: () => new Date(clock.now) });
  return { ...f, store, clock };
}

const tokenFor = (requestId: number, operationId = OP) => deriveReferralProofToken(requestId, operationId);

async function activated(over: SeedTables = {}) {
  const f = fixture(over);
  const created = await f.store.create({ userId: 1, requestId: 41, operationId: OP });
  const linkId = created.link.id;
  const consent = await f.store.consent({ userId: 3, linkId });
  return { ...f, linkId, consent, token: tokenFor(41) };
}

describe("referral proof store failure boundary", () => {
  it("rejects malformed inputs before any transaction", async () => {
    const f = fixture();
    const transaction = vi.spyOn(f.db, "transaction");
    await expect(f.store.create({ userId: 1, requestId: 41, operationId: "not-a-uuid" })).rejects.toMatchObject({ code: "invalid_input", status: 400 });
    await expect(f.store.create({ userId: 0, requestId: 41, operationId: OP })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(f.store.consent({ userId: 1, linkId: 0 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(f.store.revoke({ userId: 1, linkId: 0 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(f.store.list({ userId: 0 })).rejects.toMatchObject({ code: "invalid_input" });
    for (const token of ["", "a".repeat(42), `${"A".repeat(42)}B`, "../private-canary"]) {
      await expect(f.store.publicRead({ token })).resolves.toBeNull();
    }
    expect(transaction).not.toHaveBeenCalled();
  });

  it("sanitizes driver failures without retaining a cause", async () => {
    const failing = { transaction: async () => { throw new Error("SQL token=private-canary"); } } as unknown as ReferralProofDb;
    const store = createReferralProofStore(failing);
    const calls = [
      () => store.list({ userId: 1 }),
      () => store.create({ userId: 1, requestId: 41, operationId: OP }),
      () => store.consent({ userId: 3, linkId: 1 }),
      () => store.revoke({ userId: 1, linkId: 1 }),
      () => store.publicRead({ token: "A".repeat(43) }),
    ];
    for (const run of calls) {
      const error = await run().catch((caught: Error) => caught);
      expect(error).toBeInstanceOf(ReferralProofStoreError);
      expect(error).toMatchObject({ code: "temporarily_unavailable", status: 503 });
      expect(JSON.stringify(error)).not.toMatch(/SQL|token=|private-canary/);
      expect(String(error)).not.toMatch(/SQL|token=|private-canary/);
      expect(error).not.toHaveProperty("cause");
    }
  });
});

describe("two-sided consent lifecycle and hash-only token", () => {
  it("creates awaiting consent, activates only after the second side agrees, and never exposes the token before", async () => {
    const f = fixture();
    const before = await f.store.list({ userId: 1 });
    expect(before.items).toEqual([{
      requestId: 41, companyName: "Acme", roleTitle: "Platform Engineer", referralStage: "referred",
      referralAt: REFERRED_AT.toISOString(), yourRole: "seeker", link: null,
    }]);

    const created = await f.store.create({ userId: 1, requestId: 41, operationId: OP });
    expect(created.state).toBe("created");
    expect(created.link).toMatchObject({ state: "awaiting_consent", youConsented: true, otherConsented: false, url: null });
    const stored = f.rows(referralProofLinks)[0];
    expect(stored).toMatchObject({ state: "awaiting_consent", createdByCanonicalPersonId: 10, liveRequestKey: "proof:41" });
    expect(JSON.stringify(stored)).not.toContain(tokenFor(41));
    expect(stored?.tokenHash).toBe(referralProofTokenHash(tokenFor(41)));

    // Replaying the same operation returns the same link; another operation is refused while live.
    const replay = await f.store.create({ userId: 1, requestId: 41, operationId: OP });
    expect(replay).toMatchObject({ state: "existing", link: { id: created.link.id } });
    await expect(f.store.create({ userId: 1, requestId: 41, operationId: OP2 })).rejects.toMatchObject({ code: "link_active", status: 409 });

    // Before both sides agree the public link is not available.
    await expect(f.store.publicRead({ token: tokenFor(41) })).resolves.toBeNull();

    const referrerView = await f.store.list({ userId: 3 });
    expect(referrerView.items[0]).toMatchObject({
      requestId: 41, yourRole: "referrer", link: { id: created.link.id, state: "awaiting_consent", youConsented: false, otherConsented: true, url: null },
    });
    await expect(f.store.consent({ userId: 1, linkId: created.link.id })).resolves.toMatchObject({ link: { state: "awaiting_consent" } });

    const consent = await f.store.consent({ userId: 3, linkId: created.link.id });
    expect(consent.link).toMatchObject({ state: "active", youConsented: true, otherConsented: true, url: referralProofUrl(tokenFor(41)) });
    await expect(f.store.consent({ userId: 3, linkId: created.link.id })).resolves.toMatchObject({ link: { state: "active" } });

    const proof = await f.store.publicRead({ token: tokenFor(41) });
    expect(proof).toEqual({
      state: "verified", companyName: "Acme", roleTitle: "Platform Engineer", verifiedEmployee: true,
      referralStage: "referred", referralAt: REFERRED_AT.toISOString(),
    });
    const seekerView = await f.store.list({ userId: 1 });
    expect(seekerView.items[0]?.link).toMatchObject({ state: "active", youConsented: true, otherConsented: true, url: referralProofUrl(tokenFor(41)) });
  });

  it("lets the referrer start the request and the seeker agree", async () => {
    const f = fixture();
    const created = await f.store.create({ userId: 3, requestId: 41, operationId: OP });
    expect(created.state).toBe("created");
    expect(created.link).toMatchObject({ state: "awaiting_consent", youConsented: true, otherConsented: false, url: null });
    const activated = await f.store.consent({ userId: 1, linkId: created.link.id });
    expect(activated.link.state).toBe("active");
    expect(activated.link.url).toBe(referralProofUrl(tokenFor(41)));
    const proof = await f.store.publicRead({ token: tokenFor(41) });
    expect(proof?.referralStage).toBe("referred");
  });

  it("revokes immediately for either side, breaks the public link and allows a fresh link afterwards", async () => {
    const f = await activated();
    await expect(f.store.publicRead({ token: f.token })).resolves.not.toBeNull();
    const revoked = await f.store.revoke({ userId: 1, linkId: f.linkId });
    expect(revoked).toEqual({ revoked: true });
    await expect(f.store.publicRead({ token: f.token })).resolves.toBeNull();
    await expect(f.store.revoke({ userId: 3, linkId: f.linkId })).resolves.toEqual({ revoked: false });
    const listed = await f.store.list({ userId: 1 });
    expect(listed.items[0]?.link).toMatchObject({ state: "revoked", url: null });
    const fresh = await f.store.create({ userId: 3, requestId: 41, operationId: OP2 });
    expect(fresh.state).toBe("created");
    expect(fresh.link.state).toBe("awaiting_consent");
    expect(fresh.link.id).not.toBe(f.linkId);
    await expect(f.store.publicRead({ token: tokenFor(41, OP2) })).resolves.toBeNull();
  });

  it("expires after 90 days, closes the public link and lets a new one be created", async () => {
    const f = await activated();
    f.clock.now = BASE + REFERRAL_PROOF_TTL_MS - 1;
    await expect(f.store.publicRead({ token: f.token })).resolves.not.toBeNull();
    f.clock.now = BASE + REFERRAL_PROOF_TTL_MS;
    await expect(f.store.publicRead({ token: f.token })).resolves.toBeNull();
    const listed = await f.store.list({ userId: 1 });
    expect(listed.items[0]?.link).toMatchObject({ state: "expired", url: null });
    const created = await f.store.create({ userId: 1, requestId: 41, operationId: OP2 });
    expect(created.state).toBe("created");
    expect(f.rows(referralProofLinks).find(row => row.id === f.linkId)).toMatchObject({ state: "expired", liveRequestKey: null });
  });

  it("rejects tampered tokens and accepts only the canonical derived token", async () => {
    const f = await activated();
    const good = tokenFor(41);
    expect(referralProofTokenSchema.safeParse(good).success).toBe(true);
    expect(good).not.toBe(tokenFor(41, OP2));
    const tampered = `${good.slice(0, 42)}${good[42] === "A" ? "Q" : "A"}`;
    await expect(f.store.publicRead({ token: tampered })).resolves.toBeNull();
  });

  it("reports the accepted stage and timestamp when the referral is not yet marked referred", async () => {
    const f = fixture({ events: [event(1, "approve", "approved", ACCEPTED_AT)] });
    const created = await f.store.create({ userId: 1, requestId: 41, operationId: OP });
    await f.store.consent({ userId: 3, linkId: created.link.id });
    const proof = await f.store.publicRead({ token: tokenFor(41) });
    expect(proof).toMatchObject({ referralStage: "accepted", referralAt: ACCEPTED_AT.toISOString() });
  });
});

describe("current eligibility is re-checked for every read and action", () => {
  it("hides the referral from a non-participant and refuses their create, consent and revoke", async () => {
    const f = await activated();
    await expect(f.store.list({ userId: 4 })).resolves.toEqual({ items: [] });
    await expect(f.store.create({ userId: 4, requestId: 41, operationId: OP2 })).rejects.toMatchObject({ code: "not_available" });
    await expect(f.store.consent({ userId: 4, linkId: f.linkId })).rejects.toMatchObject({ code: "not_available" });
    await expect(f.store.revoke({ userId: 4, linkId: f.linkId })).rejects.toMatchObject({ code: "not_available" });
  });

  it("treats an accepted request that is still pending as unavailable", async () => {
    const f = fixture();
    await expect(f.store.create({ userId: 1, requestId: 42, operationId: OP })).rejects.toMatchObject({ code: "not_available" });
    expect((await f.store.list({ userId: 1 })).items.some(item => item.requestId === 42)).toBe(false);
  });

  it("refuses when the two people blocked each other, checking every account of each person", async () => {
    const blocked = fixture({ blocks: [{ id: 1, blockerUserId: 2, blockedUserId: 3 }] });
    await expect(blocked.store.create({ userId: 1, requestId: 41, operationId: OP })).rejects.toMatchObject({ code: "not_available" });
    await expect(blocked.store.list({ userId: 1 })).resolves.toEqual({ items: [] });
  });

  it("refuses when the referrer is not a verified employee at the listed company", async () => {
    const unverified = fixture({ profiles: [profile(3, "acme.example", { workEmailVerifiedAt: null })] });
    await expect(unverified.store.create({ userId: 1, requestId: 41, operationId: OP })).rejects.toMatchObject({ code: "not_available" });
    const otherCompany = fixture({ profiles: [profile(3, "other.example")] });
    await expect(otherCompany.store.create({ userId: 1, requestId: 41, operationId: OP })).rejects.toMatchObject({ code: "not_available" });
    const hidden = fixture({ companies: [{ id: 71, name: "Acme", status: "hidden" }] });
    await expect(hidden.store.create({ userId: 1, requestId: 41, operationId: OP })).rejects.toMatchObject({ code: "not_available" });
  });

  it("refuses suspended, identity-review and sandbox accounts", async () => {
    const suspended = fixture({ accounts: [account(1, 10), account(2, 10, { suspended: true }), account(3, 20), account(4, 30)] });
    await expect(suspended.store.create({ userId: 1, requestId: 41, operationId: OP })).rejects.toMatchObject({ code: "not_available" });
    const review = fixture({ people: [person(10, { reviewReason: "duplicate" }), person(20), person(30)] });
    await expect(review.store.list({ userId: 1 })).rejects.toMatchObject({ code: "temporarily_unavailable" });
    const sandbox = fixture({ accounts: [account(1, 10, { email: SANDBOX_SEEKER_EMAIL }), account(2, 10), account(3, 20), account(4, 30)] });
    await expect(sandbox.store.create({ userId: 1, requestId: 41, operationId: OP })).rejects.toMatchObject({ code: "not_available" });
  });

  it("re-checks eligibility on the public read: a stored active link is hidden after the acceptance ends", async () => {
    const base = fixture();
    const created = await base.store.create({ userId: 1, requestId: 41, operationId: OP });
    const consented = await base.store.consent({ userId: 3, linkId: created.link.id });
    expect(consented.link.state).toBe("active");
    const storedRow = base.rows(referralProofLinks)[0];
    expect(storedRow).toMatchObject({ state: "active" });
    const ended = createInMemoryDrizzle(seedTables({
      events: [event(1, "approve", "approved", ACCEPTED_AT), event(2, "progress", "intro_made", REFERRED_AT), event(3, "step_back", "pending", new Date("2026-12-18T09:00:00.000Z"), { actorUserId: 3, fromStatus: "referred", resultingStatus: "pending" })],
    }).map(([table, rows]) => [table, table === referralProofLinks ? [storedRow] : rows] as const));
    const endedStore = createReferralProofStore(ended.db as unknown as ReferralProofDb, { clock: () => new Date(BASE) });
    await expect(endedStore.publicRead({ token: tokenFor(41) })).resolves.toBeNull();
    await expect(endedStore.list({ userId: 1 })).resolves.toEqual({ items: [] });
  });
});

describe("migration and schema alignment", () => {
  it("declares the exact table, columns, keys and foreign keys in schemaReconcile and drizzle", () => {
    const desired = DESIRED_TABLES.find(entry => entry.table === "referralProofLinks");
    expect(desired).toBeDefined();
    expect(desired?.createSql).toContain("CREATE TABLE IF NOT EXISTS referralProofLinks");
    const config = getTableConfig(referralProofLinks);
    expect(config.name).toBe("referralProofLinks");
    const columnNames = Object.keys(getTableColumns(referralProofLinks)).sort();
    const desiredColumns = DESIRED_COLUMNS.filter(entry => entry.table === "referralProofLinks").map(entry => entry.column).sort();
    expect(desiredColumns).toEqual(columnNames);
    expect(config.indexes.map(index => index.config.name).sort()).toEqual(
      DESIRED_INDEXES.filter(entry => entry.table === "referralProofLinks" && entry.name !== "PRIMARY").map(entry => entry.name).sort(),
    );
    expect(config.foreignKeys.map(key => `${key.getName()}:${key.reference().columns[0]?.name}:${getTableName(key.reference().foreignTable)}`).sort()).toEqual(
      DESIRED_FOREIGN_KEYS.filter(entry => entry.table === "referralProofLinks")
        .map(entry => {
          const actual = config.foreignKeys.find(key => key.getName() === undefined);
          void actual;
          return `${entry.table}:${entry.column}:${entry.referencedTable}`;
        })
        .map(entry => {
          const [table, column, referencedTable] = entry.split(":");
          const key = config.foreignKeys.find(item => item.reference().columns[0]?.name === column);
          return `${key?.getName()}:${column}:${referencedTable}`;
        }).sort(),
    );
    expect(getTableName(referralProofLinks)).toBe("referralProofLinks");
  });
});
