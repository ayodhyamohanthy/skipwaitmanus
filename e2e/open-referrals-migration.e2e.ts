import { randomUUID } from "node:crypto";
import type { RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { createdAt, insertConsent, insertInterest, seed, storageInterest, usage, weekStart, withDatabase } from "./open-referrals-migration.fixture";
import { count, dataSnapshot, installBlueprint, metadata, parents, schemaSnapshot, tableNames, tables, type OpenTable } from "./open-referrals-migration.metadata";

test("fresh 0131 creates exactly six empty tables with every locked definition and signed RESTRICT FK", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    expect(await tableNames(fixture.db)).toEqual([...parents, ...tables].sort());
    expect(await metadata(fixture.db)).toEqual(fixture.expected);
    for (const table of tables) expect(await count(fixture.db, table), table).toBe(0);
    await fixture.apply();
    expect(await metadata(fixture.db)).toEqual(fixture.expected);
    for (const table of tables) expect(await count(fixture.db, table), table).toBe(0);
  });
});

const partials: readonly (readonly OpenTable[])[] = [
  ["openReferralConsents"],
  ["openReferralConsents", "openReferralTargets", "openReferralWeekCounters"],
];
for (const subset of partials) {
  test(`compatible populated partial resumes without loss: ${subset.join(", ")}`, async () => {
    await withDatabase(async fixture => {
      await installBlueprint(fixture.db, subset);
      await insertConsent(fixture.db);
      if (subset.includes("openReferralTargets")) await fixture.db.query("INSERT INTO openReferralTargets VALUES (1,-20,-30)");
      if (subset.includes("openReferralWeekCounters")) await fixture.db.execute("INSERT INTO openReferralWeekCounters VALUES (-1,?,4)", [weekStart]);
      const before = await dataSnapshot(fixture.db, subset);
      await fixture.apply();
      expect(await metadata(fixture.db)).toEqual(fixture.expected);
      expect(await dataSnapshot(fixture.db, subset)).toEqual(before);
      for (const table of tables.filter(table => !subset.includes(table))) expect(await count(fixture.db, table)).toBe(0);
      const resumed = await dataSnapshot(fixture.db);
      await fixture.apply();
      expect(await dataSnapshot(fixture.db)).toEqual(resumed);
    });
  });
}

test("partial-schema drift is refused before creating any missing tables or rewriting existing ones", async () => {
  await withDatabase(async fixture => {
    const subset = ["openReferralConsents", "openReferralTargets"] as const;
    await installBlueprint(fixture.db, subset);
    await insertConsent(fixture.db);
    await fixture.db.query("INSERT INTO openReferralTargets VALUES (1,-20,-30)");
    await fixture.db.query("ALTER TABLE openReferralConsents MODIFY policyVersion VARCHAR(31) NOT NULL");
    const before = {
      names: await tableNames(fixture.db),
      schema: await metadata(fixture.db),
      data: await dataSnapshot(fixture.db, subset),
    };
    expect(before.names).toEqual([...parents, ...subset].sort());
    await expect(fixture.apply(), "all existing definitions must pass preflight before any CREATE").rejects.toThrow();
    expect(await tableNames(fixture.db), "the four missing tables must remain absent").toEqual(before.names);
    expect(await metadata(fixture.db)).toEqual(before.schema);
    expect(await dataSnapshot(fixture.db, subset)).toEqual(before.data);
  });
});

test("populated apply-twice preserves all values, bytes, definitions and durable receipts", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    await seed(fixture.db);
    const result = await storageInterest(fixture.db, -10, 1);
    await fixture.db.execute("UPDATE openReferralInterests SET state='accepted',referralRequestId=-40,decidedAt=? WHERE id=?", [createdAt, result.id]);
    await fixture.db.execute("UPDATE openReferralOutbox SET deliveredAt=?", [createdAt]);
    await fixture.db.execute("INSERT INTO openReferralConsents (canonicalPersonId,actorUserId,idempotencyKey,bodyHash,policyVersion,consent,source,createdAt) VALUES (1,101,?,?,'v1',0,'settings',?)", [randomUUID(), "b".repeat(64), createdAt]);
    const data = await dataSnapshot(fixture.db);
    const schema = await schemaSnapshot(fixture.db);
    await fixture.apply();
    expect(await dataSnapshot(fixture.db)).toEqual(data);
    expect(await schemaSnapshot(fixture.db)).toEqual(schema);
    expect(await metadata(fixture.db)).toEqual(fixture.expected);
    for (const table of tables) expect(await count(fixture.db, table), `${table} really was populated`).toBeGreaterThan(0);
  });
});

const drift = [
  ["column", "ALTER TABLE openReferralConsents MODIFY policyVersion VARCHAR(31) NOT NULL"],
  ["index", "ALTER TABLE openReferralInterests DROP INDEX open_interest_pair, ADD UNIQUE KEY open_interest_pair (referrerPersonId,seekerPersonId,openSlot,companyId)"],
  ["generated expression", "ALTER TABLE openReferralInterests DROP INDEX open_interest_pair, MODIFY openSlot TINYINT GENERATED ALWAYS AS (CASE WHEN state='open' THEN 2 ELSE NULL END) STORED, ADD UNIQUE KEY open_interest_pair (referrerPersonId,seekerPersonId,openSlot)"],
  ["CHECK definition", "ALTER TABLE openReferralWeekCounters DROP CHECK open_week_used_ck, ADD CONSTRAINT open_week_used_ck CHECK (used >= 0 AND used <= 6)"],
  // Same operands/order, different grouping: the region branch now bypasses consent/profile gates.
  // All seeded region grants remain valid; only the definition is deliberately incompatible.
  ["CHECK logical grouping", "ALTER TABLE openReferralConsents DROP CHECK open_consent_fields_ck, ADD CONSTRAINT open_consent_fields_ck CHECK ((consent = 0 AND jobFunction IS NULL AND levelBand IS NULL AND preferenceKind IS NULL AND countryCode IS NULL) OR (consent = 1 AND jobFunction IS NOT NULL AND levelBand IS NOT NULL AND preferenceKind IS NOT NULL AND (preferenceKind = 'remote' AND countryCode IS NULL)) OR (preferenceKind = 'region' AND countryCode IS NOT NULL))"],
  ["CHECK enforcement", "ALTER TABLE openReferralWeekCounters ALTER CHECK open_week_used_ck NOT ENFORCED"],
  ["FK action", "ALTER TABLE openReferralInterests DROP FOREIGN KEY open_interest_request_fk; ALTER TABLE openReferralInterests ADD CONSTRAINT open_interest_request_fk FOREIGN KEY (referralRequestId) REFERENCES referralRequests(id) ON DELETE CASCADE"],
] as const;
for (const [name, alteration] of drift) {
  test(`0131 refuses ${name} drift without repairing or rewriting stored data`, async () => {
    await withDatabase(async fixture => {
      await fixture.apply();
      await seed(fixture.db);
      await storageInterest(fixture.db, -10, 1);
      await fixture.db.query(alteration); // Deliberate scratch-schema corruption, not migration logic.
      const before = { data: await dataSnapshot(fixture.db), schema: await schemaSnapshot(fixture.db) };
      expect(before.schema.metadata).not.toEqual(fixture.expected);
      await expect(fixture.apply(), "CREATE IF NOT EXISTS silently accepting drift is not a pass").rejects.toThrow();
      expect(await dataSnapshot(fixture.db)).toEqual(before.data);
      expect(await schemaSnapshot(fixture.db)).toEqual(before.schema);
    });
  });
}

test("real simultaneous connections allow only one open pair, even with different replay keys", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    await seed(fixture.db);
    const a = await fixture.connect();
    const b = await fixture.connect();
    const outcomes = await Promise.allSettled([insertInterest(a), insertInterest(b)]);
    expect(outcomes.filter(outcome => outcome.status === "fulfilled")).toHaveLength(1);
    const failures = outcomes.filter(outcome => outcome.status === "rejected");
    expect(failures).toHaveLength(1);
    expect(failures[0]?.reason).toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(await count(fixture.db, "openReferralInterests")).toBe(1);
  });
});

test("nullable openSlot permits multiple closed/accepted histories but one request links only once", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    await seed(fixture.db);
    for (const request of [null, null, -40, -41]) {
      const id = await insertInterest(fixture.db);
      await fixture.db.execute("UPDATE openReferralInterests SET state=?,referralRequestId=?,closedReason=?,decidedAt=? WHERE id=?", [request === null ? "closed" : "accepted", request, request === null ? "declined" : null, createdAt, id]);
    }
    const id = await insertInterest(fixture.db);
    await expect(fixture.db.execute("UPDATE openReferralInterests SET state='accepted',referralRequestId=-40,decidedAt=? WHERE id=?", [createdAt, id])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    interface SlotRow extends RowDataPacket { openSlot: number | null }
    const [rows] = await fixture.db.query<SlotRow[]>("SELECT openSlot FROM openReferralInterests ORDER BY id");
    expect(rows.map(row => row.openSlot)).toEqual([null, null, null, null, 1]);
    await expect(insertInterest(fixture.db)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });
});

test("signed FK references reject missing parents and RESTRICT deletes at every storage edge", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    await seed(fixture.db);
    const { id } = await storageInterest(fixture.db, -10, 1);
    await fixture.db.execute("UPDATE openReferralInterests SET state='accepted',referralRequestId=-40,decidedAt=? WHERE id=?", [createdAt, id]);
    const before = await dataSnapshot(fixture.db);
    // Every declared edge is exercised, not just checked for a similarly named constraint.
    const edges = [
      ["openReferralConsents", "canonicalPersonId", "id=1"], ["openReferralConsents", "actorUserId", "id=1"],
      ["openReferralTargets", "consentId", "consentId=1"], ["openReferralTargets", "companyId", "consentId=1"], ["openReferralTargets", "catalogJobId", "consentId=1"],
      ["openReferralWeekCounters", "referrerPersonId", "referrerPersonId=-1"],
      ["openReferralCardGrants", "referrerPersonId", "consentId=1"], ["openReferralCardGrants", "seekerPersonId", "consentId=1"], ["openReferralCardGrants", "consentId", "consentId=1"], ["openReferralCardGrants", "companyId", "consentId=1"],
      ["openReferralInterests", "referrerPersonId", `id=${id}`], ["openReferralInterests", "seekerPersonId", `id=${id}`], ["openReferralInterests", "consentId", `id=${id}`], ["openReferralInterests", "companyId", `id=${id}`], ["openReferralInterests", "catalogJobId", `id=${id}`], ["openReferralInterests", "referralRequestId", `id=${id}`],
      ["openReferralOutbox", "consentId", `interestId=${id}`], ["openReferralOutbox", "interestId", `interestId=${id}`],
    ];
    for (const [table, column, where] of edges) await expect(fixture.db.query(`UPDATE ${table} SET ${column}=99999 WHERE ${where}`)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    for (const deletion of ["DELETE FROM users WHERE id=101", "DELETE FROM canonicalPeople WHERE id=1", "DELETE FROM companies WHERE id=-20", "DELETE FROM catalogJobs WHERE id=-30", "DELETE FROM referralRequests WHERE id=-40", "DELETE FROM openReferralConsents WHERE id=1", `DELETE FROM openReferralInterests WHERE id=${id}`]) {
      await expect(fixture.db.query(deletion)).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    }
    expect(await dataSnapshot(fixture.db)).toEqual(before);
  });
});

test("consent, counter, state, self-pair and exact fourteen-day checks reject invalid writes", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    await seed(fixture.db);
    const { id } = await storageInterest(fixture.db, -10, 1);
    const before = await dataSnapshot(fixture.db);
    const invalid = [
      "UPDATE openReferralConsents SET consent=0 WHERE id=1",
      "UPDATE openReferralConsents SET consent=2 WHERE id=1",
      "UPDATE openReferralConsents SET jobFunction=NULL WHERE id=1",
      "UPDATE openReferralConsents SET preferenceKind='remote' WHERE id=1",
      "UPDATE openReferralConsents SET countryCode=NULL WHERE id=1",
      "UPDATE openReferralWeekCounters SET used=-1", "UPDATE openReferralWeekCounters SET used=6",
      `UPDATE openReferralInterests SET referrerPersonId=seekerPersonId WHERE id=${id}`,
      `UPDATE openReferralInterests SET expiresAt=DATE_ADD(createdAt,INTERVAL 13 DAY) WHERE id=${id}`,
      `UPDATE openReferralInterests SET expiresAt=DATE_ADD(DATE_ADD(createdAt,INTERVAL 14 DAY),INTERVAL 1000 MICROSECOND) WHERE id=${id}`,
      `UPDATE openReferralInterests SET state='accepted' WHERE id=${id}`,
      `UPDATE openReferralInterests SET state='closed' WHERE id=${id}`,
      `UPDATE openReferralInterests SET referralRequestId=-40 WHERE id=${id}`,
      `UPDATE openReferralInterests SET decidedAt='${createdAt}' WHERE id=${id}`,
      `UPDATE openReferralInterests SET closedReason='expired' WHERE id=${id}`,
      `UPDATE openReferralInterests SET state='accepted',referralRequestId=-40,decidedAt='${createdAt}',closedReason='declined' WHERE id=${id}`,
      `UPDATE openReferralInterests SET state='closed',decidedAt='${createdAt}',closedReason='expired',referralRequestId=-40 WHERE id=${id}`,
    ];
    for (const sql of invalid) await expect(fixture.db.query(sql), sql).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(fixture.db.query(`UPDATE openReferralInterests SET state='invented' WHERE id=${id}`)).rejects.toMatchObject({ code: "WARN_DATA_TRUNCATED" });
    expect(await dataSnapshot(fixture.db)).toEqual(before);
  });
});

test("storage seam: aliases serialize on one person-week counter; sixth, loser and replay use no quota", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    await seed(fixture.db);
    const a = await fixture.connect();
    const b = await fixture.connect();
    let releaseLock: () => void = () => { throw new Error("Lock barrier not initialized"); };
    let signalLocked: () => void = () => { throw new Error("Lock signal not initialized"); };
    const locked = new Promise<void>(resolve => { signalLocked = resolve; });
    const release = new Promise<void>(resolve => { releaseLock = resolve; });
    const firstKey = randomUUID();
    const first = storageInterest(a, -10, 1, firstKey, async () => { signalLocked(); await release; });
    // If the first transaction fails, propagate it rather than hanging on the barrier.
    await Promise.race([locked, first.then(() => { throw new Error("Missing counter lock signal"); })]);
    try {
      // A second alias's NOWAIT locking read must hit the very same physical counter row.
      await b.beginTransaction();
      await expect(b.execute("SELECT used FROM openReferralWeekCounters WHERE referrerPersonId=(SELECT canonicalPersonId FROM users WHERE id=-11) AND weekStart=? FOR UPDATE NOWAIT", [weekStart])).rejects.toMatchObject({ code: "ER_LOCK_NOWAIT" });
    } finally {
      try { await b.rollback(); }
      finally { releaseLock(); await first; }
    }
    const original = await first;
    await storageInterest(b, -11, 2);
    expect(await usage(fixture.db)).toBe(2);
    const beforeLoser = await dataSnapshot(fixture.db);
    await expect(storageInterest(b, -11, 1)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(await dataSnapshot(fixture.db)).toEqual(beforeLoser); // Includes counter and outbox rollback.
    for (const seeker of [3, 4, 5]) await storageInterest(a, -10, seeker);
    expect(await usage(fixture.db)).toBe(5);
    // Closing a successful interest must not restore this week's creation allowance.
    await fixture.db.execute("UPDATE openReferralInterests SET state='closed',closedReason='declined',decidedAt=? WHERE id=?", [createdAt, original.id]);
    const full = await dataSnapshot(fixture.db);
    await expect(storageInterest(b, -11, 6)).rejects.toThrow("storage weekly cap");
    expect(await dataSnapshot(fixture.db)).toEqual(full);
    expect(await storageInterest(b, -11, 1, firstKey)).toEqual({ id: original.id, replayed: true });
    await expect(storageInterest(b, -11, 7, firstKey)).rejects.toThrow("storage replay binding mismatch");
    expect(await dataSnapshot(fixture.db)).toEqual(full);
    expect(await count(fixture.db, "openReferralWeekCounters")).toBe(1);
    expect(await count(fixture.db, "openReferralInterests")).toBe(5);
    expect(await count(fixture.db, "openReferralOutbox")).toBe(5);
  });
});
