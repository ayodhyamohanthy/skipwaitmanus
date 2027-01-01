// GROUP-qa gap 3: the admin institution-approval store behind the production quote witness.
import type { SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { describe, expect, it } from "vitest";
import { createGroupInstitutionApprovalStore, groupInstitutionApprovalInputSchema } from "./groupPlanInstitutionApprovals";
import type { GroupPlanDb } from "./groupPlanStore";

const dialect = new MySqlDialect();

function fakeDb(rows: Array<{ status?: string }>) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    execute: async (query: SQL) => {
      const { sql, params } = dialect.sqlToQuery(query);
      calls.push({ sql, params });
      return [rows, []];
    },
  };
  return { db: db as unknown as GroupPlanDb, calls };
}

describe("Group institution approval store", () => {
  it("reads approved only for the exact site, environment and buyer", async () => {
    const approved = fakeDb([{ status: "approved" }]);
    expect(await createGroupInstitutionApprovalStore(approved.db).isApproved({ site: "group-proof", environment: "test", buyerCanonicalPersonId: 17 })).toBe(true);
    expect(approved.calls[0]!.sql).toContain("groupInstitutionApprovals");
    expect(approved.calls[0]!.params).toEqual(["group-proof", "test", 17]);
    expect(await createGroupInstitutionApprovalStore(fakeDb([{ status: "revoked" }]).db).isApproved({ site: "group-proof", environment: "test", buyerCanonicalPersonId: 17 })).toBe(false);
    expect(await createGroupInstitutionApprovalStore(fakeDb([]).db).isApproved({ site: "group-proof", environment: "test", buyerCanonicalPersonId: 17 })).toBe(false);
  });

  it("upserts an admin approve or revoke decision with the actor and time", async () => {
    const { db, calls } = fakeDb([]);
    const store = createGroupInstitutionApprovalStore(db);
    const now = new Date("2026-12-21T10:00:00.000Z");
    expect(await store.decide({ site: "group-proof", environment: "test", buyerCanonicalPersonId: 17, action: "approve", note: "Placement office", actorUserId: 1, now })).toEqual({ status: "approved" });
    expect(calls[0]!.sql).toContain("INSERT INTO groupInstitutionApprovals");
    expect(calls[0]!.sql).toContain("ON DUPLICATE KEY UPDATE");
    expect(calls[0]!.params).toEqual(["group-proof", "test", 17, "approved", 1, "Placement office", now, now]);
    expect(await store.decide({ site: "group-proof", environment: "test", buyerCanonicalPersonId: 17, action: "revoke", actorUserId: 1, now })).toEqual({ status: "revoked" });
    expect(calls[1]!.params[3]).toBe("revoked");
  });

  it("rejects malformed approval input", () => {
    expect(groupInstitutionApprovalInputSchema.safeParse({ site: "group-proof", environment: "test", buyerCanonicalPersonId: 17, action: "approve" }).success).toBe(true);
    for (const patch of [{ action: "grant" }, { buyerCanonicalPersonId: 0 }, { site: "Bad Site" }, { extra: true }]) {
      expect(groupInstitutionApprovalInputSchema.safeParse({ site: "group-proof", environment: "test", buyerCanonicalPersonId: 17, action: "approve", ...patch }).success).toBe(false);
    }
  });
});
