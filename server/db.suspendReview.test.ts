import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { canonicalPeople, users, verifiedLoginAliases, webPushDeliveries, webPushEvents, webPushRecipients, webPushSubscriptions } from "../drizzle/schema";
import { setUserSuspended } from "./db";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const dialect = new MySqlDialect();
const now = new Date("2026-09-22T00:00:00.000Z");

type User = typeof users.$inferSelect;
type Person = typeof canonicalPeople.$inferSelect;
type Alias = typeof verifiedLoginAliases.$inferSelect;

let userRows: User[];
let personRows: Person[];
let aliasRows: Alias[];
let pushRecipientRows: Array<Record<string, unknown>>;
let pushSubscriptionRows: Array<Record<string, unknown>>;
let pushDeliveryRows: Array<Record<string, unknown>>;
let pushEventRows: Array<Record<string, unknown>>;

function tableRows(table: unknown): Array<Record<string, unknown>> {
  if (table === users) return userRows as Array<Record<string, unknown>>;
  if (table === canonicalPeople) return personRows as Array<Record<string, unknown>>;
  if (table === verifiedLoginAliases) return aliasRows as Array<Record<string, unknown>>;
  if (table === webPushRecipients) return pushRecipientRows;
  if (table === webPushSubscriptions) return pushSubscriptionRows;
  if (table === webPushDeliveries) return pushDeliveryRows;
  if (table === webPushEvents) return pushEventRows;
  throw new Error("Unexpected table");
}

// Matches drizzle `col = ?` and `col IN (?, …)` conditions against a row.
function matches(condition: SQL, row: Record<string, unknown>): boolean {
  const query = dialect.sqlToQuery(condition);
  const equals = [...query.sql.matchAll(/`[^`]+`\.`([^`]+)` = \?/g)].map(m => m[1]);
  const inMatch = query.sql.match(/`[^`]+`\.`([^`]+)` in \((?:\?,? ?)+\)/i);
  let paramIndex = 0;
  for (const column of equals) {
    if (row[column] !== query.params[paramIndex]) return false;
    paramIndex += 1;
  }
  if (inMatch) {
    const remaining = query.params.slice(paramIndex) as unknown[];
    if (!remaining.includes(row[inMatch[1]])) return false;
  }
  return true;
}

function fixtureDatabase() {
  const fixture = {
    select: (projection?: Record<string, unknown>) => ({ from: (table: unknown) => ({ where: (condition: SQL) => {
      const run = (limit: number) => {
        const selected = tableRows(table).filter(row => matches(condition, row)).slice(0, limit);
        if (projection) return selected.map(row => Object.fromEntries(Object.entries(projection).map(([key, column]) => [key, row[(column as { name: string }).name]])));
        return structuredClone(selected);
      };
      // Supports `.limit(n).for("update")` and `.limit(n)` chains for the push gate.
      const query = {
        for: async () => run(Number.MAX_SAFE_INTEGER),
        limit: (limit: number) => ({
          for: async () => run(limit),
          then: (resolve: (value: unknown) => unknown) => Promise.resolve(run(limit)).then(resolve),
        }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(run(Number.MAX_SAFE_INTEGER)).then(resolve),
      };
      return query;
    } }) }),
    update: (table: unknown) => ({ set: (patch: Record<string, unknown>) => ({ where: async (condition: SQL) => {
      const selected = tableRows(table).filter(row => matches(condition, row));
      selected.forEach(row => Object.assign(row, structuredClone(patch)));
      return [{ affectedRows: selected.length }];
    } }) }),
    insert: (table: unknown) => ({ values: (value: Record<string, unknown>) => {
      const write = async () => {
        const rows = tableRows(table);
        const duplicate = table === webPushRecipients && rows.some(row => row.canonicalPersonId === value.canonicalPersonId);
        if (!duplicate) rows.push(structuredClone(value));
        return [{ insertId: 1, affectedRows: duplicate ? 0 : 1 }];
      };
      return { onDuplicateKeyUpdate: write, then: (resolve: (value: unknown) => unknown) => write().then(resolve) };
    } }),
  };
  return { ...fixture, transaction: async <T>(work: (tx: typeof fixture) => Promise<T>) => work(fixture) };
}

const baseUser: User = { id: 7, openId: "workemail_frozen@company.com", canonicalPersonId: 1, name: "Frozen", email: "frozen@company.com", loginMethod: "otp_work_email", role: "user", suspended: true, sessionsValidAfter: new Date("2026-09-01T00:00:00.000Z"), createdAt: now, updatedAt: now, lastSignedIn: now };
const basePerson: Person = { id: 1, normalizedVerifiedEmail: "frozen@company.com", suspended: true, sessionsValidAfter: new Date("2026-09-01T00:00:00.000Z"), reviewReason: "ambiguous_historic_verified_email", createdAt: now, updatedAt: now };

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  userRows = [structuredClone(baseUser)];
  personRows = [structuredClone(basePerson)];
  aliasRows = [{ id: 1, provider: "work_email_otp", subject: "frozen@company.com", openId: baseUser.openId, canonicalPersonId: 1, canonicalUserId: 7, normalizedVerifiedEmail: "frozen@company.com", verifiedAt: now }];
  pushRecipientRows = [];
  pushSubscriptionRows = [];
  pushDeliveryRows = [];
  pushEventRows = [];
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(fixtureDatabase());
});
afterEach(() => vi.unstubAllEnvs());

describe("setUserSuspended identity-review clearing", () => {
  it("clears the freeze reason when an admin unsuspends, so sign-in works again", async () => {
    await expect(setUserSuspended(7, false)).resolves.toEqual({ userId: 7, suspended: false });
    expect(personRows[0]).toMatchObject({ suspended: false, reviewReason: null });
    expect(userRows[0]).toMatchObject({ suspended: false });
  });

  it("never clears the freeze reason when suspending", async () => {
    userRows[0].suspended = false;
    personRows[0].suspended = false;
    await expect(setUserSuspended(7, true)).resolves.toEqual({ userId: 7, suspended: true });
    expect(personRows[0]).toMatchObject({ suspended: true, reviewReason: "ambiguous_historic_verified_email" });
  });

  it("unsuspends standalone rows without a canonical person", async () => {
    userRows[0].canonicalPersonId = null;
    await expect(setUserSuspended(7, false)).resolves.toEqual({ userId: 7, suspended: false });
    expect(userRows[0]).toMatchObject({ suspended: false });
    expect(personRows[0]).toMatchObject({ suspended: true, reviewReason: "ambiguous_historic_verified_email" });
  });
});

// D-400 (owner, Nov 25 2026): "no one can takeover the access away from founder anytime". The founder's account, any
// account row of the founder's canonical person, or a person holding the founder's verified alias is never suspended.
describe("setUserSuspended founder protection (D-400)", () => {
  const founder = () => ({ ...structuredClone(baseUser), id: 1, openId: "workos_founder", email: "ayodhya@skipwait.me", loginMethod: "workos", role: "admin" as const, suspended: false, canonicalPersonId: 5 });
  beforeEach(() => {
    userRows = [founder(), { ...founder(), id: 2, openId: "google_founder", email: "founder.personal@example.com", loginMethod: "google" }];
    personRows = [{ ...structuredClone(basePerson), id: 5, normalizedVerifiedEmail: "ayodhya@skipwait.me", suspended: false, reviewReason: null }];
    aliasRows = [];
  });
  it("refuses to suspend the founder and changes nothing", async () => {
    await expect(setUserSuspended(1, true)).rejects.toMatchObject({ name: "FounderProtectedError" });
    expect(userRows[0].suspended).toBe(false);
    expect(personRows[0].suspended).toBe(false);
  });
  it("refuses to suspend another login of the founder's canonical person", async () => {
    await expect(setUserSuspended(2, true)).rejects.toMatchObject({ name: "FounderProtectedError" });
    expect(userRows.every(row => row.suspended === false)).toBe(true);
  });
  it("refuses a person that holds the founder's verified alias", async () => {
    userRows = [{ ...founder(), id: 3, email: "someone@example.com", canonicalPersonId: 6 }];
    personRows = [{ ...structuredClone(basePerson), id: 6, normalizedVerifiedEmail: "someone@example.com", suspended: false, reviewReason: null }];
    aliasRows = [{ id: 9, provider: "workos", subject: "user_founder", openId: "workos_founder", canonicalPersonId: 6, canonicalUserId: 3, normalizedVerifiedEmail: "ayodhya@skipwait.me", verifiedAt: now }];
    await expect(setUserSuspended(3, true)).rejects.toMatchObject({ name: "FounderProtectedError" });
  });
  it("still allows lifting a suspension on the founder", async () => {
    userRows[0].suspended = true; personRows[0].suspended = true;
    await expect(setUserSuspended(1, false)).resolves.toEqual({ userId: 1, suspended: false });
  });
});
