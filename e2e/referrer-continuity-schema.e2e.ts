import { randomUUID } from "node:crypto";
import type { Connection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { committedIntent, createdAt, digest, eventRow, expiresAt, intentRow, insert, legacySnapshot,
  migrationSql, provenIntent, snapshot, tables, withDatabase, type Values } from "./referrerContinuitySchema.testkit";

interface Column extends RowDataPacket { TABLE_NAME: string; COLUMN_NAME: string; COLUMN_TYPE: string; IS_NULLABLE: string; COLLATION_NAME: string | null; COLUMN_DEFAULT: string | null; EXTRA: string }
interface Index extends RowDataPacket { TABLE_NAME: string; INDEX_NAME: string; NON_UNIQUE: number; columns: string }
interface ForeignKey extends RowDataPacket { TABLE_NAME: string; CONSTRAINT_NAME: string; DELETE_RULE: string; UPDATE_RULE: string; target: string; columns: string; targets: string }

const owner = { normalizedVerifiedEmail: "employee@example.test", canonicalPersonId: 2, canonicalUserId: 2, createdAt };
async function rejectUpdate(db: Connection, table: typeof tables[number] | "verifiedLoginAliases", values: Values, code = "ER_CHECK_CONSTRAINT_VIOLATED") {
  await expect(db.execute(`UPDATE \`${table}\` SET ${Object.keys(values).map(column => `\`${column}\`=?`).join(",")}`, Object.values(values))).rejects.toMatchObject({ code });
}

test("additive empty install imports nothing, preserves fictional founder/business controls, and replays with durable data", async () => {
  await withDatabase(async ({ db, original }) => {
    expect(await snapshot(db)).toEqual(tables.map(() => []));
    expect(await legacySnapshot(db)).toEqual(original);
    const [live] = await db.query<RowDataPacket[]>("SELECT retiredAt,retiredEmploymentVersion,retirementReason FROM verifiedLoginAliases");
    expect(live.every(row => Object.values(row).every(value => value === null))).toBe(true);
    await insert(db, "identityEmailOwners", owner); // Explicit test fixture, NOT a migration backfill.
    const intent = committedIntent();
    await insert(db, "referrerContinuityIntents", intentRow(intent));
    await insert(db, "referrerEmploymentEvents", eventRow(intent));
    await db.execute("UPDATE verifiedLoginAliases SET retiredAt=?,retiredEmploymentVersion=1,retirementReason='gap' WHERE id=2", [createdAt]);
    const before = await snapshot(db, [...tables, "verifiedLoginAliases"]);
    await db.query(migrationSql());
    await db.query(migrationSql());
    expect(await snapshot(db, [...tables, "verifiedLoginAliases"])).toEqual(before);
  });
});

test("partial installation replays after every individual completed SQL statement", async () => {
  test.setTimeout(180_000);
  const statements = migrationSql().replace(/--[^\n]*/g, "").split(";").map(value => value.trim()).filter(Boolean);
  for (let count = 1; count <= statements.length; count++) await withDatabase(async ({ db, connect }) => {
    for (const statement of statements.slice(0, count)) await db.query(statement);
    // A new session models a process restart, including interruption after PREPARE.
    const restarted = await connect();
    try { await restarted.query(migrationSql()); }
    finally { await restarted.end(); }
    expect(await snapshot(db)).toEqual(tables.map(() => []));
  }, false);
});

test("exact columns, signed FKs, collations, nullability and lack of business/clock defaults match the blueprint", async () => {
  await withDatabase(async ({ db }) => {
    const [columns] = await db.query<Column[]>(`SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLLATION_NAME,COLUMN_DEFAULT,EXTRA
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND (TABLE_NAME IN (?,?,?) OR
      TABLE_NAME='verifiedLoginAliases' AND COLUMN_NAME IN ('retiredAt','retiredEmploymentVersion','retirementReason'))`, [...tables]);
    const expected: Record<string, readonly string[]> = {
      identityEmailOwners: ["normalizedVerifiedEmail", "canonicalPersonId", "canonicalUserId", "createdAt"],
      referrerContinuityIntents: ["intentId", "operationId", "version", "sourcePersonId", "sourceUserId", "sessionKeyDigest", "sourceRevocationEpoch", "expectedEmploymentVersion", "purpose", "targetKind", "targetEmail", "expectedWorkosUserId", "resetTokenDigest", "workEmailDomain", "workEmailFingerprint", "receiptDigest", "stateDigest", "state", "attempts", "proof", "result", "createdAt", "expiresAt", "consumedAt", "cancelledAt", "expiredAt"],
      referrerEmploymentEvents: ["canonicalPersonId", "canonicalUserId", "employmentVersion", "operationId", "intentId", "version", "kind", "previousCompanyDomain", "nextCompanyDomain", "previousWorkEmailFingerprint", "nextWorkEmailFingerprint", "previousVerifiedAt", "verifiedAt", "endedAt", "createdAt"],
      verifiedLoginAliases: ["retiredAt", "retiredEmploymentVersion", "retirementReason"],
    };
    const nullable = new Set(["targetEmail", "expectedWorkosUserId", "resetTokenDigest", "workEmailDomain", "workEmailFingerprint", "receiptDigest", "proof", "result", "consumedAt", "cancelledAt", "expiredAt", "previousCompanyDomain", "nextCompanyDomain", "previousWorkEmailFingerprint", "nextWorkEmailFingerprint", "previousVerifiedAt", "verifiedAt", "endedAt", "retiredAt", "retiredEmploymentVersion", "retirementReason"]);
    const enums: Readonly<Record<string, string>> = { purpose: "enum('personal_login','employment_change','employment_gap')", targetKind: "enum('google','password','work_email_otp','gap')", state: "enum('pending','proven','committed','cancelled','expired')", kind: "enum('verified','moved','gap')", retirementReason: "enum('moved','gap')" };
    for (const [table, names] of Object.entries(expected)) expect(columns.filter(row => row.TABLE_NAME === table).map(row => row.COLUMN_NAME).sort()).toEqual([...names].sort());
    for (const column of columns) {
      const name = column.COLUMN_NAME;
      expect(column.COLUMN_DEFAULT).toBeNull();
      expect(column.EXTRA).toBe("");
      expect(column.IS_NULLABLE, name).toBe(nullable.has(name) ? "YES" : "NO");
      if (/^(canonical(Person|User)|source(Person|User))Id$/.test(name)) expect(column.COLUMN_TYPE).toBe("int");
      if (/At$/.test(name)) expect(column.COLUMN_TYPE).toBe("datetime(3)");
      if (name === "version") expect(column.COLUMN_TYPE).toBe("tinyint unsigned");
      if (/EmploymentVersion$/.test(name) || name === "employmentVersion") expect(column.COLUMN_TYPE).toBe("int unsigned");
      if (name === "attempts") expect(column.COLUMN_TYPE).toBe("smallint unsigned");
      if (name === "sourceRevocationEpoch") expect(column.COLUMN_TYPE).toBe("bigint unsigned");
      if (["intentId", "operationId"].includes(name)) expect([column.COLUMN_TYPE, column.COLLATION_NAME]).toEqual(["char(36)", "ascii_bin"]);
      if (/Digest$/.test(name)) expect([column.COLUMN_TYPE, column.COLLATION_NAME]).toEqual(["char(64)", "ascii_bin"]);
      if (/Fingerprint$/.test(name)) expect([column.COLUMN_TYPE, column.COLLATION_NAME]).toEqual(["char(66)", "ascii_bin"]);
      if (/Email$|Domain$/.test(name)) expect([column.COLUMN_TYPE, column.COLLATION_NAME]).toEqual([/Email$/.test(name) ? "varchar(320)" : "varchar(255)", "utf8mb4_bin"]);
      if (name === "expectedWorkosUserId") expect([column.COLUMN_TYPE, column.COLLATION_NAME]).toEqual(["varchar(255)", "ascii_bin"]);
      if (["proof", "result"].includes(name)) expect(column.COLUMN_TYPE).toBe("json");
      if (enums[name]) expect(column.COLUMN_TYPE).toBe(enums[name]);
    }
  });
});

test("declared indexes and RESTRICT references are exact; original alias CASCADE behavior is unchanged", async () => {
  await withDatabase(async ({ db }) => {
    const [indexes] = await db.query<Index[]>(`SELECT TABLE_NAME,INDEX_NAME,NON_UNIQUE,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columns
      FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?,?,?,'verifiedLoginAliases')
      GROUP BY TABLE_NAME,INDEX_NAME,NON_UNIQUE`, [...tables]);
    const expected = [
      ["identityEmailOwners", "PRIMARY", 0, "normalizedVerifiedEmail"], ["identityEmailOwners", "identity_email_owners_person_idx", 1, "canonicalPersonId"], ["identityEmailOwners", "identity_email_owners_user_idx", 1, "canonicalUserId"],
      ["referrerContinuityIntents", "PRIMARY", 0, "intentId"], ["referrerContinuityIntents", "continuity_intents_state_unique", 0, "stateDigest"], ["referrerContinuityIntents", "continuity_intents_operation_unique", 0, "sourceUserId,operationId"], ["referrerContinuityIntents", "continuity_intents_reset_unique", 0, "resetTokenDigest"], ["referrerContinuityIntents", "continuity_intents_receipt_unique", 0, "receiptDigest"], ["referrerContinuityIntents", "continuity_intents_owner_idx", 1, "sourcePersonId,sourceUserId,createdAt"], ["referrerContinuityIntents", "continuity_intents_due_idx", 1, "state,expiresAt"],
      ["referrerEmploymentEvents", "PRIMARY", 0, "canonicalPersonId,employmentVersion"], ["referrerEmploymentEvents", "employment_events_operation_unique", 0, "canonicalPersonId,operationId"], ["referrerEmploymentEvents", "employment_events_intent_unique", 0, "intentId"], ["referrerEmploymentEvents", "employment_events_user_idx", 1, "canonicalUserId,employmentVersion"],
      ["verifiedLoginAliases", "verified_login_alias_retired_event_idx", 1, "canonicalPersonId,retiredEmploymentVersion"],
    ];
    for (const index of expected) expect(indexes.map(row => [row.TABLE_NAME, row.INDEX_NAME, row.NON_UNIQUE, row.columns])).toContainEqual(index);
    const [fks] = await db.query<ForeignKey[]>(`SELECT r.TABLE_NAME,r.CONSTRAINT_NAME,r.DELETE_RULE,r.UPDATE_RULE,k.REFERENCED_TABLE_NAME AS target,
      GROUP_CONCAT(k.COLUMN_NAME ORDER BY k.ORDINAL_POSITION) AS columns,GROUP_CONCAT(k.REFERENCED_COLUMN_NAME ORDER BY k.ORDINAL_POSITION) AS targets
      FROM information_schema.REFERENTIAL_CONSTRAINTS r JOIN information_schema.KEY_COLUMN_USAGE k
      ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME
      WHERE r.CONSTRAINT_SCHEMA=DATABASE() GROUP BY r.TABLE_NAME,r.CONSTRAINT_NAME,r.DELETE_RULE,r.UPDATE_RULE,k.REFERENCED_TABLE_NAME`);
    const newFks = [
      ["identity_email_owners_person_fk", "canonicalPeople", "canonicalPersonId", "id"], ["identity_email_owners_user_fk", "users", "canonicalUserId", "id"],
      ["continuity_intents_person_fk", "canonicalPeople", "sourcePersonId", "id"], ["continuity_intents_user_fk", "users", "sourceUserId", "id"],
      ["employment_events_person_fk", "canonicalPeople", "canonicalPersonId", "id"], ["employment_events_user_fk", "users", "canonicalUserId", "id"],
      ["employment_events_intent_fk", "referrerContinuityIntents", "intentId", "intentId"],
      ["verified_login_alias_retired_event_fk", "referrerEmploymentEvents", "canonicalPersonId,retiredEmploymentVersion", "canonicalPersonId,employmentVersion"],
    ];
    for (const [name, target, columns, targets] of newFks) expect(fks.find(row => row.CONSTRAINT_NAME === name)).toMatchObject({ target, columns, targets, DELETE_RULE: "RESTRICT", UPDATE_RULE: "RESTRICT" });
    // MySQL can lowercase generated FK names; assert the exact references instead.
    const aliasFks = fks.filter(row => row.TABLE_NAME === "verifiedLoginAliases");
    expect(aliasFks).toHaveLength(3);
    for (const [target, columns] of [["canonicalPeople", "canonicalPersonId"], ["users", "canonicalUserId"]]) {
      expect(aliasFks.find(row => row.target === target)).toMatchObject({ target, columns, targets: "id", DELETE_RULE: "CASCADE", UPDATE_RULE: "NO ACTION" });
    }
  });
});

test("ownership syntax and uniqueness refuse competing users, including another user of the same person", async () => {
  await withDatabase(async ({ db }) => {
    await insert(db, "identityEmailOwners", owner);
    for (const canonicalUserId of [2, 3, 4]) await expect(insert(db, "identityEmailOwners", { ...owner, canonicalUserId })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    for (const email of [" Employee@example.test", "EMPLOYEE@example.test", "employee@example.test ", "not-an-email"]) await rejectUpdate(db, "identityEmailOwners", { normalizedVerifiedEmail: email });
    // This tests submitted normalized ownership, not legacy normalization, equivalent-evidence import or allocator cutover.
    await insert(db, "identityEmailOwners", { ...owner, normalizedVerifiedEmail: "another@example.test" });
    expect((await snapshot(db))[0]).toHaveLength(2);
  });
});

test("orphan references, retirement tuples and protected evidence deletion/update fail without changing legacy data", async () => {
  await withDatabase(async ({ db }) => {
    await insert(db, "identityEmailOwners", owner);
    const intent = committedIntent();
    await insert(db, "referrerContinuityIntents", intentRow(intent));
    await insert(db, "referrerEmploymentEvents", eventRow(intent));
    for (const [table, column] of [["identityEmailOwners", "canonicalPersonId"], ["identityEmailOwners", "canonicalUserId"], ["referrerContinuityIntents", "sourcePersonId"], ["referrerContinuityIntents", "sourceUserId"], ["referrerEmploymentEvents", "canonicalPersonId"], ["referrerEmploymentEvents", "canonicalUserId"]] as const) await rejectUpdate(db, table, { [column]: 999 }, "ER_NO_REFERENCED_ROW_2");
    await rejectUpdate(db, "referrerEmploymentEvents", { intentId: randomUUID() }, "ER_NO_REFERENCED_ROW_2");
    const retirementChecks: readonly Values[] = [{ retiredAt: createdAt }, { retiredEmploymentVersion: 1 }, { retirementReason: "gap" }];
    for (const values of retirementChecks) await rejectUpdate(db, "verifiedLoginAliases", values);
    await expect(db.execute("UPDATE verifiedLoginAliases SET retiredAt=?,retiredEmploymentVersion=99,retirementReason='gap' WHERE id=2", [createdAt])).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await db.execute("UPDATE verifiedLoginAliases SET retiredAt=?,retiredEmploymentVersion=1,retirementReason='gap' WHERE id=2", [createdAt]);
    for (const table of ["canonicalPeople", "users", "referrerContinuityIntents", "referrerEmploymentEvents"]) await expect(db.query(`DELETE FROM \`${table}\``)).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    await expect(db.query("UPDATE canonicalPeople SET id=20 WHERE id=2")).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    // Independent FKs deliberately cannot attest a source-user/person pair or event/intent/result agreement.
  });
});

test("operation, challenge, password-reset, enrollment-receipt and employment replay keys remain unique", async () => {
  await withDatabase(async ({ db }) => {
    const base = intentRow();
    await insert(db, "referrerContinuityIntents", base);
    await expect(insert(db, "referrerContinuityIntents", { ...intentRow(), operationId: base.operationId })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insert(db, "referrerContinuityIntents", { ...intentRow(), stateDigest: base.stateDigest })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await insert(db, "referrerContinuityIntents", { ...intentRow(), operationId: base.operationId, sourcePersonId: 3, sourceUserId: 3 });
    for (const kind of ["password", "work_email_otp"] as const) {
      const target: Values = kind === "password" ? { purpose: "personal_login", targetKind: kind, targetEmail: "personal@example.test", expectedWorkosUserId: "user_fixture", resetTokenDigest: digest() }
        : { purpose: "employment_change", targetKind: kind, workEmailDomain: "employer.example.test", workEmailFingerprint: `h:${digest()}`, receiptDigest: digest() };
      await insert(db, "referrerContinuityIntents", { ...intentRow(), ...target });
      await expect(insert(db, "referrerContinuityIntents", { ...intentRow(), ...target })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    }
    const intent = committedIntent();
    await insert(db, "referrerContinuityIntents", intentRow(intent));
    const event = eventRow(intent);
    await insert(db, "referrerEmploymentEvents", event);
    const next = committedIntent();
    await insert(db, "referrerContinuityIntents", intentRow(next));
    for (const values of [{ ...eventRow(next) }, { ...eventRow(next), employmentVersion: 2, operationId: event.operationId }, { ...event, employmentVersion: 2, operationId: randomUUID() }]) await expect(insert(db, "referrerEmploymentEvents", values)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });
});

test("literal, scalar, target, terminal-state, absolute-time and employment tuple checks reject invalid writes", async () => {
  await withDatabase(async ({ db }) => {
    await insert(db, "referrerContinuityIntents", intentRow());
    const checks: readonly Values[] = [
      { version: 2 }, { intentId: "not-a-uuid" }, { operationId: randomUUID().toUpperCase() }, { sessionKeyDigest: "g".repeat(64) }, { stateDigest: "A".repeat(64) },
      { sourceRevocationEpoch: 9007199254740992 }, { sourceRevocationEpoch: Date.parse("2026-12-01T00:00:00.124Z") },
      { targetEmail: "personal@example.test" }, { purpose: "personal_login" }, { workEmailDomain: "employer.example.test" },
      { state: "proven" }, { state: "committed" }, { proof: "{}" }, { result: "{}" }, { consumedAt: createdAt }, { cancelledAt: createdAt }, { expiredAt: expiresAt },
      { state: "cancelled", cancelledAt: expiresAt }, { state: "expired", expiredAt: createdAt }, { expiresAt: "2026-12-01 00:10:00.124" },
      { createdAt: "9999-12-31 23:59:59.999", expiresAt: "9999-12-31 23:59:59.999" },
      { targetKind: "password", purpose: "personal_login", targetEmail: "personal@example.test", expectedWorkosUserId: "user_fixture" },
      { targetKind: "google", purpose: "personal_login", targetEmail: "PERSONAL@example.test" },
      { targetKind: "work_email_otp", purpose: "employment_change", workEmailDomain: "example.test", workEmailFingerprint: "x".repeat(66) },
    ];
    for (const values of checks) await rejectUpdate(db, "referrerContinuityIntents", values);
    const rangeChecks: readonly Values[] = [{ attempts: -1 }, { attempts: 65536 }, { expectedEmploymentVersion: 4294967296 }];
    for (const values of rangeChecks) await rejectUpdate(db, "referrerContinuityIntents", values, "ER_WARN_DATA_OUT_OF_RANGE");
    await rejectUpdate(db, "referrerContinuityIntents", { state: "invented" }, "WARN_DATA_TRUNCATED");
    const intent = committedIntent();
    await insert(db, "referrerContinuityIntents", intentRow(intent));
    await insert(db, "referrerEmploymentEvents", eventRow(intent));
    const eventChecks: readonly Values[] = [{ version: 2 }, { employmentVersion: 0 }, { previousVerifiedAt: null }, { previousWorkEmailFingerprint: null }, { previousCompanyDomain: "EMPLOYER.example.test" }, { endedAt: null }, { endedAt: "2026-12-01 00:00:00.124" }, { nextCompanyDomain: "next.example.test" }, { kind: "verified" }, { kind: "moved" }];
    for (const values of eventChecks) await rejectUpdate(db, "referrerEmploymentEvents", values);
  });
});

test("two connections contend for one normalized ownership key and one source-scoped conditional consumption", async () => {
  await withDatabase(async ({ db, connect }) => {
    const outcomes = await Promise.all([2, 3].map(async id => {
      const connection = await connect();
      try { await insert(connection, "identityEmailOwners", { ...owner, canonicalPersonId: id, canonicalUserId: id }); return "inserted"; }
      catch (error) { expect(error).toMatchObject({ code: "ER_DUP_ENTRY" }); return "duplicate"; }
      finally { await connection.end(); }
    }));
    expect(outcomes.sort()).toEqual(["duplicate", "inserted"]);
    const intent = provenIntent(), row = intentRow(intent), result = intentRow(committedIntent()).result;
    await insert(db, "referrerContinuityIntents", row);
    const consume = async (sourceUserId: number, sessionKeyDigest: string) => {
      const connection = await connect();
      try {
        const [outcome] = await connection.execute<ResultSetHeader>(`UPDATE referrerContinuityIntents SET state='committed',consumedAt=?,result=?
          WHERE intentId=? AND sourcePersonId=2 AND sourceUserId=? AND sessionKeyDigest=? AND sourceRevocationEpoch=?
          AND expectedEmploymentVersion=0 AND stateDigest=? AND state='proven' AND expiresAt>?`,
        [createdAt, result, intent.intentId, sourceUserId, sessionKeyDigest, intent.source.sourceRevocationEpoch, intent.stateDigest, createdAt]);
        return outcome.affectedRows;
      } finally { await connection.end(); }
    };
    expect(await consume(3, intent.source.sessionKeyDigest)).toBe(0);
    expect(await consume(2, digest())).toBe(0);
    expect((await Promise.all([consume(2, intent.source.sessionKeyDigest), consume(2, intent.source.sessionKeyDigest)])).sort()).toEqual([0, 1]);
    const events = [committedIntent(), committedIntent()];
    for (const event of events) await insert(db, "referrerContinuityIntents", intentRow(event));
    const versions = await Promise.all(events.map(async event => {
      const connection = await connect();
      try { await insert(connection, "referrerEmploymentEvents", eventRow(event)); return "inserted"; }
      catch (error) { expect(error).toMatchObject({ code: "ER_DUP_ENTRY" }); return "duplicate"; }
      finally { await connection.end(); }
    }));
    expect(versions.sort()).toEqual(["duplicate", "inserted"]); // Unique version, not a latest+1 allocator.
    // Predicate proof only: no claim that SQL validates sessions, attests nested JSON or supplies a production service.
  });
});
