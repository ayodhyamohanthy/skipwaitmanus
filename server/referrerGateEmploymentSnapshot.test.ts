// BUG-7847 regression: the referrer session gate's employment check is read-only, so it runs as a consistent
// snapshot without FOR UPDATE row locks. A page load fires several gated requests at once; the exclusive locks
// serialised them and could deadlock with a concurrent writer, the single retry ran out, and the gate turned a
// readable employment guard into "unreadable" (503). Write paths keep the locks.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, users } from "../drizzle/schema";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";

const mocked = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", async importOriginal => {
  const actual = await importOriginal<typeof import("./db")>();
  return { ...actual, getDb: mocked.getDb };
});
import * as db from "./db";
import { defaultReferrerSessionGateDeps } from "./referrerSessionGate";

const NOW = new Date("2027-01-01T00:00:00.000Z");
const EPOCH = new Date("2000-01-01T00:00:00.000Z");

/** Wraps the in-memory drizzle client so every `.for("update")` lock is recorded. */
function trackingLocks() {
  const store = createInMemoryDrizzle();
  store.reset([
    [users, [{ id: 21, canonicalPersonId: 11, suspended: false, sessionsValidAfter: EPOCH }]],
    [canonicalPeople, [{ id: 11, suspended: false, reviewReason: null, sessionsValidAfter: EPOCH }]],
  ]);
  const locks: string[] = [];
  const wrapQuery = (target: any): any => {
    const proxy: any = new Proxy(target, {
      get(t, prop) {
        if (prop === "for") {
          return (...args: unknown[]) => { locks.push(String(args[0])); return Reflect.apply(t.for, t, args); };
        }
        const value = Reflect.get(t, prop, t);
        if (typeof value !== "function") return value;
        if (prop === "then" || prop === "catch") return value.bind(t);
        return (...args: unknown[]) => {
          const result = value.apply(t, args);
          return result === t ? proxy : result && typeof result === "object" ? wrapQuery(result) : result;
        };
      },
    });
    return proxy;
  };
  const wrapDb = (target: any): any => new Proxy(target, {
    get(t, prop) {
      if (prop === "select") return (...args: unknown[]) => wrapQuery(t.select(...args));
      if (prop === "transaction") return (fn: (tx: unknown) => Promise<unknown>) => t.transaction((tx: unknown) => fn(wrapDb(tx)));
      const value = Reflect.get(t, prop, t);
      return typeof value === "function" ? value.bind(t) : value;
    },
  });
  return { store, locks, db: wrapDb(store.db) };
}

describe("BUG-7847: the gate's employment check reads without FOR UPDATE locks", () => {
  let tracked: ReturnType<typeof trackingLocks>;
  beforeEach(() => {
    tracked = trackingLocks();
    mocked.getDb.mockResolvedValue(tracked.db);
  });

  it("defaultReferrerSessionGateDeps().readEmployment reads a consistent snapshot and takes no row lock", async () => {
    const deps = await defaultReferrerSessionGateDeps();
    const result = await deps.readEmployment!(21, NOW.getTime());
    expect(result).toEqual({ managed: false });
    expect(tracked.locks).toEqual([]);
  });

  it("the locked write-path reader still takes the canonical person and user locks", async () => {
    const result = await db.readReferrerCallerEmploymentTx(tracked.db as never, { userId: 21, now: NOW });
    expect(result).toEqual({ managed: false });
    expect(tracked.locks).toEqual(["update", "update"]);
  });

  it("lock:false takes no lock and answers the same", async () => {
    const result = await db.readReferrerCallerEmploymentTx(tracked.db as never, { userId: 21, now: NOW }, { lock: false });
    expect(result).toEqual({ managed: false });
    expect(tracked.locks).toEqual([]);
  });
});
