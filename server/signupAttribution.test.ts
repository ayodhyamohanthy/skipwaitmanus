import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { NO_LABEL } from "../shared/journeyDimensions";
import {
  aggregateMarketSignups,
  getSignupAttributionSplit,
  isMarketSignupAccount,
  recordSignupAttribution,
  type SignupAttributionGateway,
  type SignupAttributionMarketRow,
} from "./signupAttribution";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function fakeGateway(overrides: Partial<SignupAttributionGateway> = {}) {
  const state: { signupExperiment: string | null; signupChannel: string | null; createdAt: Date } = { signupExperiment: null, signupChannel: null, createdAt: new Date(0) };
  const writeSignupAttribution = vi.fn(async (_userId: number, _value: { experiment: string; channel: string }) => {});
  const aggregate = vi.fn(async () => [] as Array<{ experiment: string | null; channel: string | null; signups: number }>);
  const gateway: SignupAttributionGateway = {
    accountState: vi.fn(async () => ({ ...state })),
    writeSignupAttribution,
    aggregate,
    ...overrides,
  };
  return { gateway, state, writeSignupAttribution, aggregate };
}

describe("recordSignupAttribution", () => {
  it("writes the normalised labels once for a 23-hour-old account with no value", async () => {
    const { gateway, writeSignupAttribution } = fakeGateway();
    expect(await recordSignupAttribution(1, { experiment: "  Referral Guide!! ", channel: "LinkedIn" }, new Date(23 * HOUR), gateway)).toBe(true);
    expect(writeSignupAttribution).toHaveBeenCalledTimes(1);
    expect(writeSignupAttribution).toHaveBeenCalledWith(1, { experiment: "referral-guide", channel: "linkedin" });
  });

  it("records the none bucket when the body carries no labels", async () => {
    const { gateway, writeSignupAttribution } = fakeGateway();
    expect(await recordSignupAttribution(1, {}, new Date(HOUR), gateway)).toBe(true);
    expect(writeSignupAttribution).toHaveBeenCalledWith(1, { experiment: NO_LABEL, channel: NO_LABEL });
  });

  it("never writes for an account older than 24 hours", async () => {
    const { gateway, writeSignupAttribution } = fakeGateway();
    expect(await recordSignupAttribution(1, { experiment: "guide", channel: "hn" }, new Date(25 * HOUR), gateway)).toBe(false);
    expect(writeSignupAttribution).not.toHaveBeenCalled();
  });

  it("never overwrites a value that is already set", async () => {
    const { gateway, state, writeSignupAttribution } = fakeGateway();
    state.signupExperiment = "guide";
    state.signupChannel = "hn";
    expect(await recordSignupAttribution(1, { experiment: "other", channel: "x" }, new Date(HOUR), gateway)).toBe(false);
    expect(writeSignupAttribution).not.toHaveBeenCalled();
  });

  it("never writes for a missing account or a future-created account", async () => {
    const missing = fakeGateway({ accountState: async () => undefined });
    expect(await recordSignupAttribution(1, { experiment: "guide" }, new Date(HOUR), missing.gateway)).toBe(false);
    expect(missing.writeSignupAttribution).not.toHaveBeenCalled();

    const future = fakeGateway();
    expect(await recordSignupAttribution(1, { experiment: "guide" }, new Date(-HOUR), future.gateway)).toBe(false);
    expect(future.writeSignupAttribution).not.toHaveBeenCalled();
  });

  it("stores only closed labels, never a raw query string, referrer URL or free text", async () => {
    const { gateway, writeSignupAttribution } = fakeGateway();
    await recordSignupAttribution(1, { experiment: "https://x.example/?utm_source=a&email=me@x.example", channel: "HN / front page 🎉" }, new Date(HOUR), gateway);
    const stored = writeSignupAttribution.mock.calls[0][1];
    expect(stored.experiment).not.toMatch(/[?&=@/\s]/);
    expect(stored.channel).not.toMatch(/[?&=@/\s]/);
    expect(stored.experiment.length).toBeLessThanOrEqual(40);
    expect(stored.channel.length).toBeLessThanOrEqual(40);
  });
});

describe("getSignupAttributionSplit", () => {
  const range = { from: new Date("2026-11-26T00:00:00.000Z"), to: new Date("2026-12-26T00:00:00.000Z") };

  it("aggregates per experiment and per channel, with the none row present and totals reconciling", async () => {
    const aggregate = vi.fn(async () => [
      { experiment: "referral-guide", channel: "linkedin", signups: 4 },
      { experiment: "referral-guide", channel: "x", signups: 2 },
      { experiment: null, channel: "hn", signups: 1 },
      { experiment: null, channel: null, signups: 3 },
    ]);
    const { gateway } = fakeGateway({ aggregate });
    const split = await getSignupAttributionSplit(range, gateway);
    expect(aggregate).toHaveBeenCalledWith(range);
    expect(split.from).toBe("2026-11-26");
    expect(split.to).toBe("2026-12-26");
    expect(split.total).toBe(10);
    expect(split.experiments).toEqual([
      { label: "referral-guide", signups: 6 },
      { label: NO_LABEL, signups: 4 },
    ]);
    expect(split.channels).toEqual([
      { label: "linkedin", signups: 4 },
      { label: NO_LABEL, signups: 3 },
      { label: "x", signups: 2 },
      { label: "hn", signups: 1 },
    ]);
    expect(split.experiments.reduce((sum, row) => sum + row.signups, 0)).toBe(split.total);
    expect(split.channels.reduce((sum, row) => sum + row.signups, 0)).toBe(split.total);
  });

  it("keeps the none row even when every signup has a label, and when the period is empty", async () => {
    const labelled = fakeGateway({ aggregate: async () => [{ experiment: "guide", channel: "hn", signups: 2 }] });
    const withLabels = await getSignupAttributionSplit(range, labelled.gateway);
    expect(withLabels.experiments).toContainEqual({ label: NO_LABEL, signups: 0 });
    expect(withLabels.channels).toContainEqual({ label: NO_LABEL, signups: 0 });
    expect(withLabels.total).toBe(2);

    const empty = fakeGateway({ aggregate: async () => [] });
    const none = await getSignupAttributionSplit(range, empty.gateway);
    expect(none.total).toBe(0);
    expect(none.experiments).toEqual([{ label: NO_LABEL, signups: 0 }]);
    expect(none.channels).toEqual([{ label: NO_LABEL, signups: 0 }]);
  });

  it("normalises any stored label again on read so the report stays closed", async () => {
    const { gateway } = fakeGateway({ aggregate: async () => [{ experiment: "  Guide!! ", channel: "LinkedIn", signups: 1 }] });
    const split = await getSignupAttributionSplit(range, gateway);
    expect(split.experiments).toContainEqual({ label: "guide", signups: 1 });
    expect(split.channels).toContainEqual({ label: "linkedin", signups: 1 });
  });
});

describe("market signup exclusions (D-400000000)", () => {
  const range = { from: new Date("2026-11-26T00:00:00.000Z"), to: new Date("2026-12-26T00:00:00.000Z") };
  const operatorDomains = ["skipwait.me", "reviewer.skipwait.me", "ops-mailbox.test"];
  const marketRow = (overrides: Partial<SignupAttributionMarketRow> = {}): SignupAttributionMarketRow => ({
    experiment: null,
    channel: null,
    email: "user@acme.test",
    role: "user",
    userSuspended: false,
    personSuspended: false,
    ...overrides,
  });

  it("drops sandbox, operator-domain, admin and suspended accounts and keeps ordinary accounts", () => {
    for (const dropped of [
      marketRow({ email: "seeker@reviewer.skipwait.me" }),
      marketRow({ email: "referrer@reviewer.skipwait.me" }),
      marketRow({ email: "someone@reviewer.skipwait.me" }),
      marketRow({ email: "someone@skipwait.me" }),
      marketRow({ email: "someone@careers.skipwait.me" }),
      marketRow({ email: "founder@ops-mailbox.test" }),
      marketRow({ role: "admin" }),
      marketRow({ userSuspended: true }),
      marketRow({ personSuspended: true }),
      marketRow({ email: null }),
      marketRow({ email: "not-an-email" }),
      marketRow({ email: "" }),
    ]) {
      expect(isMarketSignupAccount(dropped, operatorDomains)).toBe(false);
    }
    expect(isMarketSignupAccount(marketRow({ email: "user@acme.test" }), operatorDomains)).toBe(true);
    expect(isMarketSignupAccount(marketRow({ email: "user@example.com" }), operatorDomains)).toBe(true);
  });

  it("drops the SKIPWAIT_ADMIN_EMAIL mailbox domain under the default operator domains", () => {
    vi.stubEnv("SKIPWAIT_ADMIN_EMAIL", "founder@admin-mailbox.test");
    try {
      expect(isMarketSignupAccount(marketRow({ email: "ops@admin-mailbox.test" }))).toBe(false);
      expect(isMarketSignupAccount(marketRow({ email: "someone@sub.admin-mailbox.test" }))).toBe(false);
      expect(isMarketSignupAccount(marketRow({ email: "user@example.com" }))).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("groups kept accounts by experiment and channel, preserves null labels and counts one per account", () => {
    const rows = [
      marketRow({ experiment: "referral-guide", channel: "linkedin" }),
      marketRow({ experiment: "referral-guide", channel: "linkedin", email: "second@example.com" }),
      marketRow({ experiment: null, channel: "hn" }),
      marketRow({ experiment: null, channel: null }),
      marketRow({ experiment: "referral-guide", channel: "linkedin", role: "admin" }),
      marketRow({ experiment: "referral-guide", channel: "linkedin", email: "seeker@reviewer.skipwait.me" }),
    ];
    const aggregate = aggregateMarketSignups(rows, operatorDomains);
    expect(aggregate).toHaveLength(3);
    expect(aggregate).toContainEqual({ experiment: "referral-guide", channel: "linkedin", signups: 2 });
    expect(aggregate).toContainEqual({ experiment: null, channel: "hn", signups: 1 });
    expect(aggregate).toContainEqual({ experiment: null, channel: null, signups: 1 });
    expect(aggregate.reduce((sum, row) => sum + row.signups, 0)).toBe(4);
  });

  it("reports zero signups when a range holds only excluded accounts", async () => {
    const rows = [
      marketRow({ experiment: "guide", channel: "hn", email: "seeker@reviewer.skipwait.me" }),
      marketRow({ experiment: "guide", channel: "hn", role: "admin" }),
      marketRow({ experiment: "guide", channel: "hn", userSuspended: true }),
      marketRow({ experiment: "guide", channel: "hn", personSuspended: true }),
    ];
    const aggregate = vi.fn(async () => aggregateMarketSignups(rows, operatorDomains));
    const { gateway } = fakeGateway({ aggregate });
    const split = await getSignupAttributionSplit(range, gateway);
    expect(aggregate).toHaveBeenCalledTimes(1);
    expect(split.total).toBe(0);
    expect(split.experiments).toEqual([{ label: NO_LABEL, signups: 0 }]);
    expect(split.channels).toEqual([{ label: NO_LABEL, signups: 0 }]);
  });
});

describe("signup attribution migration contract", () => {
  const sql = readFileSync(new URL("../drizzle/deploy/0190_signup_attribution.sql", import.meta.url), "utf8");

  it("guards each additive column separately with information_schema and PREPARE", () => {
    expect(sql.match(/information_schema\.COLUMNS/g) ?? []).toHaveLength(2);
    expect(sql).toContain("COLUMN_NAME = 'signupExperiment'");
    expect(sql).toContain("COLUMN_NAME = 'signupChannel'");
    expect(sql).toContain("ADD COLUMN `signupExperiment` VARCHAR(40) NULL");
    expect(sql).toContain("ADD COLUMN `signupChannel` VARCHAR(40) NULL");
    expect(sql.match(/PREPARE stmt FROM @ddl/g) ?? []).toHaveLength(2);
    expect(sql).not.toMatch(/DROP\s|TRUNCATE\s|DELETE\s+FROM/i);
  });

  it("declares both nullable columns in drizzle/schema.ts", () => {
    const schema = readFileSync(new URL("../drizzle/schema.ts", import.meta.url), "utf8");
    expect(schema).toMatch(/signupExperiment:\s*varchar\("signupExperiment",\s*\{\s*length:\s*40\s*\}\)/);
    expect(schema).toMatch(/signupChannel:\s*varchar\("signupChannel",\s*\{\s*length:\s*40\s*\}\)/);
  });
});
