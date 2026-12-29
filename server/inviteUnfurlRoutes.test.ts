import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  INVITE_UNFURL_ENABLED, INVITE_UNFURL_LIMIT, INVITE_UNFURL_PATH,
  INVITE_UNFURL_UNAVAILABLE, INVITE_UNFURL_WINDOW_MS,
  type InviteUnfurlRequest, type InviteUnfurlResponse,
} from "../shared/inviteUnfurl";
import { registerInviteUnfurlRoutes, type InviteUnfurlRouteDeps } from "./inviteUnfurlRoutes";
import { inviteUnfurlForWaitingInvite, readInviteUnfurlMetadata, type WaitingInviteUnfurlRow } from "./inviteUnfurlStore";
import { captureServerError } from "./sentry";
import { byorLinkEnabled } from "./askInvites";
import { getDb } from "./db";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));
vi.mock("./askInvites", () => ({ byorLinkEnabled: vi.fn(() => false) }));
vi.mock("./db", () => ({ getDb: vi.fn(), getPublicReferrerFastTrackLink: vi.fn(), getPublicReferrerFastTrackVanityLink: vi.fn() }));

const NOW = Date.parse("2026-12-05T12:00:00Z");
const TOKEN = "a".repeat(43);
const COMPANY = { slug: "example", name: "Example" };
const AVAILABLE: InviteUnfurlResponse = { available: true, company: COMPANY };
const FAST: InviteUnfurlRequest = { kind: "fast", linkCode: "public-code" };
const appWith = (deps: InviteUnfurlRouteDeps = {}) => {
  const app = express();
  registerInviteUnfurlRoutes(app, { enabled: () => true, now: () => NOW, readMetadata: async () => AVAILABLE, ...deps });
  return app;
};
const get = (app: express.Express, query: object = FAST) => request(app).get(INVITE_UNFURL_PATH).query(query);
const expectHeaders = (headers: Record<string, string>) => {
  expect(headers["cache-control"]).toBe("private, no-store");
  expect(headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
  expect(headers["referrer-policy"]).toBe("no-referrer");
};

beforeEach(() => vi.clearAllMocks());

describe("GET invite unfurl metadata", () => {
  it("is enabled after release and refuses when explicitly disabled before touching query or metadata", async () => {
    expect(INVITE_UNFURL_ENABLED).toBe(true);
    const readMetadata = vi.fn(async () => AVAILABLE);
    const app = express();
    app.use((req, _res, next) => {
      Object.defineProperty(req, "query", { get: () => { throw new Error("query must not be read"); } });
      next();
    });
    registerInviteUnfurlRoutes(app, { enabled: () => false, readMetadata });
    const res = await get(app);
    expect(res.status).toBe(404);
    expectHeaders(res.headers);
    expect(readMetadata).not.toHaveBeenCalled();
  });

  it.each<InviteUnfurlRequest>([
    FAST, { kind: "refer", companySlug: "example", vanityAlias: "priya" }, { kind: "invite", token: TOKEN },
    { kind: "share", token: "b".repeat(43) },
  ])("passes only the validated $kind descriptor and clock to the reader", async descriptor => {
    const readMetadata = vi.fn(async () => AVAILABLE);
    const res = await get(appWith({ readMetadata }), descriptor);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(AVAILABLE);
    expectHeaders(res.headers);
    expect(readMetadata).toHaveBeenCalledExactlyOnceWith(descriptor, NOW);
  });

  it.each([
    {}, { kind: "fast" }, { kind: "fast", linkCode: "https://private.test/secret" },
    { kind: "fast", linkCode: ["one", "two"] }, { ...FAST, viewerId: "123" },
    { kind: "invite", token: "bad" }, { kind: "share", token: "short" }, { kind: "share", token: "has spaces in it" },
    { kind: "refer", companySlug: "EXAMPLE", vanityAlias: "priya" },
    { kind: "refer", companySlug: "example", vanityAlias: "bad/name" },
  ])("returns the same neutral result for invalid query %# without a read", async query => {
    const readMetadata = vi.fn(async () => AVAILABLE);
    const res = await get(appWith({ readMetadata }), query);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(INVITE_UNFURL_UNAVAILABLE);
    expectHeaders(res.headers);
    expect(readMetadata).not.toHaveBeenCalled();
  });

  it("keeps missing metadata neutral", async () => {
    const res = await get(appWith({ readMetadata: async () => INVITE_UNFURL_UNAVAILABLE }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual(INVITE_UNFURL_UNAVAILABLE);
  });

  it.each([
    { ...AVAILABLE, privateNote: "private" },
    { available: true as const, company: { ...COMPANY, workEmail: "private@example.test" } },
  ])("refuses an overbroad reader result %#", async overbroad => {
    const res = await get(appWith({ readMetadata: async () => overbroad }));
    expect(res.status).toBe(503);
    expect(res.body).toEqual(INVITE_UNFURL_UNAVAILABLE);
    expect(res.text).not.toContain("private");
    expectHeaders(res.headers);
  });

  it("limits the 61st request before lookup and permits the next window", async () => {
    let at = NOW;
    const readMetadata = vi.fn(async () => AVAILABLE);
    const app = appWith({ readMetadata, now: () => at });
    for (let n = 0; n < INVITE_UNFURL_LIMIT; n += 1) expect((await get(app)).status).toBe(200);
    at += 1_001;
    const blocked = await get(app);
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBe("59");
    expect(blocked.body).toEqual(INVITE_UNFURL_UNAVAILABLE);
    expectHeaders(blocked.headers);
    expect(readMetadata).toHaveBeenCalledTimes(INVITE_UNFURL_LIMIT);
    at = NOW + INVITE_UNFURL_WINDOW_MS;
    expect((await get(app)).status).toBe(200);
    expect(readMetadata).toHaveBeenCalledTimes(INVITE_UNFURL_LIMIT + 1);
  });

  it("sanitizes failures and captures only a closed error", async () => {
    const sensitive = `SQL private@example.test https://private.test/${TOKEN}`;
    const res = await get(appWith({ readMetadata: async () => { throw new Error(sensitive); } }), { kind: "invite", token: TOKEN });
    expect(res.status).toBe(503);
    expect(res.body).toEqual(INVITE_UNFURL_UNAVAILABLE);
    expectHeaders(res.headers);
    expect(captureServerError).toHaveBeenCalledExactlyOnceWith(new Error("Invite unfurl lookup failed"), { area: "invite_unfurl", reason: "lookup_failed" });
    expect(JSON.stringify(vi.mocked(captureServerError).mock.calls)).not.toContain(TOKEN);
    expect(res.text).not.toContain("SQL");
  });

  it("accepts only a read seam, without session or activity dependencies", async () => {
    const calls: InviteUnfurlRequest[] = [];
    const deps = { enabled: () => true, now: () => NOW, readMetadata: async (descriptor: InviteUnfurlRequest) => { calls.push(descriptor); return AVAILABLE; } } satisfies InviteUnfurlRouteDeps;
    expect((await get(appWith(deps))).status).toBe(200);
    expect(calls).toEqual([FAST]);
  });
});

describe("waiting invite public-company projection", () => {
  const row: WaitingInviteUnfurlRow = { linkStatus: "active", expiresAt: new Date(NOW + 1), askStatus: "pending", waitingForCoverage: true, referrerId: null, company: COMPANY };
  it("reads no database while BYOR is dark", async () => {
    vi.mocked(byorLinkEnabled).mockReturnValue(false);
    expect(await readInviteUnfurlMetadata({ kind: "invite", token: TOKEN }, NOW)).toEqual(INVITE_UNFURL_UNAVAILABLE);
    expect(getDb).not.toHaveBeenCalled();
  });
  it("projects only the public company for an unexpired active waiting invite", () => {
    expect(inviteUnfurlForWaitingInvite(row, NOW)).toEqual(AVAILABLE);
    expect(inviteUnfurlForWaitingInvite(undefined, NOW)).toEqual(INVITE_UNFURL_UNAVAILABLE);
  });
  it.each(["claimed", "delivered", "revoked", "expired", "used", "closed"])("keeps %s links indistinguishable", linkStatus => {
    expect(inviteUnfurlForWaitingInvite({ ...row, linkStatus }, NOW)).toEqual(INVITE_UNFURL_UNAVAILABLE);
  });
  it.each<Partial<WaitingInviteUnfurlRow>>([
    { expiresAt: new Date(NOW) }, { expiresAt: new Date(NOW - 1) }, { expiresAt: new Date(NaN) },
    { waitingForCoverage: false }, { referrerId: 42 }, { askStatus: "closed" }, { askStatus: "approved" },
  ])("keeps expired, delivered and closed requests neutral %#", change => {
    expect(inviteUnfurlForWaitingInvite({ ...row, ...change }, NOW)).toEqual(INVITE_UNFURL_UNAVAILABLE);
  });
});
