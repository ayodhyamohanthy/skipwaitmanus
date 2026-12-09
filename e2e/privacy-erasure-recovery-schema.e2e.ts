import { randomUUID } from "node:crypto";
import type { ResultSetHeader } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { erasureRecoveryNoticeSchema, erasureRecoveryReceiptSchema, erasureRecoveryRecipientSchema, type ErasureRecoveryReceipt } from "../shared/privacyErasureRecovery";
import { assertMetadata, at, claim, deletion, encrypted, insert, localOptions, migration, purged, readReceipt, receipt, snapshot, sqlTime, storageRow, table, update, withDatabase, type Values } from "./privacy-erasure-recovery-schema.fixture";

const cases = (rows: Values[]) => rows;

test("0142 exists before any database access; unsafe or implicit DSNs are refused", () => {
  expect(migration().trim()).not.toBe("");
  for (const value of [undefined, "mysql://root@remote.invalid/skipwait", "postgres://root@127.0.0.1/skipwait", "mysql://root@127.0.0.1/production", "mysql://root@127.0.0.1/skipwait?x=1"]) expect(() => localOptions(value)).toThrow();
});

test("0142 creates exactly one empty additive table with exact metadata and replays twice", async () => {
  await withDatabase(async f => {
    await f.apply();
    await assertMetadata(f.db);
    const before = await snapshot(f.db);
    expect(Object.keys(before).sort()).toEqual(["canonicalPeople", "privacyRequests", table, "users"].sort());
    expect(before[table]?.rows).toEqual([]);
    await f.apply(); await f.apply();
    expect(await snapshot(f.db)).toEqual(before);
  });
});

test("valid state variants reconstruct strict receipts; replay/reconnect preserves every byte and millisecond", async () => {
  await withDatabase(async f => {
    await f.apply();
    const base = receipt();
    const dispatched = { ...base.notice, state: "uncertain", attempts: 1, provider: "zeptomail", attemptedAt: at(300) } as const;
    const sent = { ...dispatched, state: "sent", acceptedAt: at(400), evidenceDigest: "e".repeat(64) } as const;
    const variants: Partial<ErasureRecoveryReceipt>[] = [{}, { subject: { userId: 2147483647, personId: null, accountIds: [2147483647] }, revision: Number.MAX_SAFE_INTEGER, fence: Number.MAX_SAFE_INTEGER },
      { recipient: encrypted(), notice: { ...base.notice, provider: "resend" } }, { recipient: { state: "unavailable" }, legacyNotice: "uncertain", deletion: deletion("ddddddp") },
      { recipient: encrypted(), deletion: deletion("dnfpppp") }, { recipient: encrypted(), deletion: deletion("ddddddd") },
      { recipient: encrypted(), deletion: deletion("ddddddd"), notice: dispatched },
      { recipient: encrypted(), deletion: deletion("ddddddd"), notice: { ...dispatched, state: "sending" }, lease: { token: randomUUID().toUpperCase(), claimedAt: at(250), expiresAt: at(30_250) } },
      { recipient: encrypted(), deletion: deletion("ddddddd"), notice: { ...dispatched, state: "failed", attempts: 5, retryAt: at(60_300) } },
      { recipient: encrypted(), deletion: deletion("ddddddd"), notice: sent }, { recipient: purged(), deletion: deletion("ddddddd"), notice: dispatched },
      { recipient: purged(), deletion: deletion("ddddddd"), notice: sent, completedAt: at(600) },
      { recipient: { state: "verified_absent", checkedAt: at(100) }, deletion: deletion("nnnnnnn"), notice: { ...base.notice, state: "not_needed" }, completedAt: at(600) },
    ];
    for (const [index, changes] of variants.entries()) {
      const value = receipt({ ...changes, requestId: index + 1, notice: { ...(changes.notice ?? base.notice), key: randomUUID().toUpperCase() } });
      await insert(f.db, value);
      expect(await readReceipt(f.db, index + 1)).toEqual(value);
    }
    const before = await snapshot(f.db);
    await f.db.query("SET SESSION time_zone='+05:30'; SET SESSION group_concat_max_len=4");
    await f.apply(); await f.apply();
    expect(await snapshot(f.db)).toEqual(before);
    f.db.destroy(); // Durable DDL/receipt survives process connection loss.
    const reconnected = await f.connect();
    await f.apply(reconnected);
    expect(await snapshot(reconnected)).toEqual(before);
    f.db = reconnected;
  });
});

test("request and notice uniqueness plus all signed foreign-key parents RESTRICT deletes/updates", async () => {
  await withDatabase(async f => {
    await f.apply();
    const value = receipt(); await insert(f.db, value);
    await expect(insert(f.db, receipt())).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insert(f.db, receipt({ requestId: 2, notice: value.notice }))).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    for (const changes of cases([{ requestId: 999 }, { subjectUserId: 999, accountIdsJson: "[999]" }, { subjectPersonId: 999 }])) await expect(insert(f.db, receipt({ requestId: 3 }), changes)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    const before = await snapshot(f.db);
    for (const parent of ["privacyRequests", "users", "canonicalPeople"]) for (const sql of [`DELETE FROM ${parent} WHERE id=1`, `UPDATE ${parent} SET id=99 WHERE id=1`]) {
      await expect(f.db.query(sql)).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
      expect(await snapshot(f.db)).toEqual(before);
    }
  });
});

test("scalar, JSON, lease, recipient-envelope and lifetime boundaries fail closed", async () => {
  await withDatabase(async f => {
    await f.apply(); await insert(f.db, receipt());
    const invalid: Values[] = [{ v: 1 }, { requestId: 0 }, { subjectPersonId: 0 }, { revision: 0 }, { fence: 0 }, { revision: "9007199254740992" }, { fence: "9007199254740992" },
      ...["[]", "{}", "[1,1]", "[0,1]", "[1,2147483648]", "[1,1.5]", '[1,"2"]', "[2]", "[1,null]"].map(accountIdsJson => ({ accountIdsJson })),
      { deletionStepsJson: "{}" }, { deletionStepsJson: JSON.stringify({ ...deletion().steps, extra: "pending" }) }, { deletionStepsJson: JSON.stringify({ ...deletion().steps, access_ended: null }) },
      { leaseToken: randomUUID() }, { leaseClaimedAt: sqlTime(at(500)) }, { leaseExpiresAt: sqlTime(at(30_500)) },
      { leaseToken: randomUUID(), leaseClaimedAt: sqlTime(at(500)), leaseExpiresAt: sqlTime(at(30_499)) },
      { noticeKey: "invalid" }, { noticeKey: "00000000-0000-0000-0000-000000000001" }, { messageDigest: "A".repeat(64) }, { messageDigest: "a".repeat(63) },
      { recipientCheckedAt: sqlTime(at(100)) }, { recipientCapturedAt: sqlTime(at(100)) }, { recipientKeyId: "a".repeat(64) },
      { createdAt: sqlTime(at(901)) }, { updatedAt: sqlTime(at(-1)) }, { completedAt: sqlTime(at(600)) },
    ];
    const before = await snapshot(f.db);
    for (const changes of invalid) { await expect(update(f.db, changes), JSON.stringify(changes)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" }); expect(await snapshot(f.db)).toEqual(before); }
    await update(f.db, { ...storageRow(receipt({ recipient: encrypted() })) });
    for (const changes of cases([{ recipientAlgorithm: null }, { recipientKeyId: null }, { recipientIv: null }, { recipientTag: null }, { recipientCiphertext: null }, { recipientCheckedAt: sqlTime(at()) }, { recipientPurgedAt: sqlTime(at(200)) },
      { recipientExpiresAt: sqlTime(at(86_400_101)) }, { recipientCapturedAt: sqlTime(at(-1)), recipientExpiresAt: sqlTime(at(86_399_999)) }, { recipientKeyId: "A".repeat(64) }, { recipientIv: "b".repeat(23) }, { recipientTag: "c".repeat(31) }, { recipientCiphertext: "a" }, { recipientCiphertext: "" }, { recipientCiphertext: "AB" }, { recipientCiphertext: "ab\n" }])) await expect(update(f.db, changes), JSON.stringify(changes)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await update(f.db, { recipientCiphertext: "00", recipientIv: "0".repeat(24), recipientTag: "f".repeat(32) });
    await expect(update(f.db, { recipientCiphertext: "ab".repeat(1281) })).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    for (const changes of cases([{ revision: -1 }, { fence: "18446744073709551616" }])) await expect(update(f.db, changes)).rejects.toMatchObject({ code: "ER_WARN_DATA_OUT_OF_RANGE" });
    for (const changes of cases([{ legacyNotice: "invented" }, { recipientState: "invented" }, { noticeState: "invented" }, { noticeProvider: "invented" }, { deletionReason: "email_failed" }])) await expect(update(f.db, changes)).rejects.toMatchObject({ code: "WARN_DATA_TRUNCATED" });
  });
});

test("UUID casing/version/variant and hex newline boundaries match the locked Zod contract", async () => {
  await withDatabase(async f => {
    await f.apply(); const base = receipt({ recipient: encrypted() }); await insert(f.db, base);
    const lease = { token: base.notice.key, claimedAt: at(500), expiresAt: at(30_500) };
    const valid = ["00000000-0000-0000-0000-000000000000", "ffffffff-ffff-ffff-ffff-ffffffffffff",
      ...[1, 2, 3, 4, 5, 6, 7, 8].map(version => `aBcDeF01-2345-${version}aBc-ABcD-aBcDeF012345`)];
    for (const key of valid) {
      const value = receipt({ ...base, notice: { ...base.notice, key }, lease: { ...lease, token: key } });
      await update(f.db, storageRow(value)); expect(await readReceipt(f.db)).toEqual(value);
    }
    const invalid = ["FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF", "fFfFfFfF-FfFf-fFfF-fFfF-FfFfFfFfFfFf",
      "00000000-0000-0000-0000-000000000001", "abcdef01-2345-0abc-8abc-abcdef012345", "abcdef01-2345-9abc-8abc-abcdef012345",
      "abcdef01-2345-4abc-7abc-abcdef012345", "abcdef01-2345-4abc-cabc-abcdef012345",
      "abcdef01-2345-4abc-8abc-abcdef01234\n", ...["\n", "\r", "\t", " ", "\n "].map(suffix => "abcdef01-2345-4abc-8abc-abcdef012345" + suffix)];
    const before = await snapshot(f.db);
    for (const key of invalid) {
      expect(erasureRecoveryNoticeSchema.safeParse({ ...base.notice, key }).success, key).toBe(false);
      expect(erasureRecoveryReceiptSchema.safeParse({ ...base, lease: { ...lease, token: key } }).success, key).toBe(false);
      for (const column of ["noticeKey", "leaseToken"]) await expect(update(f.db, { [column]: key }), `${column}: ${JSON.stringify(key)}`).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
      expect(await snapshot(f.db)).toEqual(before);
    }
    const sent = receipt({ recipient: encrypted(), deletion: deletion("ddddddd"), notice: { ...base.notice, state: "sent", attempts: 1, provider: "resend", attemptedAt: at(300), acceptedAt: at(400), evidenceDigest: "e".repeat(64) } });
    await update(f.db, storageRow(sent));
    for (const field of ["messageDigest", "evidenceDigest"] as const) for (const value of ["a".repeat(63) + "\n", ...["\n", "\r", "\t", " ", "\n "].map(suffix => "a".repeat(64) + suffix)]) {
      expect(erasureRecoveryNoticeSchema.safeParse({ ...sent.notice, [field]: value }).success).toBe(false);
      await expect(update(f.db, { [field === "evidenceDigest" ? "noticeEvidenceDigest" : field]: value })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    }
    for (const [field, column, length] of [["keyId", "recipientKeyId", 64], ["iv", "recipientIv", 24], ["tag", "recipientTag", 32], ["ciphertext", "recipientCiphertext", 2560]] as const) {
      for (const value of ["a".repeat(length - 1) + "\n", ...["\n", "\r", "\t", " ", "\n "].map(suffix => "a".repeat(length) + suffix)]) {
        expect(erasureRecoveryRecipientSchema.safeParse({ ...encrypted(), [field]: value }).success).toBe(false);
        await expect(update(f.db, { [column]: value })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
      }
    }
    expect(await readReceipt(f.db)).toEqual(sent);
  });
});

test("every ordered deletion prefix/failure is representable and contradictory progress is rejected", async () => {
  await withDatabase(async f => {
    await f.apply(); await insert(f.db, receipt({ recipient: encrypted() }));
    for (let prefix = 0; prefix <= 7; prefix++) for (const settled of ["d", "n"]) for (const fail of [false, true]) {
      if (prefix === 7 && fail) continue;
      const letters = settled.repeat(prefix) + (fail ? "f" : "") + "p".repeat(7 - prefix - Number(fail));
      const value = receipt({ recipient: encrypted(), deletion: deletion(letters) });
      await update(f.db, storageRow(value)); expect(await readReceipt(f.db)).toEqual(value);
    }
    await update(f.db, storageRow(receipt({ recipient: encrypted() })));
    for (const letters of ["pdppppp", "ffppppp", "dfdpppp", "ddddddf"]) {
      const progress = deletion(letters);
      const changes = { deletionStepsJson: JSON.stringify(progress.steps), deletionReason: letters === "ddddddf" ? null : progress.reason };
      await expect(update(f.db, changes), letters).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    }
    for (const changes of cases([{ deletionConfirmedAt: sqlTime(at(200)) }, { deletionReason: "step_error" }, { deletionStepsJson: JSON.stringify(deletion("ddddddd").steps) }, { recipientState: "unresolved", deletionStepsJson: JSON.stringify(deletion("dpppppp").steps) }, { recipientState: "unavailable" }])) await expect(update(f.db, changes)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  });
});

test("notice evidence, dispatch/recipient windows, legacy uncertainty and completion implications are exact", async () => {
  await withDatabase(async f => {
    await f.apply();
    const base = receipt({ recipient: encrypted(), deletion: deletion("ddddddd") }); await insert(f.db, base);
    const before = await snapshot(f.db);
    for (const changes of cases([{ noticeState: "sending" }, { noticeAttempts: 1 }, { noticeAttemptedAt: sqlTime(at(300)) }, { noticeRetryAt: sqlTime(at(60_300)) }, { noticeAcceptedAt: sqlTime(at(400)) }, { noticeEvidenceDigest: "e".repeat(64) }, { noticeState: "not_needed" }, { legacyNotice: "uncertain", recipientState: "verified_absent", recipientCheckedAt: sqlTime(at(100)) }])) await expect(update(f.db, changes)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    expect(await snapshot(f.db)).toEqual(before);
    const attempted = receipt({ ...base, notice: { ...base.notice, state: "uncertain", attempts: 1, provider: "resend", attemptedAt: at(300) } });
    await update(f.db, storageRow(attempted));
    for (const changes of cases([{ deletionConfirmedAt: null, deletionStepsJson: JSON.stringify(deletion().steps) }, { noticeAttempts: 0 }, { noticeAttempts: 6 }, { noticeProvider: null }, { noticeAttemptedAt: null }, { noticeAttemptedAt: sqlTime(at(199)) }, { noticeState: "sending" }, { noticeState: "failed" }, { noticeState: "sent" }, { legacyNotice: "uncertain" }, { noticeRetryAt: sqlTime(at(60_300)) }, { noticeAcceptedAt: sqlTime(at(400)), noticeEvidenceDigest: "e".repeat(64) }, { updatedAt: sqlTime(at(299)) }, { completedAt: sqlTime(at(600)) }])) await expect(update(f.db, changes)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await update(f.db, { noticeState: "failed", noticeRetryAt: sqlTime(at(60_300)) });
    await expect(update(f.db, { noticeRetryAt: sqlTime(at(60_299)) })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    const sent = receipt({ ...attempted, notice: { ...attempted.notice, state: "sent", acceptedAt: at(400), evidenceDigest: "e".repeat(64) } });
    await update(f.db, storageRow(sent));
    for (const changes of cases([{ noticeAcceptedAt: null }, { noticeEvidenceDigest: null }, { noticeEvidenceDigest: "A".repeat(64) }, { noticeAcceptedAt: sqlTime(at(299)) }, { completedAt: sqlTime(at(600)) }])) await expect(update(f.db, changes)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    const completed = receipt({ ...sent, recipient: purged(), completedAt: at(600) }); await update(f.db, storageRow(completed));
    for (const changes of cases([{ recipientPurgedAt: sqlTime(at(99)) }, { recipientPurgedAt: sqlTime(at(299)) }, { completedAt: sqlTime(at(499)) }, { leaseToken: randomUUID(), leaseClaimedAt: sqlTime(at(550)), leaseExpiresAt: sqlTime(at(30_550)) }])) await expect(update(f.db, changes)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await update(f.db, { completedAt: null }); // Settled completion is permitted, never forced by DDL.
    await update(f.db, { noticeAttemptedAt: sqlTime(at(86_400_100)), noticeAcceptedAt: sqlTime(at(86_400_200)), recipientPurgedAt: sqlTime(at(86_400_300)), updatedAt: sqlTime(at(86_400_900)) }).then(() => { throw new Error("Expired dispatch was accepted"); }, error => expect(error).toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" }));
    const absent = receipt({ deletion: deletion("ddddddd"), recipient: { state: "verified_absent", checkedAt: at(100) }, notice: { ...base.notice, state: "not_needed" }, completedAt: at(600) });
    await update(f.db, storageRow(absent)); expect(await readReceipt(f.db)).toEqual(absent);
    for (const changes of cases([{ noticeProvider: "resend" }, { recipientCheckedAt: null }, { recipientCheckedAt: sqlTime(at(201)) }, { completedAt: sqlTime(at(199)) }])) await expect(update(f.db, changes)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  });
});

const drift: readonly (readonly [string, string])[] = [
  ["incompatible table", `DROP TABLE ${table}; CREATE TABLE ${table} (preserved INT NOT NULL) ENGINE=InnoDB; INSERT INTO ${table} VALUES (77)`],
  ["view", `DROP TABLE ${table}; CREATE VIEW ${table} AS SELECT id FROM privacyRequests`],
  ["table collation", `ALTER TABLE ${table} DEFAULT CHARACTER SET ascii COLLATE ascii_general_ci`],
  ["column type", `ALTER TABLE ${table} MODIFY v SMALLINT UNSIGNED NOT NULL`],
  ["column precision", `ALTER TABLE ${table} MODIFY updatedAt DATETIME NOT NULL`],
  ["column order", `ALTER TABLE ${table} MODIFY updatedAt DATETIME(3) NOT NULL FIRST`],
  ["nullability", `ALTER TABLE ${table} MODIFY messageDigest VARCHAR(65) CHARACTER SET ascii COLLATE ascii_bin NULL`],
  ["default", `ALTER TABLE ${table} ALTER revision SET DEFAULT 1`],
  ["automatic update", `ALTER TABLE ${table} MODIFY updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)`],
  ["column collation", `ALTER TABLE ${table} MODIFY noticeKey VARCHAR(37) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL`],
  ["extra column", `ALTER TABLE ${table} ADD COLUMN unexpected INT NULL`],
  ["extra index", `ALTER TABLE ${table} ADD KEY unexpected (updatedAt)`],
  ["missing index", `ALTER TABLE ${table} DROP INDEX erasure_recovery_due_idx`],
  ["invisible index", `ALTER TABLE ${table} ALTER INDEX erasure_recovery_due_idx INVISIBLE`],
  ["index order", `ALTER TABLE ${table} DROP INDEX erasure_recovery_due_idx,ADD KEY erasure_recovery_due_idx (noticeRetryAt,noticeState,requestId)`],
  ["index prefix", `ALTER TABLE ${table} DROP INDEX erasure_recovery_notice_unique,ADD UNIQUE KEY erasure_recovery_notice_unique (noticeKey(30))`],
  ["uniqueness", `ALTER TABLE ${table} DROP INDEX erasure_recovery_notice_unique,ADD KEY erasure_recovery_notice_unique (noticeKey)`],
  ["missing check", `ALTER TABLE ${table} DROP CHECK erasure_recovery_counter_ck`],
  ["disabled check", `ALTER TABLE ${table} ALTER CHECK erasure_recovery_counter_ck NOT ENFORCED`],
  ["changed check", `ALTER TABLE ${table} DROP CHECK erasure_recovery_counter_ck,ADD CONSTRAINT erasure_recovery_counter_ck CHECK (revision>0 AND fence>0)`],
  ["missing foreign key", `ALTER TABLE ${table} DROP FOREIGN KEY erasure_recovery_person_fk`],
  ["foreign key action", `ALTER TABLE ${table} DROP FOREIGN KEY erasure_recovery_person_fk; ALTER TABLE ${table} ADD CONSTRAINT erasure_recovery_person_fk FOREIGN KEY (subjectPersonId) REFERENCES canonicalPeople(id) ON DELETE CASCADE ON UPDATE RESTRICT`],
  ["foreign key target", `CREATE TABLE alternatePeople LIKE canonicalPeople; INSERT INTO alternatePeople SELECT * FROM canonicalPeople; ALTER TABLE ${table} DROP FOREIGN KEY erasure_recovery_person_fk; ALTER TABLE ${table} ADD CONSTRAINT erasure_recovery_person_fk FOREIGN KEY (subjectPersonId) REFERENCES alternatePeople(id) ON DELETE RESTRICT ON UPDATE RESTRICT`],
  ["trigger", `CREATE TRIGGER erasure_unexpected BEFORE INSERT ON ${table} FOR EACH ROW SET NEW.revision=1`],
];
for (const [label, sql] of drift) test(`0142 refuses ${label} drift before CREATE without rewriting data/definitions`, async () => {
  await withDatabase(async f => {
    await f.apply(); await insert(f.db, receipt()); await f.db.query(sql);
    const before = await snapshot(f.db);
    await expect(f.apply()).rejects.toMatchObject({ code: "ER_INVALID_JSON_TEXT_IN_PARAM" });
    expect(await snapshot(f.db)).toEqual(before);
  });
});
for (const setting of ["foreign_key_checks", "unique_checks"]) test(`disabled ${setting} refuses before any DDL`, async () => {
  await withDatabase(async f => {
    const before = await snapshot(f.db); await f.db.query(`SET SESSION ${setting}=0`);
    try { await expect(f.apply()).rejects.toMatchObject({ code: "ER_INVALID_JSON_TEXT_IN_PARAM" }); expect(await snapshot(f.db)).toEqual(before); }
    finally { await f.db.query(`SET SESSION ${setting}=1`); }
  });
});

test("storage seam: independent claims have one winner; stale revision/fence/expired lease writes fail after reconnect and replacement", async () => {
  await withDatabase(async f => {
    await f.apply(); await insert(f.db, receipt({ updatedAt: at(500) }));
    const a = await f.connect(), b = await f.connect(); const tokenA = randomUUID(), tokenB = randomUUID();
    const result = await Promise.all([claim(a, tokenA, 1, 1), claim(b, tokenB, 1, 1)]);
    expect(result.sort()).toEqual([0, 1]);
    const leased = await readReceipt(f.db); expect(leased.revision).toBe(2); expect(leased.fence).toBe(2);
    const oldToken = leased.lease?.token; if (!oldToken) throw new Error("Missing winning lease");
    a.destroy(); const reconnect = await f.connect();
    expect(await readReceipt(reconnect)).toEqual(leased);
    expect(await claim(reconnect, randomUUID(), 2, 2, 30_599)).toBe(0); // One ms before expiry.
    expect(await claim(b, tokenB, 2, 2, 30_600)).toBe(1);
    for (const [revision, fence, token, offset] of [[2, 2, oldToken, 30_601], [3, 2, oldToken, 30_601], [2, 3, tokenB, 30_601], [3, 3, tokenB, 60_600]] as const) {
      const [stale] = await reconnect.execute<ResultSetHeader>(`UPDATE ${table} SET revision=revision+1,updatedAt=? WHERE requestId=1 AND revision=? AND fence=? AND leaseToken=? AND leaseExpiresAt>?`, [sqlTime(at(offset)), revision, fence, token, sqlTime(at(offset))]);
      expect(stale.affectedRows).toBe(0);
    }
    // Expiry cancellation replaces the fence, keeps uncertainty, and purges ciphertext atomically.
    const sending = receipt({ recipient: encrypted(), deletion: deletion("ddddddd"), notice: { ...receipt().notice, state: "sending", attempts: 1, provider: "resend", attemptedAt: at(300) }, lease: { token: tokenB, claimedAt: at(600), expiresAt: at(30_600) }, revision: 3, fence: 3 });
    await update(f.db, storageRow(sending));
    await reconnect.beginTransaction();
    await reconnect.query("SELECT id FROM privacyRequests WHERE id=1 FOR UPDATE");
    await reconnect.query(`UPDATE ${table} SET revision=revision+1,fence=fence+1,noticeState='uncertain',leaseToken=NULL,leaseClaimedAt=NULL,leaseExpiresAt=NULL,recipientState='purged',recipientAlgorithm=NULL,recipientKeyId=NULL,recipientIv=NULL,recipientTag=NULL,recipientCiphertext=NULL,recipientPurgedAt='${sqlTime(at(86_400_100))}',updatedAt='${sqlTime(at(86_400_100))}' WHERE requestId=1 AND revision=3 AND fence=3`);
    await reconnect.commit();
    const [late] = await b.execute<ResultSetHeader>(`UPDATE ${table} SET revision=revision+1,noticeState='sent',noticeAcceptedAt=?,noticeEvidenceDigest=? WHERE requestId=1 AND revision=3 AND fence=3 AND leaseToken=?`, [sqlTime(at(86_400_100)), "a".repeat(64), tokenB]);
    expect(late.affectedRows).toBe(0);
    const durable = await readReceipt(reconnect); expect(durable).toMatchObject({ revision: 4, fence: 4, lease: null, recipient: { state: "purged" }, notice: { state: "uncertain", attempts: 1 }, completedAt: null });
    const before = await snapshot(reconnect);
    await reconnect.beginTransaction(); await update(reconnect, { revision: 5 }); await reconnect.rollback();
    expect(await snapshot(reconnect)).toEqual(before);
    expect(erasureRecoveryReceiptSchema.safeParse(durable).success).toBe(true);
  });
});
