import type { Connection, RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { CHECK_CASES, ENUM_GUARDS, runCheckCases } from "./push-migration.cases";
import {
  AT, PARENTS, TABLES, checkViolated, createParent, delivery, event, hex64, insert, isolatedDatabase, migration,
  recipient, refused, seedOneOfEach, snapshot, subscription, uuid, type PushTable, type Row,
} from "./push-migration.fixture";
import { assertMetadata } from "./push-migration.metadata";

// PUSH-migration (D-427/D-435, D-475): 0143 proven on real MySQL 8 against the
// locked §4.4 blueprint. Apply twice, replay over stored rows, refuse every
// incompatible target before the first CREATE, and let each constraint bite.
interface CountRow extends RowDataPacket { n: number }

async function storedCount(db: Connection, table: string) {
  const [rows] = await db.query<CountRow[]>(`SELECT COUNT(*) AS n FROM \`${table}\``);
  return Number(rows[0]?.n);
}

test("discovery finds exactly one nonempty browser push migration, numbered 0143", () => {
  expect(migration().trim()).not.toBe("");
});

test("creates exactly the four locked tables on a fresh schema, touches no parent, and replays unchanged", async () => {
  const sql = migration();
  await isolatedDatabase(async db => {
    const parents = await snapshot(db);
    await db.query(sql);
    await assertMetadata(db);
    const before = await snapshot(db);
    for (const table of TABLES) expect(before.tables[table]?.rows, table).toEqual([]);
    for (const parent of PARENTS) expect(before.tables[parent], parent).toEqual(parents.tables[parent]);
    await db.query(sql);
    expect(await snapshot(db)).toEqual(before);
  });
});

test("replays over stored rows without changing a byte, across time zone, client charset and backslash mode", async () => {
  const sql = migration();
  await isolatedDatabase(async db => {
    await db.query(sql);
    await seedOneOfEach(db);
    const before = await snapshot(db);
    for (const setting of ["SET SESSION time_zone='+05:30'", "SET NAMES latin1", "SET SESSION sql_mode='NO_BACKSLASH_ESCAPES,STRICT_ALL_TABLES'", "SET SESSION sql_mode=''"]) {
      await db.query(setting);
      await db.query(sql);
      expect(await snapshot(db), setting).toEqual(before);
    }
  });
});

test("a first install under a latin1 client in NO_BACKSLASH_ESCAPES mode stores the same definitions", async () => {
  await isolatedDatabase(async db => {
    await db.query("SET SESSION sql_mode='NO_BACKSLASH_ESCAPES,STRICT_ALL_TABLES'");
    await db.query(migration());
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES'");
    await assertMetadata(db);
    await db.query(migration());
  }, { charset: "LATIN1_SWEDISH_CI" });
});

test("resumes an interrupted install: keeps exact tables and their rows, creates only the missing ones", async () => {
  const sql = migration();
  await isolatedDatabase(async db => {
    await db.query(sql);
    await insert(db, "webPushRecipients", recipient());
    await insert(db, "webPushSubscriptions", subscription(1));
    await db.query("DROP TABLE webPushDeliveries; DROP TABLE webPushEvents");
    const kept = await snapshot(db);
    await db.query(sql);
    await assertMetadata(db);
    const after = await snapshot(db);
    for (const table of ["webPushRecipients", "webPushSubscriptions", ...PARENTS]) expect(after.tables[table], table).toEqual(kept.tables[table]);
    expect(after.tables.webPushEvents?.rows).toEqual([]);
  });
});

test("refuses a partial table left by another writer and creates nothing, twice", async () => {
  await isolatedDatabase(async db => {
    await db.query("CREATE TABLE webPushEvents (id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    const before = await snapshot(db);
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(db.query(migration())).rejects.toMatchObject(refused);
      expect(await snapshot(db)).toEqual(before);
    }
  });
});

const PARENT_DRIFTS: ReadonlyArray<readonly [string, (db: Connection) => Promise<void>]> = [
  ["a missing notifications table", db => db.query("DROP TABLE notifications").then(() => undefined)],
  ["a BIGINT users id", async db => { await db.query("DROP TABLE users"); await createParent(db, "users", "BIGINT NOT NULL AUTO_INCREMENT"); }],
  ["an unsigned companies id", async db => { await db.query("DROP TABLE companies"); await createParent(db, "companies", "INT UNSIGNED NOT NULL AUTO_INCREMENT"); }],
  ["a composite canonicalPeople key", async db => { await db.query("DROP TABLE canonicalPeople"); await createParent(db, "canonicalPeople", "INT NOT NULL", "PRIMARY KEY (id, preserved)"); }],
  ["a MyISAM referralRequests table", db => db.query("ALTER TABLE referralRequests ENGINE=MyISAM").then(() => undefined)],
];

for (const [drift, apply] of PARENT_DRIFTS) {
  test(`refuses ${drift} before creating any push table`, async () => {
    await isolatedDatabase(async db => {
      await apply(db);
      const before = await snapshot(db);
      await expect(db.query(migration())).rejects.toMatchObject(refused);
      expect(await snapshot(db)).toEqual(before);
    });
  });
}

const DRIFTS: ReadonlyArray<readonly [string, string]> = [
  ["an extra column", "ALTER TABLE webPushSubscriptions ADD COLUMN note VARCHAR(10) NULL"],
  ["a nullable timestamp", "ALTER TABLE webPushRecipients MODIFY updatedAt DATETIME(3) NULL"],
  ["a missing supplemental ENUM guard", "ALTER TABLE webPushEvents DROP CHECK web_push_events_enum_ck"],
  ["a changed check", "ALTER TABLE webPushRecipients DROP CHECK web_push_recipients_generation_ck, ADD CONSTRAINT web_push_recipients_generation_ck CHECK (generation BETWEEN 0 AND 9007199254740991)"],
  ["a check stored with another literal charset", "ALTER TABLE webPushSubscriptions DROP CHECK web_push_subscriptions_enum_ck, ADD CONSTRAINT web_push_subscriptions_enum_ck CHECK (state IN (_utf8mb4'active',_utf8mb4'revoked'))"],
  ["an unenforced check", "ALTER TABLE webPushDeliveries ALTER CHECK web_push_deliveries_enum_ck NOT ENFORCED"],
  ["a widened delivery state", "ALTER TABLE webPushDeliveries MODIFY state ENUM('pending','leased','submitting','accepted','unknown','rejected','suppressed','expired','sent') CHARACTER SET ascii COLLATE ascii_bin NOT NULL"],
  ["a different endpoint digest collation", "ALTER TABLE webPushSubscriptions MODIFY endpointDigest CHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL"],
  ["a different quiet-hours default", "ALTER TABLE webPushSubscriptions ALTER quietStartMinute SET DEFAULT 0"],
  ["a different table collation", "ALTER TABLE webPushEvents DEFAULT COLLATE utf8mb4_0900_ai_ci"],
  ["a restricting event foreign key", "ALTER TABLE webPushDeliveries DROP FOREIGN KEY web_push_deliveries_event_fk; ALTER TABLE webPushDeliveries ADD CONSTRAINT web_push_deliveries_event_fk FOREIGN KEY (eventId) REFERENCES webPushEvents (id) ON DELETE RESTRICT ON UPDATE RESTRICT"],
  ["a cascading user update rule", "ALTER TABLE webPushSubscriptions DROP FOREIGN KEY web_push_subscriptions_user_fk; ALTER TABLE webPushSubscriptions ADD CONSTRAINT web_push_subscriptions_user_fk FOREIGN KEY (recipientUserId) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE"],
  ["a non-unique endpoint digest", "ALTER TABLE webPushSubscriptions DROP INDEX web_push_subscriptions_endpoint_digest_unique, ADD KEY web_push_subscriptions_endpoint_digest_unique (endpointDigest)"],
  ["an extra index", "ALTER TABLE webPushEvents ADD KEY web_push_events_kind_idx (kind)"],
  ["a reordered index", "ALTER TABLE webPushDeliveries DROP INDEX web_push_deliveries_claim_idx, ADD KEY web_push_deliveries_claim_idx (nextAttemptAt, state, id)"],
  ["an invisible index", "ALTER TABLE webPushEvents ALTER INDEX web_push_events_state_created_idx INVISIBLE"],
  ["a trigger", "CREATE TRIGGER web_push_extra_tr BEFORE INSERT ON webPushRecipients FOR EACH ROW SET NEW.generation = NEW.generation"],
];

for (const [drift, statement] of DRIFTS) {
  test(`refuses an existing table with ${drift} and leaves everything unchanged`, async () => {
    const sql = migration();
    await isolatedDatabase(async db => {
      await db.query(sql);
      await seedOneOfEach(db);
      await db.query(statement);
      const before = await snapshot(db);
      await expect(db.query(sql)).rejects.toMatchObject(refused);
      expect(await snapshot(db)).toEqual(before);
    });
  });
}

test("refuses to run with foreign key or unique checks switched off and creates nothing", async () => {
  for (const setting of ["foreign_key_checks", "unique_checks"]) {
    await isolatedDatabase(async db => {
      const before = await snapshot(db);
      await db.query(`SET SESSION ${setting}=0`);
      await expect(db.query(migration()), setting).rejects.toMatchObject(refused);
      expect(await snapshot(db)).toEqual(before);
    });
  }
});

test("every CHECK refuses its invalid rows and stores the valid edge rows", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    for (const parent of PARENTS) await db.query(`INSERT INTO \`${parent}\` (id, preserved) VALUES (-1, 70)`);
    await insert(db, "webPushSubscriptions", subscription(1));
    await insert(db, "webPushEvents", event(1, { notificationId: 2, canonicalPersonId: 2, recipientUserId: 2 }));
    for (const [table, cases] of CHECK_CASES) await runCheckCases(db, table, cases);
  });
});

test("each supplemental ENUM guard alone refuses MySQL's non-strict '' coercion, and strict mode refuses the value", async () => {
  for (const [table, guard, row, column] of ENUM_GUARDS) {
    await isolatedDatabase(async db => {
      await db.query(migration());
      await insert(db, "webPushSubscriptions", subscription(1));
      await insert(db, "webPushEvents", event(1, { notificationId: 2, canonicalPersonId: 2, recipientUserId: 2 }));
      await expect(insert(db, table, row), `${column} strict`).rejects.toMatchObject({ errno: 1265 });
      const [others] = await db.execute<RowDataPacket[]>("SELECT CONSTRAINT_NAME AS name FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND CONSTRAINT_TYPE='CHECK' AND CONSTRAINT_NAME<>?", [table, guard]);
      for (const { name } of others) await db.query(`ALTER TABLE \`${table}\` ALTER CHECK \`${name}\` NOT ENFORCED`);
      await db.query("SET SESSION sql_mode=''");
      await expect(insert(db, table, row), `${column} coerced`).rejects.toMatchObject({ ...checkViolated, message: expect.stringContaining(guard) });
      expect(await storedCount(db, table), column).toBe(table === "webPushDeliveries" ? 0 : 1);
    });
  }
});

test("only generation, quiet hours and attempt count have defaults; a NOT NULL ENUM takes its first member", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await db.execute("INSERT INTO webPushRecipients (canonicalPersonId, createdAt, updatedAt) VALUES (1, ?, ?)", [AT, AT]);
    const { generation: _g, quietStartMinute: _s, quietEndMinute: _e, ...bare } = subscription(1);
    await insert(db, "webPushSubscriptions", bare);
    await insert(db, "webPushEvents", event(1));
    const { attemptCount: _a, ...pending } = delivery(1);
    await insert(db, "webPushDeliveries", pending);
    const [defaults] = await db.query<RowDataPacket[]>("SELECT r.generation AS recipientGeneration, s.generation, s.quietStartMinute, s.quietEndMinute, d.attemptCount FROM webPushRecipients r, webPushSubscriptions s, webPushDeliveries d");
    expect(defaults).toEqual([{ recipientGeneration: 1, generation: 1, quietStartMinute: 1320, quietEndMinute: 480, attemptCount: 0 }]);
    for (const [table, row, omitted] of [["webPushEvents", event(2, { notificationId: 2 }), "createdAt"], ["webPushSubscriptions", subscription(2), "expiresAt"], ["webPushDeliveries", delivery(2, { bindingGeneration: 2 }), "nextAttemptAt"], ["webPushSubscriptions", subscription(3), "timeZone"]] as const) {
      const { [omitted]: _omitted, ...rest } = row;
      await expect(insert(db, table, rest), `${table}.${omitted}`).rejects.toMatchObject({ code: "ER_NO_DEFAULT_FOR_FIELD" });
    }
    // MySQL gives an omitted NOT NULL ENUM its first member: PUSH-backend must always bind kind and state.
    const { kind: _k, ...kindless } = event(3, { notificationId: 2, companyId: 1, employmentEpoch: 0 });
    await insert(db, "webPushEvents", kindless);
    const [kinds] = await db.query<RowDataPacket[]>("SELECT kind FROM webPushEvents WHERE id=?", [uuid(5003)]);
    expect(kinds).toEqual([{ kind: "referrer_request" }]);
  });
});

test("unique keys fence duplicate endpoints, device bindings, source events and delivery generations", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await insert(db, "webPushRecipients", recipient());
    await expect(insert(db, "webPushRecipients", recipient())).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await insert(db, "webPushSubscriptions", subscription(1));
    await expect(insert(db, "webPushSubscriptions", subscription(2, { endpointDigest: hex64(1) }))).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insert(db, "webPushSubscriptions", subscription(2, { sessionChainId: uuid(1001), installationId: uuid(2001) }))).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await insert(db, "webPushSubscriptions", subscription(2, { canonicalPersonId: 2, sessionChainId: uuid(1001), installationId: uuid(2001) }));
    await insert(db, "webPushEvents", event(1));
    await expect(insert(db, "webPushEvents", event(2))).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await insert(db, "webPushEvents", event(2, { canonicalPersonId: 2, recipientUserId: 2 }));
    await insert(db, "webPushDeliveries", delivery(1));
    await expect(insert(db, "webPushDeliveries", delivery(2))).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await insert(db, "webPushDeliveries", delivery(2, { bindingGeneration: 2 }));
    await insert(db, "webPushDeliveries", delivery(3, { subscriptionId: uuid(2) }));
    expect(await storedCount(db, "webPushDeliveries")).toBe(3);
  });
});

test("foreign keys refuse unknown parents, restrict parent deletes and updates, and cascade only an event's deliveries", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const unknown: ReadonlyArray<readonly [PushTable, Row]> = [
      ["webPushRecipients", recipient({ canonicalPersonId: 9 })],
      ["webPushSubscriptions", subscription(5, { canonicalPersonId: 9 })], ["webPushSubscriptions", subscription(5, { recipientUserId: 9 })],
      ["webPushEvents", event(5, { notificationId: 9 })], ["webPushEvents", event(5, { canonicalPersonId: 9 })], ["webPushEvents", event(5, { recipientUserId: 9 })],
      ["webPushEvents", event(5, { requestId: 9 })], ["webPushEvents", event(5, { kind: "referrer_request", companyId: 9, employmentEpoch: 1 })],
      ["webPushDeliveries", delivery(5, { eventId: uuid(5999) })], ["webPushDeliveries", delivery(5, { subscriptionId: uuid(999) })],
    ];
    for (const [table, row] of unknown) await expect(insert(db, table, row), JSON.stringify(row)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await seedOneOfEach(db);
    const parents = await snapshot(db);
    for (const parent of PARENTS) {
      await expect(db.query(`DELETE FROM \`${parent}\` WHERE id IN (1,2)`), parent).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
      await expect(db.query(`UPDATE \`${parent}\` SET id=id+10 WHERE id IN (1,2)`), parent).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    }
    await expect(db.query("DELETE FROM webPushSubscriptions WHERE id=?", [uuid(1)])).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    await expect(db.query("UPDATE webPushEvents SET id=? WHERE id=?", [uuid(5900), uuid(5001)])).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    expect(await snapshot(db)).toEqual(parents);
    await db.query("DELETE FROM webPushEvents WHERE id=?", [uuid(5001)]);
    const [left] = await db.query<RowDataPacket[]>("SELECT id, eventId FROM webPushDeliveries");
    expect(left).toEqual([{ id: uuid(9002), eventId: uuid(5002) }]);
    expect(await storedCount(db, "webPushSubscriptions")).toBe(2);
  });
});
