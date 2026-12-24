// VERIFIED-history (D-553): contract, privacy and cross-user tests for the verified work
// history routes and the opt-in, revocable, expiring share link. Fictional data only; every
// store call is stubbed.
import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { getTableConfig } from "drizzle-orm/mysql-core";
import { describe, expect, it, vi } from "vitest";
import { verifiedHistoryLinks } from "../drizzle/schema";
import {
  VERIFIED_HISTORY_PATHS, type VerifiedHistoryEntry,
} from "../shared/verifiedHistory";
import {
  registerVerifiedHistoryRoutes, type StoredVerifiedHistoryShare, type VerifiedHistoryStore,
} from "./verifiedHistoryRoutes";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const NOW = new Date("2026-12-18T10:00:00.000Z");
const DAY = 86_400_000;
const sameOrigin = (req: request.Test) => req.set("sec-fetch-site", "same-origin");

const ENTRY_A: VerifiedHistoryEntry = { companyName: "Acme Example", verifiedFrom: "2023-01-10", verifiedUntil: null };
const ENTRY_B: VerifiedHistoryEntry = { companyName: "Beta Works", verifiedFrom: "2021-04-01", verifiedUntil: "2022-12-31" };

type ShareRow = StoredVerifiedHistoryShare;
type State = {
  histories: Map<number, VerifiedHistoryEntry[] | null>;
  shares: Map<number, ShareRow>;
  saveCalls: number;
  tokenCounter: number;
};

function fakeStore(state: State): VerifiedHistoryStore {
  return {
    async loadHistory(userId) {
      if (state.histories.has(userId)) return state.histories.get(userId) ?? null;
      return [];
    },
    async getShare(userId) {
      return state.shares.get(userId) ?? null;
    },
    async obtainShare(userId, input) {
      const existing = state.shares.get(userId);
      if (existing && existing.revokedAt === null && existing.expiresAt.getTime() > input.now.getTime()) {
        return { share: existing, created: false };
      }
      const row: ShareRow = { token: input.token, createdAt: input.now, expiresAt: input.expiresAt, revokedAt: null };
      state.shares.set(userId, row);
      state.saveCalls += 1;
      return { share: row, created: true };
    },
    async revokeShare(userId, now) {
      const existing = state.shares.get(userId);
      if (!existing) return null;
      const next = existing.revokedAt === null ? { ...existing, revokedAt: now } : existing;
      state.shares.set(userId, next);
      return next;
    },
    async findShareByToken(token) {
      for (const [userId, row] of state.shares) if (row.token === token) return { ...row, userId };
      return null;
    },
  };
}

function appWith(state: State, signedInAs: number | null = 1, extra: { rateLimitMax?: number } = {}) {
  const app = express();
  registerVerifiedHistoryRoutes(app, {
    resolveIdentity: async () => (signedInAs === null ? undefined : { account: { id: signedInAs } }),
    store: fakeStore(state),
    now: () => NOW,
    rateLimitMax: extra.rateLimitMax ?? 1000,
    newToken: () => (++state.tokenCounter).toString(16).padStart(32, "0"),
  });
  return app;
}

const baseState = (): State => ({
  histories: new Map([[1, [ENTRY_A]], [2, [ENTRY_B]]]),
  shares: new Map(),
  saveCalls: 0,
  tokenCounter: 0,
});

const activeRow = (token: string, expiresOffset = DAY): ShareRow => ({
  token, createdAt: NOW, expiresAt: new Date(NOW.getTime() + expiresOffset), revokedAt: null,
});

describe("owner routes", () => {
  it("requires a signed-in account and returns only its own entries and no-store", async () => {
    const state = baseState();
    const signedOut = await request(appWith(state, null)).get(VERIFIED_HISTORY_PATHS.me);
    expect(signedOut.status).toBe(401);
    expect(signedOut.body).toEqual({ error: "sign_in_required" });
    expect(signedOut.headers["cache-control"]).toBe("private, no-store");

    const asOne = await request(appWith(state, 1)).get(VERIFIED_HISTORY_PATHS.me);
    expect(asOne.status).toBe(200);
    expect(asOne.headers["cache-control"]).toBe("private, no-store");
    expect(asOne.body).toEqual({ entries: [ENTRY_A], share: { status: "none", url: null, expiresAt: null } });

    const asTwo = await request(appWith(state, 2)).get(VERIFIED_HISTORY_PATHS.me);
    expect(asTwo.body.entries).toEqual([ENTRY_B]);
    expect(JSON.stringify(asTwo.body)).not.toContain("Acme");

    state.histories.set(1, null);
    const inactive = await request(appWith(state, 1)).get(VERIFIED_HISTORY_PATHS.me);
    expect(inactive.status).toBe(403);
    expect(inactive.body).toEqual({ error: "account_unavailable" });
  });

  it("creates one active link with the chosen expiry, is idempotent while active and keeps other users apart", async () => {
    const state = baseState();
    const app = appWith(state);
    const first = await sameOrigin(request(app).post(VERIFIED_HISTORY_PATHS.share).send({ expiresInDays: 30 }));
    expect(first.status).toBe(200);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(first.body.share).toEqual({
      status: "active",
      url: `https://skipwait.me/history/${"0".repeat(31)}1`,
      expiresAt: new Date(NOW.getTime() + 30 * DAY).toISOString(),
    });
    expect(first.body.entries).toEqual([ENTRY_A]);
    expect(state.saveCalls).toBe(1);

    const again = await sameOrigin(request(app).post(VERIFIED_HISTORY_PATHS.share).send({ expiresInDays: 7 }));
    expect(again.body.share).toEqual(first.body.share);
    expect(state.saveCalls).toBe(1);

    const appTwo = appWith(state, 2);
    const asTwo = await sameOrigin(request(appTwo).post(VERIFIED_HISTORY_PATHS.share)).send({});
    expect(asTwo.status).toBe(200);
    expect(asTwo.body.share.status).toBe("active");
    expect(asTwo.body.share.url).not.toBe(first.body.share.url);
    expect(asTwo.body.share.expiresAt).toBe(new Date(NOW.getTime() + 30 * DAY).toISOString());
    expect(asTwo.body.entries).toEqual([ENTRY_B]);
    expect(state.shares.get(1)?.token).not.toBe(state.shares.get(2)?.token);
  });

  it("refuses cross-site or non-JSON writes, an invalid body and a person with no verified history", async () => {
    const state = baseState();
    state.histories.set(1, []);
    const app = appWith(state);
    expect((await request(app).post(VERIFIED_HISTORY_PATHS.share).send({ expiresInDays: 30 })).status).toBe(403);
    expect((await request(app).post(VERIFIED_HISTORY_PATHS.share).set("sec-fetch-site", "cross-site").send({ expiresInDays: 30 })).status).toBe(403);
    expect((await sameOrigin(request(app).post(VERIFIED_HISTORY_PATHS.share)).send({ expiresInDays: 14 })).status).toBe(400);
    expect((await sameOrigin(request(app).post(VERIFIED_HISTORY_PATHS.share)).send({ expiresInDays: 30, userId: 2 })).status).toBe(400);
    const noHistory = await sameOrigin(request(app).post(VERIFIED_HISTORY_PATHS.share)).send({ expiresInDays: 30 });
    expect(noHistory.status).toBe(409);
    expect(noHistory.body).toEqual({ error: "no_verified_history" });
    expect(state.saveCalls).toBe(0);

    state.histories.set(1, [ENTRY_A]);
    expect((await sameOrigin(request(app).post(VERIFIED_HISTORY_PATHS.revoke)).send({ userId: 2 })).status).toBe(400);
  });

  it("revoking breaks the link at once, keeps the entries, and a later create mints a fresh token", async () => {
    const state = baseState();
    state.shares.set(1, activeRow("a".repeat(32)));
    const app = appWith(state);
    const before = await request(app).get(`${VERIFIED_HISTORY_PATHS.publicPrefix}/${"a".repeat(32)}`);
    expect(before.status).toBe(200);

    const revoked = await sameOrigin(request(app).post(VERIFIED_HISTORY_PATHS.revoke)).send({});
    expect(revoked.status).toBe(200);
    expect(revoked.body).toEqual({ entries: [ENTRY_A], share: { status: "revoked", url: null, expiresAt: null } });
    expect((await request(app).get(`${VERIFIED_HISTORY_PATHS.publicPrefix}/${"a".repeat(32)}`)).status).toBe(404);
    const revokeAgain = await sameOrigin(request(app).post(VERIFIED_HISTORY_PATHS.revoke)).send({});
    expect(revokeAgain.body.share.status).toBe("revoked");

    const recreated = await sameOrigin(request(app).post(VERIFIED_HISTORY_PATHS.share)).send({ expiresInDays: 7 });
    expect(recreated.body.share.status).toBe("active");
    expect(recreated.body.share.url).toBe(`https://skipwait.me/history/${"0".repeat(31)}1`);
    expect(recreated.body.share.expiresAt).toBe(new Date(NOW.getTime() + 7 * DAY).toISOString());
    expect((await request(app).get(`${VERIFIED_HISTORY_PATHS.publicPrefix}/${"a".repeat(32)}`)).status).toBe(404);
    expect((await request(app).get(`${VERIFIED_HISTORY_PATHS.publicPrefix}/${"0".repeat(31)}1`)).status).toBe(200);
  });

  it("treats an expired row as expired and lets a new link replace it", async () => {
    const state = baseState();
    state.shares.set(1, activeRow("b".repeat(32), -DAY));
    const app = appWith(state);
    const mine = await request(app).get(VERIFIED_HISTORY_PATHS.me);
    expect(mine.body.share).toEqual({ status: "expired", url: null, expiresAt: new Date(NOW.getTime() - DAY).toISOString() });
    expect((await request(app).get(`${VERIFIED_HISTORY_PATHS.publicPrefix}/${"b".repeat(32)}`)).status).toBe(404);
    const recreated = await sameOrigin(request(app).post(VERIFIED_HISTORY_PATHS.share)).send({ expiresInDays: 90 });
    expect(recreated.body.share.status).toBe("active");
    expect(recreated.body.share.expiresAt).toBe(new Date(NOW.getTime() + 90 * DAY).toISOString());
  });

  it("rate limits share writes", async () => {
    const state = baseState();
    const app = appWith(state, 1, { rateLimitMax: 1 });
    expect((await sameOrigin(request(app).post(VERIFIED_HISTORY_PATHS.share)).send({ expiresInDays: 30 })).status).toBe(200);
    const limited = await sameOrigin(request(app).post(VERIFIED_HISTORY_PATHS.share)).send({ expiresInDays: 30 });
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({ error: "rate_limited" });
    expect(limited.headers["retry-after"]).toBeDefined();
  });
});

describe("public link", () => {
  it("answers 404 with private headers for malformed, unknown, expired and revoked tokens", async () => {
    const state = baseState();
    state.shares.set(1, activeRow("c".repeat(32), -DAY));
    state.shares.set(2, { ...activeRow("d".repeat(32)), revokedAt: NOW });
    const app = appWith(state);
    for (const token of ["nope", "f".repeat(32), "c".repeat(32), "d".repeat(32)]) {
      const res = await request(app).get(`${VERIFIED_HISTORY_PATHS.publicPrefix}/${token}`);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "not_available" });
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.headers["referrer-policy"]).toBe("no-referrer");
      expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
    }
  });

  it("shows only employer names and verified date ranges, with no email, domain, person or counts", async () => {
    const state = baseState();
    state.shares.set(1, activeRow("a".repeat(32)));
    const app = appWith(state, null);
    const res = await request(app).get(`${VERIFIED_HISTORY_PATHS.publicPrefix}/${"a".repeat(32)}`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
    expect(res.body).toEqual({ entries: [ENTRY_A] });
    expect(Object.keys(res.body)).toEqual(["entries"]);
    for (const entry of res.body.entries) {
      expect(Object.keys(entry).sort()).toEqual(["companyName", "verifiedFrom", "verifiedUntil"]);
    }
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toMatch(/@|acme\.com|userId|email|colleague|request|outcome|count/i);
  });

  it("hides the link when the owner account is unavailable or has nothing left to show", async () => {
    const state = baseState();
    state.shares.set(1, activeRow("a".repeat(32)));
    state.histories.set(1, null);
    const app = appWith(state, null);
    expect((await request(app).get(`${VERIFIED_HISTORY_PATHS.publicPrefix}/${"a".repeat(32)}`)).status).toBe(404);
    state.histories.set(1, []);
    expect((await request(app).get(`${VERIFIED_HISTORY_PATHS.publicPrefix}/${"a".repeat(32)}`)).status).toBe(404);
  });
});

describe("migration and schema alignment", () => {
  it("declares the additive 0171 table with the same columns and keys as drizzle", () => {
    const sql = readFileSync(new URL("../drizzle/deploy/0171_verified_history_links.sql", import.meta.url), "utf8");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS `verifiedHistoryLinks`");
    expect(sql).toContain("`token` varchar(32) NOT NULL");
    expect(sql).toContain("KEY `verified_history_links_public_idx` (`token`,`revokedAt`,`expiresAt`)");
    expect(sql).toContain("FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE");
    expect(sql).not.toMatch(/\bDROP\b|\bTRUNCATE\b|\bDELETE FROM\b/i);
    const config = getTableConfig(verifiedHistoryLinks);
    expect(config.name).toBe("verifiedHistoryLinks");
    expect(config.columns.map(column => column.name).sort()).toEqual(["createdAt", "expiresAt", "id", "revokedAt", "token", "userId"]);
    expect(config.indexes.map(index => index.config.name).sort()).toEqual([
      "verified_history_links_public_idx", "verified_history_links_token_unique", "verified_history_links_user_unique",
    ]);
    expect(config.foreignKeys.map(key => key.reference().foreignTable)).toHaveLength(1);
  });
});
