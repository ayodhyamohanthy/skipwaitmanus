// VOUCH-storage (D-572): the four evidence tables and their owner-scoped store.
// Real queries and unique keys run against the in-memory drizzle testkit: one-use codes,
// attempt locking, app-clock expiry, the five-employer cap, duplicate-domain upsert,
// cross-user refusal, snapshot immutability, brief claim concurrency and bounded retries.
import { describe, expect, it } from "vitest";
import {
  askEvidenceBriefs, askPastEmployers, referralRequests, seekerEmployerVerificationCodes,
  seekerVerifiedEmployers, users,
} from "../drizzle/schema";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";
import {
  createPendingBriefTx, createVouchEvidenceStore, snapshotPastEmployersTx, VOUCH_BRIEF_CLAIM_STALE_MS,
  VOUCH_BRIEF_MAX_ATTEMPTS, VouchEvidenceStoreError, type VouchAiBrief, type VouchEvidenceDb, type VouchEvidenceTx,
} from "./vouchEvidenceStore";

const BASE = new Date("2026-12-18T10:00:00.000Z");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const validBrief: VouchAiBrief = {
  matched: [{ requirement: "TypeScript APIs", evidence: "Built production billing endpoints." }],
  gaps: ["No direct payments experience shown."],
};

const account = (id: number): Row => ({ id, canonicalPersonId: null, suspended: false, email: `user-${id}@example.test` });
const request = (id: number): Row => ({ id, jobId: 1, jobSeekerId: 1, referrerId: null, status: "pending", personalPitch: "note" });

type Tables = {
  users?: Row[]; requests?: Row[]; employers?: Row[]; codes?: Row[]; past?: Row[]; briefs?: Row[];
};
function seedTables(over: Tables = {}): Seed {
  return [
    [users, over.users ?? [account(1), account(2)]],
    [referralRequests, over.requests ?? [request(41), request(42)]],
    [seekerVerifiedEmployers, over.employers ?? []],
    [seekerEmployerVerificationCodes, over.codes ?? []],
    [askPastEmployers, over.past ?? []],
    [askEvidenceBriefs, over.briefs ?? []],
  ];
}

function fixture(over: Tables = {}) {
  const f = createInMemoryDrizzle(seedTables(over));
  const clock = { now: BASE.getTime() };
  const store = createVouchEvidenceStore(f.db as unknown as VouchEvidenceDb, { clock: () => new Date(clock.now) });
  return { ...f, store, clock };
}

const createCode = (store: ReturnType<typeof createVouchEvidenceStore>, over: Partial<Parameters<typeof store.createVerificationCode>[0]> = {}) =>
  store.createVerificationCode({ userId: 1, companyName: "Acme", email: "jordan@acme.example", code: "123456", ...over });

async function errorCode(run: Promise<unknown>): Promise<string> {
  try { await run; } catch (error) {
    expect(error).toBeInstanceOf(VouchEvidenceStoreError);
    return (error as VouchEvidenceStoreError).code;
  }
  throw new Error("expected store error");
}

describe("VOUCH-storage schema declarations", () => {
  it("declares all four tables, their columns, indexes and foreign keys for read-only reconciliation", () => {
    const tables = ["seekerVerifiedEmployers", "seekerEmployerVerificationCodes", "askPastEmployers", "askEvidenceBriefs"];
    expect(DESIRED_TABLES.map(item => item.table)).toEqual(expect.arrayContaining(tables));
    for (const table of tables) {
      expect(DESIRED_COLUMNS.some(item => item.table === table && item.column === "id")).toBe(true);
      expect(DESIRED_INDEXES.some(item => item.table === table && item.name === "PRIMARY")).toBe(true);
    }
    expect(DESIRED_FOREIGN_KEYS).toEqual(expect.arrayContaining([
      expect.objectContaining({ table: "seekerVerifiedEmployers", column: "userId", referencedTable: "users", referencedColumn: "id" }),
      expect.objectContaining({ table: "seekerEmployerVerificationCodes", column: "userId", referencedTable: "users", referencedColumn: "id" }),
      expect.objectContaining({ table: "askPastEmployers", column: "referralRequestId", referencedTable: "referralRequests", referencedColumn: "id" }),
      expect.objectContaining({ table: "askEvidenceBriefs", column: "referralRequestId", referencedTable: "referralRequests", referencedColumn: "id" }),
    ]));
    expect(DESIRED_INDEXES.map(item => `${item.table}.${item.name}`)).toEqual(expect.arrayContaining([
      "seekerVerifiedEmployers.seekerVerifiedEmployers_user_domain_uq",
      "seekerEmployerVerificationCodes.seekerEmployerVerificationCodes_verificationId_uq",
      "askPastEmployers.askPastEmployers_request_domain_uq",
      "askEvidenceBriefs.askEvidenceBriefs_request_uq",
    ]));
  });
});

describe("VOUCH-storage verification codes", () => {
  it("rejects malformed inputs before any write", async () => {
    const f = fixture();
    expect(await errorCode(createCode(f.store, { userId: 0 }))).toBe("invalid_input");
    expect(await errorCode(createCode(f.store, { companyName: "  " }))).toBe("invalid_input");
    expect(await errorCode(createCode(f.store, { companyName: "Acme <script>" }))).toBe("invalid_input");
    expect(await errorCode(createCode(f.store, { email: "jordan@gmail.com" }))).toBe("invalid_input");
    expect(await errorCode(createCode(f.store, { email: "not-an-email" }))).toBe("invalid_input");
    expect(await errorCode(createCode(f.store, { code: "12345" }))).toBe("invalid_input");
    expect(await errorCode(f.store.createVerificationCode({
      userId: 1, companyName: "Acme", email: "jordan@acme.example", code: "123456", extra: true,
    } as never))).toBe("invalid_input");
    expect(await errorCode(f.store.consumeVerificationCode({ userId: 1, verificationId: "bogus", code: "123456" }))).toBe("invalid_input");
    expect(f.rows(seekerEmployerVerificationCodes)).toEqual([]);
    expect(f.rows(seekerVerifiedEmployers)).toEqual([]);
  });

  it("stores only a keyed code hash and the raw email inside the pending code row", async () => {
    const f = fixture();
    const created = await createCode(f.store);
    expect(created).toMatchObject({ emailDomain: "acme.example", expiresAt: "2026-12-18T10:10:00.000Z" });
    expect(created.verificationId).toMatch(UUID);
    const rows = f.rows(seekerEmployerVerificationCodes);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: 1, verificationId: created.verificationId, email: "jordan@acme.example", emailDomain: "acme.example",
      companyName: "Acme", attempts: 0, consumedAt: null, createdAt: BASE, expiresAt: new Date("2026-12-18T10:10:00.000Z"),
    });
    expect(String(rows[0].codeHash)).toMatch(/^[0-9a-f]{64}$/);
    expect(String(rows[0].codeHash)).not.toContain("123456");
    expect(Object.keys(rows[0])).not.toContain("code");
  });

  it("counts wrong codes against the owner's row and locks the code at five attempts", async () => {
    const f = fixture();
    const created = await createCode(f.store);
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      expect(await errorCode(f.store.consumeVerificationCode({ userId: 1, verificationId: created.verificationId, code: "000000" }))).toBe("code_invalid");
      expect(f.rows(seekerEmployerVerificationCodes)[0]?.attempts).toBe(attempt);
    }
    expect(await errorCode(f.store.consumeVerificationCode({ userId: 1, verificationId: created.verificationId, code: "000000" }))).toBe("code_locked");
    expect(f.rows(seekerEmployerVerificationCodes)[0]?.attempts).toBe(5);
    expect(await errorCode(f.store.consumeVerificationCode({ userId: 1, verificationId: created.verificationId, code: "123456" }))).toBe("code_locked");
    expect(f.rows(seekerVerifiedEmployers)).toEqual([]);
  });

  it("refuses another user's code without incrementing its attempts", async () => {
    const f = fixture();
    const created = await createCode(f.store);
    expect(await errorCode(f.store.consumeVerificationCode({ userId: 2, verificationId: created.verificationId, code: "123456" }))).toBe("code_invalid");
    expect(f.rows(seekerEmployerVerificationCodes)[0]?.attempts).toBe(0);
    const employer = await f.store.consumeVerificationCode({ userId: 1, verificationId: created.verificationId, code: "123456" });
    expect(employer).toMatchObject({ companyName: "Acme", emailDomain: "acme.example", verifiedAt: BASE.toISOString(), createdAt: BASE.toISOString() });
  });

  it("consumes a code once, deletes the raw email and sibling codes, and refuses replay", async () => {
    const f = fixture();
    const first = await createCode(f.store);
    const sibling = await createCode(f.store, { code: "654321" });
    const employer = await f.store.consumeVerificationCode({ userId: 1, verificationId: first.verificationId, code: "123456" });
    expect(employer.id).toBeGreaterThan(0);
    expect(f.rows(seekerEmployerVerificationCodes)).toEqual([]);
    expect(f.rows(seekerVerifiedEmployers)).toHaveLength(1);
    expect(f.rows(seekerVerifiedEmployers)[0]).toMatchObject({
      userId: 1, companyName: "Acme", emailDomain: "acme.example", verifiedAt: BASE, createdAt: BASE,
    });
    expect(await errorCode(f.store.consumeVerificationCode({ userId: 1, verificationId: first.verificationId, code: "123456" }))).toBe("code_invalid");
    expect(await errorCode(f.store.consumeVerificationCode({ userId: 1, verificationId: sibling.verificationId, code: "654321" }))).toBe("code_invalid");
    expect(f.rows(seekerVerifiedEmployers)).toHaveLength(1);
  });

  it("expires a code on the app clock and removes its raw email", async () => {
    const f = fixture();
    const created = await createCode(f.store);
    f.clock.now = BASE.getTime() + 10 * 60 * 1000;
    expect(await errorCode(f.store.consumeVerificationCode({ userId: 1, verificationId: created.verificationId, code: "123456" }))).toBe("code_expired");
    expect(f.rows(seekerEmployerVerificationCodes)).toEqual([]);
    expect(f.rows(seekerVerifiedEmployers)).toEqual([]);
  });

  it("refuses to issue a code for a sixth new domain but allows re-verifying a known domain", async () => {
    const f = fixture();
    for (const domain of ["one.example", "two.example", "three.example", "four.example", "five.example"]) {
      await f.store.upsertVerifiedEmployer({ userId: 1, companyName: domain, emailDomain: domain });
    }
    expect(await errorCode(createCode(f.store, { email: "jordan@six.example" }))).toBe("employer_limit");
    const known = await createCode(f.store, { companyName: "One New", email: "jordan@one.example" });
    expect(known.emailDomain).toBe("one.example");
  });
});

describe("VOUCH-storage verified employers", () => {
  it("caps an account at five employers and upserts one row per domain", async () => {
    const f = fixture();
    const created = [];
    for (const domain of ["one.example", "two.example", "three.example", "four.example", "five.example"]) {
      f.clock.now += 1000;
      created.push(await f.store.upsertVerifiedEmployer({ userId: 1, companyName: `Company ${domain}`, emailDomain: domain }));
    }
    expect(await errorCode(f.store.upsertVerifiedEmployer({ userId: 1, companyName: "Six", emailDomain: "six.example" }))).toBe("employer_limit");
    expect(f.rows(seekerVerifiedEmployers)).toHaveLength(5);
    const original = created[0];
    f.clock.now += 60_000;
    const updated = await f.store.upsertVerifiedEmployer({ userId: 1, companyName: "One Renamed", emailDomain: "one.example" });
    expect(updated.id).toBe(original?.id);
    expect(updated.companyName).toBe("One Renamed");
    expect(updated.createdAt).toBe(original?.createdAt);
    expect(new Date(updated.verifiedAt).getTime()).toBeGreaterThan(new Date(original?.verifiedAt ?? 0).getTime());
    expect(f.rows(seekerVerifiedEmployers)).toHaveLength(5);
    const listed = await f.store.listVerifiedEmployers({ userId: 1 });
    expect(listed).toHaveLength(5);
    expect(listed[0]?.companyName).toBe("One Renamed");
    expect(listed.map(item => item.id)).toEqual([...listed].sort((a, b) => new Date(b.verifiedAt).getTime() - new Date(a.verifiedAt).getTime() || b.id - a.id).map(item => item.id));
    expect(await f.store.listVerifiedEmployers({ userId: 2 })).toEqual([]);
  });

  it("refuses another user's employer on remove and leaves it intact", async () => {
    const f = fixture();
    const mine = await f.store.upsertVerifiedEmployer({ userId: 1, companyName: "Acme", emailDomain: "acme.example" });
    expect(await errorCode(f.store.removeVerifiedEmployer({ userId: 2, employerId: mine.id }))).toBe("employer_not_found");
    expect(f.rows(seekerVerifiedEmployers)).toHaveLength(1);
    await f.store.removeVerifiedEmployer({ userId: 1, employerId: mine.id });
    expect(f.rows(seekerVerifiedEmployers)).toEqual([]);
    expect(await errorCode(f.store.removeVerifiedEmployer({ userId: 1, employerId: mine.id }))).toBe("employer_not_found");
  });
});

describe("VOUCH-storage request snapshots", () => {
  it("copies ticked employers in order and keeps the snapshot after the employer is removed", async () => {
    const f = fixture();
    const clock = { now: BASE };
    const a = await f.store.upsertVerifiedEmployer({ userId: 1, companyName: "Alpha", emailDomain: "alpha.example" });
    const b = await f.store.upsertVerifiedEmployer({ userId: 1, companyName: "Beta", emailDomain: "beta.example" });
    const c = await f.store.upsertVerifiedEmployer({ userId: 2, companyName: "Foreign", emailDomain: "foreign.example" });
    const snapshots = await snapshotPastEmployersTx(f.db as unknown as VouchEvidenceTx, {
      userId: 1, referralRequestId: 41, employerIds: [b.id, a.id], now: BASE,
    });
    expect(snapshots).toEqual([
      { companyName: "Beta", emailDomain: "beta.example", verifiedAt: b.verifiedAt },
      { companyName: "Alpha", emailDomain: "alpha.example", verifiedAt: a.verifiedAt },
    ]);
    expect(f.rows(askPastEmployers).map(row => ({ requestId: row.referralRequestId, position: row.position, domain: row.emailDomain, createdAt: row.createdAt }))).toEqual([
      { requestId: 41, position: 0, domain: "beta.example", createdAt: BASE },
      { requestId: 41, position: 1, domain: "alpha.example", createdAt: BASE },
    ]);
    await f.store.removeVerifiedEmployer({ userId: 1, employerId: a.id });
    expect(await f.store.readPastEmployers({ referralRequestId: 41 })).toEqual(snapshots);
    expect(await errorCode(f.store.snapshotPastEmployers({ userId: 1, referralRequestId: 42, employerIds: [c.id] }))).toBe("employer_invalid");
    expect(f.rows(askPastEmployers).filter(row => row.referralRequestId === 42)).toEqual([]);
    expect(await errorCode(f.store.snapshotPastEmployers({ userId: 1, referralRequestId: 42, employerIds: [b.id, b.id] }))).toBe("invalid_input");
    expect(await errorCode(f.store.snapshotPastEmployers({ userId: 1, referralRequestId: 42, employerIds: [1, 2, 3, 4] }))).toBe("invalid_input");
    expect(await errorCode(f.store.snapshotPastEmployers({ userId: 1, referralRequestId: 42, employerIds: [999] }))).toBe("employer_invalid");
  });

  it("creates a pending brief row inside a caller transaction", async () => {
    const f = fixture();
    const created = await createPendingBriefTx(f.db as unknown as VouchEvidenceTx, { referralRequestId: 41, now: BASE });
    expect(created).toMatchObject({
      referralRequestId: 41, state: "pending", brief: null, attempts: 0,
      createdAt: BASE.toISOString(), updatedAt: BASE.toISOString(),
    });
    expect(f.rows(askEvidenceBriefs)).toHaveLength(1);
    expect(await f.store.createPendingBrief({ referralRequestId: 41 })).toMatchObject({ referralRequestId: 41, state: "pending" });
    expect(f.rows(askEvidenceBriefs)).toHaveLength(1);
    expect(await errorCode(f.store.createPendingBrief({ referralRequestId: 999 }))).toBe("invalid_input");
  });
});

describe("VOUCH-storage AI brief lifecycle", () => {
  it("returns not_requested without a row and creates the pending row idempotently", async () => {
    const f = fixture();
    expect(await f.store.readBrief({ referralRequestId: 41 })).toEqual({ state: "not_requested" });
    expect(await f.store.claimBrief({ referralRequestId: 41 })).toEqual({ claimed: false, view: { state: "not_requested" }, attempts: 0 });
    const created = await f.store.createPendingBrief({ referralRequestId: 41 });
    expect(created).toEqual({ referralRequestId: 41, state: "pending", brief: null, attempts: 0, createdAt: BASE.toISOString(), updatedAt: BASE.toISOString() });
    expect(await f.store.readBrief({ referralRequestId: 41 })).toEqual({ state: "pending" });
    expect(await f.store.createPendingBrief({ referralRequestId: 41 })).toMatchObject({ state: "pending", attempts: 0 });
    expect(f.rows(askEvidenceBriefs)).toHaveLength(1);
  });

  it("lets exactly one concurrent reader claim the pending brief", async () => {
    const f = fixture();
    await f.store.createPendingBrief({ referralRequestId: 41 });
    const results = await Promise.all([
      f.store.claimBrief({ referralRequestId: 41 }),
      f.store.claimBrief({ referralRequestId: 41 }),
    ]);
    expect(results.filter(result => result.claimed)).toHaveLength(1);
    expect(results.map(result => result.attempts)).toEqual([1, 1]);
    expect(f.rows(askEvidenceBriefs)[0]?.attempts).toBe(1);
    expect(results.find(result => result.claimed)?.view).toEqual({ state: "pending" });
    expect(results.find(result => !result.claimed)?.view).toEqual({ state: "pending" });
    expect(await f.store.claimBrief({ referralRequestId: 41 })).toEqual({ claimed: false, view: { state: "pending" }, attempts: 1 });
  });

  it("allows stale retry only up to the attempt limit, then marks the brief unavailable", async () => {
    const f = fixture();
    await f.store.createPendingBrief({ referralRequestId: 41 });
    expect((await f.store.claimBrief({ referralRequestId: 41 })).claimed).toBe(true);
    for (let attempt = 2; attempt <= VOUCH_BRIEF_MAX_ATTEMPTS; attempt += 1) {
      f.clock.now += VOUCH_BRIEF_CLAIM_STALE_MS + 1;
      const claim = await f.store.claimBrief({ referralRequestId: 41 });
      expect(claim).toMatchObject({ claimed: true, attempts: attempt, view: { state: "pending" } });
    }
    expect(await f.store.claimBrief({ referralRequestId: 41 })).toEqual({
      claimed: false, view: { state: "pending" }, attempts: VOUCH_BRIEF_MAX_ATTEMPTS,
    });
    f.clock.now += VOUCH_BRIEF_CLAIM_STALE_MS + 1;
    expect(await f.store.claimBrief({ referralRequestId: 41 })).toEqual({
      claimed: false, view: { state: "unavailable" }, attempts: VOUCH_BRIEF_MAX_ATTEMPTS,
    });
    expect(await f.store.readBrief({ referralRequestId: 41 })).toEqual({ state: "unavailable" });
    expect(f.rows(askEvidenceBriefs)[0]).toMatchObject({ state: "unavailable", briefJson: null, attempts: VOUCH_BRIEF_MAX_ATTEMPTS });
  });

  it("stores only a strict validated ready brief and never overwrites a final state", async () => {
    const f = fixture();
    await f.store.createPendingBrief({ referralRequestId: 41 });
    await f.store.claimBrief({ referralRequestId: 41 });
    f.clock.now += 5000;
    const updated = await f.store.updateBrief({ referralRequestId: 41, state: "ready", brief: validBrief });
    expect(updated).toEqual({ updated: true, view: { state: "ready", brief: validBrief } });
    expect(f.rows(askEvidenceBriefs)[0]?.briefJson).toBe(JSON.stringify(validBrief));
    expect(await f.store.readBrief({ referralRequestId: 41 })).toEqual({ state: "ready", brief: validBrief });
    expect(await f.store.claimBrief({ referralRequestId: 41 })).toEqual({ claimed: false, view: { state: "ready", brief: validBrief }, attempts: 1 });
    expect(await f.store.updateBrief({ referralRequestId: 41, state: "unavailable" })).toEqual({
      updated: false, view: { state: "ready", brief: validBrief },
    });
    expect(await f.store.readBrief({ referralRequestId: 41 })).toEqual({ state: "ready", brief: validBrief });
  });

  it("refuses unknown keys, empty briefs and over-length fields without changing the row", async () => {
    const f = fixture();
    await f.store.createPendingBrief({ referralRequestId: 41 });
    await f.store.claimBrief({ referralRequestId: 41 });
    for (const bad of [
      { matched: [], gaps: [] },
      { matched: [{ requirement: "A", evidence: "B", score: 9 }], gaps: [] },
      { matched: [], gaps: ["x"], verdict: "accept" },
      { matched: [{ requirement: "A", evidence: "B" }, { requirement: "A", evidence: "B" }, { requirement: "A", evidence: "B" }, { requirement: "A", evidence: "B" }], gaps: [] },
      { matched: [{ requirement: "A".repeat(161), evidence: "B" }], gaps: [] },
      { matched: [], gaps: Array.from({ length: 5 }, () => "gap") },
    ]) {
      expect(await errorCode(f.store.updateBrief({ referralRequestId: 41, state: "ready", brief: bad as never }))).toBe("invalid_input");
    }
    expect(await errorCode(f.store.updateBrief({ referralRequestId: 41, state: "unavailable", brief: validBrief } as never))).toBe("invalid_input");
    expect(f.rows(askEvidenceBriefs)[0]).toMatchObject({ state: "pending", briefJson: null });
    expect(await f.store.updateBrief({ referralRequestId: 41, state: "unavailable" })).toEqual({
      updated: true, view: { state: "unavailable" },
    });
    expect(f.rows(askEvidenceBriefs)[0]).toMatchObject({ state: "unavailable", briefJson: null });
  });

  it("treats a corrupt stored ready brief as unavailable rather than returning unvalidated data", async () => {
    const f = fixture({
      briefs: [{ id: 1, referralRequestId: 41, state: "ready", briefJson: JSON.stringify({ matched: [], gaps: [], verdict: "accept" }), attempts: 1, createdAt: BASE, updatedAt: BASE }],
    });
    expect(await f.store.readBrief({ referralRequestId: 41 })).toEqual({ state: "unavailable" });
    expect(await f.store.claimBrief({ referralRequestId: 41 })).toEqual({ claimed: false, view: { state: "unavailable" }, attempts: 1 });
    expect(await f.store.updateBrief({ referralRequestId: 999, state: "unavailable" })).toEqual({ updated: false, view: { state: "not_requested" } });
  });
});

describe("VOUCH-storage failure boundary", () => {
  it("maps unexpected database failures to a sanitized unavailable error", async () => {
    const f = fixture();
    f.failReads(seekerVerifiedEmployers);
    const error = await f.store.listVerifiedEmployers({ userId: 1 }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(VouchEvidenceStoreError);
    expect(error).toMatchObject({ code: "temporarily_unavailable", status: 503 });
    expect(String((error as Error).message)).not.toMatch(/seekerVerifiedEmployers|doesn't exist|SQL/i);
  });
});
