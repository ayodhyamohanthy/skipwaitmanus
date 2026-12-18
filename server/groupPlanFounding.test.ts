import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it } from "vitest";
import { bandedFoundingCounters, bandedFoundingMemberships } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { PLAN_FAMILY_IDS, type PlanFamilyId } from "../shared/planFamily";
import {
  releaseGroupFoundingPlaces, reserveGroupFoundingPlaces,
  type GroupFoundingSeatReservation,
} from "./bandedCheckoutStore";
import { createGroupPlanFounding, groupPlanFoundingKey, groupPlanFoundingSeats } from "./groupPlanFounding";

const NOW = new Date("2026-12-18T10:00:00.000Z");
const EXPIRES = new Date(NOW.getTime() + 6 * 60 * 60 * 1000);
const REPLAY_NOT_BEFORE = new Date(NOW.getTime() - 25 * 60 * 1000);
const ORDER = "70000000-0000-4000-8000-000000000001";
const INTENT = "gp_intent_founding";

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({
  ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])),
  ...values,
});
const counter = (site: "test" | "live", planId: PlanFamilyId, over: Row = {}): Row =>
  full(bandedFoundingCounters, { site, planId, issuedCount: 0, reservedCount: 0, updatedAt: NOW, ...over });
const membership = (over: Row = {}): Row => full(bandedFoundingMemberships, {
  site: "test", planId: "early_to_mid", userId: null, checkoutIntentId: "existing",
  subscriptionId: null, status: "reserved", expiresAt: EXPIRES, issuedSequence: null,
  issuedAt: null, releasedAt: null, createdAt: NOW, ...over,
});
function seed(options: { counters?: Row[]; memberships?: Row[] } = {}) {
  store.reset([
    [bandedFoundingCounters, options.counters ?? PLAN_FAMILY_IDS.map(planId => counter("test", planId))],
    [bandedFoundingMemberships, (options.memberships ?? []).map((row, index) => ({ ...row, id: row.id ?? index + 1 }))],
  ]);
}
const seats = [
  { recipientIndex: 0, plan: "early_to_mid" as const },
  { recipientIndex: 1, plan: "early_to_mid" as const },
  { recipientIndex: 2, plan: "mid_to_senior" as const },
];
const reserveInput = (over: Partial<Parameters<typeof reserveGroupFoundingPlaces>[1]> = {}) => ({
  site: "test" as const, now: NOW, expiresAt: EXPIRES, replayNotBefore: REPLAY_NOT_BEFORE,
  reservations: seats.map(seat => ({
    checkoutIntentId: groupPlanFoundingKey("test", ORDER, INTENT, seat.recipientIndex),
    planId: seat.plan,
  })),
  ...over,
});
const countOf = (planId: PlanFamilyId) => store.rows(bandedFoundingCounters)
  .find(row => row.planId === planId)!;

beforeEach(() => seed());

describe("group founding seats and keys", () => {
  it("derives one seat per confirmed recipient, sorted and matching the allocations", () => {
    const order = { recipients: [
      { email: "a@example.test", plan: "early_to_mid", extras: [] },
      { email: "b@example.test", plan: "mid_to_senior", extras: [] },
    ] } as const;
    expect(groupPlanFoundingSeats(order)).toEqual([
      { recipientIndex: 0, plan: "early_to_mid" },
      { recipientIndex: 1, plan: "mid_to_senior" },
    ]);
    const allocations = [
      { recipientIndex: 1, normalizedEmail: "b@example.test", plan: "mid_to_senior" },
      { recipientIndex: 0, normalizedEmail: "a@example.test", plan: "early_to_mid" },
    ] as never;
    expect(groupPlanFoundingSeats(order, allocations)).toEqual([
      { recipientIndex: 0, plan: "early_to_mid" },
      { recipientIndex: 1, plan: "mid_to_senior" },
    ]);
    expect(() => groupPlanFoundingSeats(order, [allocations[0]] as never)).toThrow();
    expect(() => groupPlanFoundingSeats(order, [{ ...allocations[0], plan: "early_to_mid" }, allocations[0]] as never)).toThrow();
  });

  it("makes a bounded deterministic per-seat key that never repeats a shared group id", () => {
    const first = groupPlanFoundingKey("test", ORDER, INTENT, 0);
    expect(first.length).toBeLessThanOrEqual(96);
    expect(first).toBe(groupPlanFoundingKey("test", ORDER, INTENT, 0));
    expect(first).not.toBe(groupPlanFoundingKey("test", ORDER, INTENT, 1));
    expect(first).not.toBe(groupPlanFoundingKey("test", ORDER, "other", 0));
    expect(first).not.toBe(groupPlanFoundingKey("live", ORDER, INTENT, 0));
  });
});

describe("atomic group founding reservation", () => {
  it("reserves every seat under the site/plan counter order without copying a subscription id", async () => {
    const result = await reserveGroupFoundingPlaces(store.db as never, reserveInput());
    expect(result).toEqual({ status: "reserved" });
    expect(countOf("early_to_mid")).toMatchObject({ issuedCount: 0, reservedCount: 2 });
    expect(countOf("mid_to_senior")).toMatchObject({ issuedCount: 0, reservedCount: 1 });
    expect(countOf("senior_to_executive")).toMatchObject({ issuedCount: 0, reservedCount: 0 });
    const rows = store.rows(bandedFoundingMemberships);
    expect(rows).toHaveLength(3);
    expect(rows.map(row => [row.planId, row.status, row.userId, row.subscriptionId])).toEqual([
      ["early_to_mid", "reserved", null, null],
      ["early_to_mid", "reserved", null, null],
      ["mid_to_senior", "reserved", null, null],
    ]);
    expect(new Set(rows.map(row => row.checkoutIntentId)).size).toBe(3);
    expect(rows.every(row => row.expiresAt instanceof Date && row.expiresAt.getTime() === EXPIRES.getTime())).toBe(true);
    expect(rows.every(row => row.createdAt instanceof Date && row.createdAt.getTime() === NOW.getTime())).toBe(true);
  });

  it("does not copy one shared group subscription id into the consumer membership unique index", async () => {
    await reserveGroupFoundingPlaces(store.db as never, reserveInput());
    const rows = store.rows(bandedFoundingMemberships);
    expect(rows).toHaveLength(3);
    expect(rows.every(row => row.subscriptionId === null && row.userId === null)).toBe(true);
    expect(new Set(rows.map(row => row.checkoutIntentId)).size).toBe(3);
    // The consumer unique index holds one row per (site, subscriptionId), so a
    // shared group subscription id cannot be copied onto every seat row.
    const consumer = (checkoutIntentId: string) => full(bandedFoundingMemberships, {
      site: "test", planId: "early_to_mid", userId: 7, checkoutIntentId,
      subscriptionId: "shared_group_sub", status: "reserved", expiresAt: EXPIRES, createdAt: NOW,
    });
    await store.db.insert(bandedFoundingMemberships).values(consumer("consumer-1") as never);
    await expect(store.db.insert(bandedFoundingMemberships).values(consumer("consumer-2") as never)).rejects.toThrow();
  });

  it("returns existing for the same live key and key_used after its reservation expired", async () => {
    await reserveGroupFoundingPlaces(store.db as never, reserveInput());
    const again = await reserveGroupFoundingPlaces(store.db as never, reserveInput());
    expect(again).toEqual({ status: "existing" });
    expect(store.rows(bandedFoundingMemberships)).toHaveLength(3);
    expect(countOf("early_to_mid").reservedCount).toBe(2);
    const later = new Date(EXPIRES.getTime() + 1);
    const used = await reserveGroupFoundingPlaces(store.db as never, reserveInput({
      now: later, replayNotBefore: new Date(later.getTime() - 25 * 60 * 1000),
      expiresAt: new Date(later.getTime() + 6 * 60 * 60 * 1000),
    }));
    expect(used).toEqual({ status: "key_used" });
    expect(store.rows(bandedFoundingMemberships)).toHaveLength(3);
  });

  it("refuses all seats atomically when any plan is full, leaving other counters untouched", async () => {
    seed({
      counters: [
        counter("test", "early_to_mid", { issuedCount: 0, reservedCount: 0 }),
        counter("test", "mid_to_senior", { issuedCount: 250, reservedCount: 0 }),
        counter("test", "senior_to_executive", { issuedCount: 0, reservedCount: 0 }),
      ],
    });
    const result = await reserveGroupFoundingPlaces(store.db as never, reserveInput());
    expect(result).toEqual({ status: "full", planId: "mid_to_senior" });
    expect(store.rows(bandedFoundingMemberships)).toHaveLength(0);
    expect(countOf("early_to_mid")).toMatchObject({ issuedCount: 0, reservedCount: 0 });
    expect(countOf("mid_to_senior")).toMatchObject({ issuedCount: 250, reservedCount: 0 });
  });

  it("releases only expired reservations before counting and leaves issued places permanent", async () => {
    seed({
      counters: [counter("test", "early_to_mid", { issuedCount: 1, reservedCount: 1 })],
      memberships: [
        membership({ checkoutIntentId: "expired", status: "reserved", expiresAt: new Date(NOW.getTime() - 1) }),
        membership({ checkoutIntentId: "issued", status: "issued", issuedSequence: 1, issuedAt: NOW, expiresAt: new Date(NOW.getTime() - 1) }),
      ],
    });
    const oneSeat = [{ checkoutIntentId: groupPlanFoundingKey("test", ORDER, INTENT, 0), planId: "early_to_mid" as const }];
    const result = await reserveGroupFoundingPlaces(store.db as never, reserveInput({ reservations: oneSeat }));
    expect(result).toEqual({ status: "reserved" });
    const rows = store.rows(bandedFoundingMemberships);
    expect(rows.find(row => row.checkoutIntentId === "expired")).toMatchObject({ status: "released", releasedAt: NOW });
    expect(rows.find(row => row.checkoutIntentId === "issued")).toMatchObject({ status: "issued", issuedSequence: 1 });
    expect(countOf("early_to_mid")).toMatchObject({ issuedCount: 1, reservedCount: 1 });
  });
});

describe("group founding release and real Drizzle adapter", () => {
  it("releases only this intent's reserved rows and never an issued place", async () => {
    const reserved: GroupFoundingSeatReservation[] = [
      { checkoutIntentId: groupPlanFoundingKey("test", ORDER, INTENT, 0), planId: "early_to_mid" },
      { checkoutIntentId: "issued-key", planId: "early_to_mid" },
    ];
    seed({
      counters: [counter("test", "early_to_mid", { issuedCount: 1, reservedCount: 1 })],
      memberships: [
        membership({ checkoutIntentId: reserved[0]!.checkoutIntentId, status: "reserved" }),
        membership({ checkoutIntentId: "issued-key", status: "issued", issuedSequence: 1, issuedAt: NOW }),
      ],
    });
    const outcome = await releaseGroupFoundingPlaces(store.db as never, { site: "test", reservations: reserved, now: NOW });
    expect(outcome).toEqual({ released: 1 });
    expect(countOf("early_to_mid")).toMatchObject({ issuedCount: 1, reservedCount: 0 });
    const rows = store.rows(bandedFoundingMemberships);
    expect(rows.find(row => row.checkoutIntentId === reserved[0]!.checkoutIntentId)).toMatchObject({ status: "released", releasedAt: NOW });
    expect(rows.find(row => row.checkoutIntentId === "issued-key")).toMatchObject({ status: "issued", issuedSequence: 1 });
  });

  it("runs the adapter through the real Drizzle store and maps outcomes and releases", async () => {
    const founding = createGroupPlanFounding(store.db as never);
    const seats = groupPlanFoundingSeats({ recipients: [
      { email: "a@example.test", plan: "early_to_mid", extras: [] },
      { email: "b@example.test", plan: "mid_to_senior", extras: [] },
    ] } as never);
    const input = {
      environment: "test" as const, orderId: ORDER, checkoutIntentId: INTENT, buyerCanonicalPersonId: 17,
      seats, now: NOW, expiresAt: EXPIRES, replayNotBefore: REPLAY_NOT_BEFORE,
    };
    expect(await founding.reserve(input)).toEqual({ status: "reserved" });
    expect(await founding.reserve(input)).toEqual({ status: "existing" });
    expect(await founding.release({ environment: "test", orderId: ORDER, checkoutIntentId: INTENT, seats, now: NOW }))
      .toEqual({ released: 2 });
    expect(countOf("early_to_mid").reservedCount).toBe(0);
    expect(countOf("mid_to_senior").reservedCount).toBe(0);
    expect(await founding.reserve(input)).toEqual({ status: "key_used" });
  });
});
