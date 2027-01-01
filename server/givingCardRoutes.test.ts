// GIVING-card (D-557): the opt-in public giving card routes, privacy and cross-user tests.
import { readFileSync } from "node:fs";
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountPreferences, canonicalPeople, companies, companyDomains, profiles, referrerFastTrackLinks, users } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import {
  GIVING_CARD_DEFAULT_SETTINGS, buildGivingCard, givingCardBackingText, givingCardHeadline,
  givingCardLinkPath, givingCardOwnerResponseSchema, givingCardProfilePath, givingCardPublicResponseSchema,
  givingCardRequestPath, givingCardVanityPath, type GivingCard, type GivingCardSettings,
} from "../shared/givingCard";
import {
  composeGivingCardFacts, createGivingCardStore, referredRequestsForGivingCard, registerGivingCardRoutes,
  type GivingCardOutcomeRow, type GivingCardRouteDeps, type GivingCardRequestRow,
} from "./givingCardRoutes";
import { DESIRED_COLUMNS } from "./schemaReconcile";

const dbMocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: dbMocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: dbMocks.createPool }));

const NOW = new Date("2026-12-18T10:00:00.000Z");
const CARD: GivingCard = {
  counts: {
    referred: { total: 30, verified: 12, reported: 18 },
    interviews: { total: 12, verified: 4, reported: 8 },
    hired: { total: 5, verified: 0, reported: 5 },
  },
  asOf: "2026-12-18",
};
const event = (id: number, action: string, resultingStatus: string, actorUserId = 7) => ({
  id, action, resultingStatus, actorUserId, createdAt: "2026-12-01T00:00:00.000Z",
});
const requestRow = (over: Partial<GivingCardRequestRow> = {}): GivingCardRequestRow => ({
  id: 1, status: "interview", referrerId: 7,
  events: [
    event(1, "claim", "pending"),
    event(2, "approve", "approved"),
    event(3, "progress", "intro_made"),
  ],
  ...over,
});

describe("giving card composition (D-557)", () => {
  it("counts only the referrer's current-epoch Referred requests", () => {
    const requests = [
      requestRow({ id: 1 }),
      requestRow({ id: 2, events: [event(1, "approve", "approved", 8), event(2, "progress", "intro_made", 8)] }),
      requestRow({ id: 3, events: [event(1, "approve", "approved"), event(2, "step_back", "pending"), event(3, "approve", "approved"), event(4, "progress", "intro_made")] }),
      requestRow({ id: 8, events: [event(1, "approve", "approved")] }),
      requestRow({ id: 9, events: [event(1, "approve", "approved", 9), event(2, "progress", "intro_made", 9)] }),
    ];
    expect(referredRequestsForGivingCard(7, requests)).toEqual([
      { requestId: 1, acceptEventId: 2 },
      { requestId: 3, acceptEventId: 3 },
    ]);
  });

  it("keeps the latest outcome per side and filters to the current acceptance epoch", () => {
    const outcomes: GivingCardOutcomeRow[] = [
      { id: 1, requestId: 1, acceptEventId: 2, reporterRole: "seeker", value: "interview", shareWithPartner: true },
      { id: 2, requestId: 1, acceptEventId: 2, reporterRole: "seeker", value: "hired", shareWithPartner: true },
      { id: 3, requestId: 1, acceptEventId: 2, reporterRole: "referrer", value: "interview", shareWithPartner: false },
      { id: 4, requestId: 1, acceptEventId: 1, reporterRole: "seeker", value: "referred", shareWithPartner: true },
      { id: 5, requestId: 2, acceptEventId: 2, reporterRole: "seeker", value: "hired", shareWithPartner: true },
    ];
    const facts = composeGivingCardFacts({
      userId: 7, requests: [requestRow()], outcomes, atsVerifiedRequestIds: new Set(),
    });
    expect(facts).toEqual([{
      requestId: 1, atsReceiptVerified: false,
      referrerReport: { value: "interview" },
      seekerReport: { value: "hired", shareWithPartner: true },
    }]);
    const card = buildGivingCard(facts, NOW);
    // Seeker hired vs referrer interview: interview verified by both sides; hire reported by one side.
    expect(card.counts.referred).toEqual({ total: 1, verified: 1, reported: 0 });
    expect(card.counts.interviews).toEqual({ total: 1, verified: 1, reported: 0 });
    expect(card.counts.hired).toEqual({ total: 1, verified: 0, reported: 1 });
  });

  it("carries an ATS receipt proof into the verified count", () => {
    const facts = composeGivingCardFacts({
      userId: 7, requests: [requestRow()], outcomes: [], atsVerifiedRequestIds: new Set([1]),
    });
    const card = buildGivingCard(facts, NOW);
    expect(card.counts.referred).toEqual({ total: 1, verified: 1, reported: 0 });
  });
});

describe("giving card schema (0169, D-557)", () => {
  it("adds four guarded accountPreferences columns mirrored in schemaReconcile", () => {
    const sql = readFileSync(new URL("../drizzle/deploy/0169_add_giving_card_preferences.sql", import.meta.url), "utf8");
    for (const column of ["givingCardEnabled", "givingCardShowOnLink", "givingCardShowOnLinkedIn", "givingCardShowBesideName"]) {
      expect(sql).toContain(`ADD COLUMN \`${column}\``);
      expect(DESIRED_COLUMNS).toContainEqual(expect.objectContaining({ table: "accountPreferences", column }));
    }
    expect(sql).toContain("information_schema.COLUMNS");
  });
});

type Stub = {
  settings: Record<number, GivingCardSettings>;
  cards: Record<number, GivingCard>;
  links: Record<string, number>;
  vanities: Record<string, number>;
  handles: Record<string, number>;
  requests: Record<string, number>;
  shareUrls: Record<number, string | null>;
  verified: Record<number, boolean>;
};

function setup(overrides: Partial<GivingCardRouteDeps> = {}, signedInAs: number | null = 7) {
  const stub: Stub = {
    settings: { 7: { ...GIVING_CARD_DEFAULT_SETTINGS, enabled: true, showOnLink: true, showOnLinkedIn: true, showBesideName: true }, 8: { ...GIVING_CARD_DEFAULT_SETTINGS } },
    cards: { 7: CARD, 8: CARD },
    links: { code7: 7 }, vanities: { "acme/asia": 7 }, handles: { asia: 7 }, requests: { "1": 7 },
    shareUrls: { 7: "https://skipwait.me/refer/acme/asia", 8: null },
    verified: { 7: true, 8: true },
  };
  const saved: Array<{ userId: number; settings: GivingCardSettings }> = [];
  const activities: Array<{ actorUserId?: number; action: string }> = [];
  const deps: GivingCardRouteDeps = {
    resolveIdentity: async () => signedInAs === null ? undefined : { account: { id: signedInAs } },
    now: () => NOW,
    origin: () => "https://skipwait.me",
    hasVerifiedWorkEmail: async userId => stub.verified[userId] !== false,
    loadSettings: async userId => stub.settings[userId] ?? { ...GIVING_CARD_DEFAULT_SETTINGS },
    saveSettings: async (userId, settings) => { stub.settings[userId] = settings; saved.push({ userId, settings }); return settings; },
    loadCard: async userId => { const card = stub.cards[userId]; if (!card) throw new Error("missing"); return card; },
    resolveShareUrl: async userId => stub.shareUrls[userId] ?? null,
    resolveLinkReferrer: async code => stub.links[code] ?? null,
    resolveVanityReferrer: async (slug, alias) => stub.vanities[`${slug}/${alias}`] ?? null,
    resolveHandleReferrer: async handle => stub.handles[handle] ?? null,
    resolveRequestReferrer: async (requestId, viewer) => {
      const owner = stub.requests[String(requestId)];
      return owner === viewer ? owner : null;
    },
    recordActivity: input => { activities.push(input); },
    ...overrides,
  };
  const app = express();
  app.use(express.json());
  registerGivingCardRoutes(app, deps);
  return { app, stub, saved, activities };
}

describe("giving card owner routes (D-557)", () => {
  let harness: ReturnType<typeof setup>;
  beforeEach(() => { harness = setup(); });

  it("answers 401 when signed out and 403 for an unverified account", async () => {
    const signedOut = setup({}, null);
    const first = await request(signedOut.app).get("/api/giving-card/me");
    expect(first.status).toBe(401);
    expect(first.body.error).toMatch(/sign in/i);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    const unverified = setup({ hasVerifiedWorkEmail: async () => false });
    const second = await request(unverified.app).get("/api/giving-card/me");
    expect(second.status).toBe(403);
    expect(second.body.error).toMatch(/verify your company email/i);
  });

  it("returns the default off settings, preview counts and share URL", async () => {
    harness.stub.settings[7] = { ...GIVING_CARD_DEFAULT_SETTINGS };
    const res = await request(harness.app).get("/api/giving-card/me");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    const parsed = givingCardOwnerResponseSchema.parse(res.body);
    expect(parsed.settings).toEqual(GIVING_CARD_DEFAULT_SETTINGS);
    expect(parsed.settings.enabled).toBe(false);
    expect(parsed.card).toEqual(CARD);
    expect(parsed.shareUrl).toBe("https://skipwait.me/refer/acme/asia");
    expect(givingCardHeadline(parsed.card)).toBe("Referred 30 \u00b7 12 interviews \u00b7 5 hired");
    expect(givingCardBackingText(parsed.card.counts.hired)).toBe("reported");
  });

  it("saves opt-in and placement choices for the signed-in referrer only, and logs the change", async () => {
    const next = { enabled: true, showOnLink: false, showOnLinkedIn: true, showBesideName: false };
    const res = await request(harness.app).put("/api/giving-card/me").send(next);
    expect(res.status).toBe(200);
    expect(res.body.settings).toEqual(next);
    expect(harness.saved).toEqual([{ userId: 7, settings: next }]);
    expect(harness.stub.settings[8].enabled).toBe(false);
    expect(harness.activities).toContainEqual(expect.objectContaining({ actorUserId: 7, action: "giving_card.updated", outcome: "success" }));
  });

  it("rejects unknown fields and mistyped switches with 400 without saving", async () => {
    for (const body of [
      { enabled: "yes", showOnLink: true, showOnLinkedIn: true, showBesideName: true },
      { enabled: true, showOnLink: true, showOnLinkedIn: true, showBesideName: true, rank: true },
      {},
    ]) {
      const res = await request(harness.app).put("/api/giving-card/me").send(body);
      expect(res.status).toBe(400);
    }
    expect(harness.saved).toEqual([]);
  });

  it("can turn the card off again at any time", async () => {
    const res = await request(harness.app).put("/api/giving-card/me").send({ ...GIVING_CARD_DEFAULT_SETTINGS, enabled: false });
    expect(res.status).toBe(200);
    expect(res.body.settings.enabled).toBe(false);
    const publicRead = await request(harness.app).get(givingCardLinkPath("code7"));
    expect(publicRead.status).toBe(404);
  });
});

describe("giving card public routes (D-557)", () => {
  let harness: ReturnType<typeof setup>;
  beforeEach(() => { harness = setup(); });

  it("shows only the strict card on the referrer's active link, with no identity, rank or sort key", async () => {
    const res = await request(harness.app).get(givingCardLinkPath("code7"));
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const parsed = givingCardPublicResponseSchema.parse(res.body);
    expect(parsed.card).toEqual(CARD);
    expect(JSON.stringify(res.body)).not.toMatch(/rank|score|badge|leaderboard|email|userId|name/i);
  });

  it("shows on the vanity link and public profile only when opted in", async () => {
    expect((await request(harness.app).get(givingCardVanityPath("acme", "asia"))).status).toBe(200);
    expect((await request(harness.app).get(givingCardProfilePath("asia"))).status).toBe(200);
    harness.stub.settings[7] = { ...harness.stub.settings[7], enabled: false };
    expect((await request(harness.app).get(givingCardVanityPath("acme", "asia"))).status).toBe(404);
    expect((await request(harness.app).get(givingCardProfilePath("asia"))).status).toBe(404);
  });

  it("hides the link card when showOnLink is off and never shows a referrer who has not opted in", async () => {
    harness.stub.settings[7] = { ...harness.stub.settings[7], showOnLink: false };
    expect((await request(harness.app).get(givingCardLinkPath("code7"))).status).toBe(404);
    expect((await request(harness.app).get(givingCardLinkPath("unknown"))).status).toBe(404);
    expect((await request(harness.app).get(givingCardVanityPath("other", "asia"))).status).toBe(404);
    expect((await request(harness.app).get(givingCardProfilePath("unknown"))).status).toBe(404);
  });

  it("shows the card beside the referrer's name only to the signed-in seeker on their accepted request", async () => {
    const ok = await request(harness.app).get(givingCardRequestPath(1));
    expect(ok.status).toBe(200);
    expect(ok.headers["cache-control"]).toBe("private, no-store");
    expect(givingCardPublicResponseSchema.parse(ok.body).card).toEqual(CARD);
    // A different signed-in seeker (id 8) cannot read request 1's referrer card.
    const other = setup({}, 8);
    other.stub.requests = { "1": 7 };
    expect((await request(other.app).get(givingCardRequestPath(1))).status).toBe(404);
    // Signed out is a plain 401.
    const anonymous = setup({}, null);
    expect((await request(anonymous.app).get(givingCardRequestPath(1))).status).toBe(401);
    // Invalid ids are rejected before any lookup.
    expect((await request(harness.app).get("/api/giving-card/request/abc")).status).toBe(400);
    expect((await request(harness.app).get("/api/giving-card/request/0")).status).toBe(400);
  });

  it("hides the beside-name card when showBesideName is off", async () => {
    harness.stub.settings[7] = { ...harness.stub.settings[7], showBesideName: false };
    expect((await request(harness.app).get(givingCardRequestPath(1))).status).toBe(404);
    harness.stub.settings[7] = { ...harness.stub.settings[7], showBesideName: true };
    expect((await request(harness.app).get(givingCardRequestPath(1))).status).toBe(200);
  });

  it("answers a scrubbed 503 when storage is unavailable, never a fabricated card", async () => {
    const failing = setup({ loadCard: async () => { throw new Error("db down"); } });
    const res = await request(failing.app).get(givingCardLinkPath("code7"));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "The giving card is unavailable right now." });
    expect(JSON.stringify(res.body)).not.toContain("db down");
  });

  it("serves the exact card counts verified by the pure projection through the route", async () => {
    const facts = composeGivingCardFacts({
      userId: 7,
      requests: [{
        id: 1, status: "interview", referrerId: 7,
        events: [event(1, "approve", "approved"), event(2, "progress", "intro_made")],
      }],
      outcomes: [
        { id: 1, requestId: 1, acceptEventId: 1, reporterRole: "seeker", value: "hired", shareWithPartner: true },
        { id: 2, requestId: 1, acceptEventId: 1, reporterRole: "referrer", value: "hired", shareWithPartner: true },
      ],
      atsVerifiedRequestIds: new Set([1]),
    });
    const card = buildGivingCard(facts, NOW);
    const built = setup({ loadCard: async () => card });
    const res = await request(built.app).get(givingCardLinkPath("code7"));
    expect(res.status).toBe(200);
    expect(res.body.card.counts).toEqual({
      referred: { total: 1, verified: 1, reported: 0 },
      interviews: { total: 1, verified: 1, reported: 0 },
      hired: { total: 1, verified: 1, reported: 0 },
    });
  });
});

describe("giving card public resolvers apply suspension and D-494 freshness (D-66000000000)", () => {
  const store = createInMemoryDrizzle();
  const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
  const DAY_MS = 24 * 60 * 60 * 1000;
  const staleVerifiedAt = () => new Date(Date.now() - 31 * DAY_MS);
  const appForDb = () => {
    const app = express();
    app.use(express.json());
    registerGivingCardRoutes(app, { resolveIdentity: async () => undefined, now: () => new Date(), origin: () => "https://skipwait.me" });
    return app;
  };
  const seed = (options: { email?: string; suspended?: boolean; personSuspended?: boolean; workEmailVerifiedAt?: Date; workEmailBouncedAt?: Date | null } = {}) => {
    store.reset([
      [canonicalPeople, [full(canonicalPeople, { id: 1, suspended: options.personSuspended ?? false })]],
      [users, [full(users, { id: 7, openId: "u7", email: options.email ?? "asia@acme.com", suspended: options.suspended ?? false, canonicalPersonId: 1 })]],
      [profiles, [full(profiles, {
        id: 1, userId: 7, accountType: "referrer", workEmailDomain: "acme.com",
        workEmailVerifiedAt: options.workEmailVerifiedAt ?? new Date(), workEmailBouncedAt: options.workEmailBouncedAt ?? null,
        handle: "asia", profileVisibility: "public",
      })]],
      [accountPreferences, [full(accountPreferences, { id: 1, userId: 7, givingCardEnabled: true, givingCardShowOnLink: true, givingCardShowOnLinkedIn: true, givingCardShowBesideName: true })]],
      [referrerFastTrackLinks, [full(referrerFastTrackLinks, { id: 1, referrerId: 7, companyDomain: "acme.com", linkCode: "code7", vanityAlias: "asia", isActive: true })]],
      [companies, [full(companies, { id: 5, slug: "acme", name: "Acme", initials: "AC", industry: "Software", location: "Remote", functions: "[]", blurb: "", status: "listed", sortOrder: 0 })]],
      [companyDomains, [full(companyDomains, { id: 1, companyId: 5, domain: "acme.com", isPrimary: true })]],
    ]);
  };
  const publicPaths = () => [givingCardLinkPath("code7"), givingCardVanityPath("acme", "asia"), givingCardProfilePath("asia")];
  const statuses = async (app: express.Express) => Promise.all(publicPaths().map(async path => (await request(app).get(path)).status));

  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    dbMocks.createPool.mockResolvedValue({});
    dbMocks.drizzle.mockReturnValue(store.db);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("answers 200 on the link, vanity and profile routes for a fresh verified owner (control)", async () => {
    seed();
    expect(await statuses(appForDb())).toEqual([200, 200, 200]);
  });

  it("answers 404 on all three routes for a suspended owner, a suspended canonical person, a stale work email and a bounced work email", async () => {
    for (const options of [
      { suspended: true },
      { personSuspended: true },
      { workEmailVerifiedAt: staleVerifiedAt() },
      { workEmailBouncedAt: new Date() },
    ]) {
      seed(options);
      expect(await statuses(appForDb()), JSON.stringify(options)).toEqual([404, 404, 404]);
    }
  });

  it("keeps the fixed D-393 sandbox referrer's card visible with an old verification date (control)", async () => {
    seed({ email: "referrer@reviewer.skipwait.me", workEmailVerifiedAt: staleVerifiedAt() });
    expect(await statuses(appForDb())).toEqual([200, 200, 200]);
  });
});

describe("giving card request store read (D-675000)", () => {
  const storeFor = (
    settings: GivingCardSettings,
    resolve: (requestId: number, viewerUserId: number) => Promise<number | null> = async (requestId, viewer) => requestId === 1 && viewer === 7 ? 7 : null,
  ) => createGivingCardStore({
    now: () => NOW,
    loadSettings: async () => settings,
    loadCard: async () => CARD,
    resolveRequestReferrer: resolve,
  });

  it("answers the beside-name card only for the viewer's own post-approval request when the referrer opted in", async () => {
    const store = storeFor({ ...GIVING_CARD_DEFAULT_SETTINGS, enabled: true, showBesideName: true });
    expect(await store.requestCard(1, 7)).toEqual({ card: CARD });
    expect(await store.requestCard(1, 8)).toBeNull();
    expect(await store.requestCard(2, 7)).toBeNull();
  });

  it("returns null when the referrer has not opted in beside the name", async () => {
    for (const settings of [
      { ...GIVING_CARD_DEFAULT_SETTINGS, enabled: false, showBesideName: true },
      { ...GIVING_CARD_DEFAULT_SETTINGS, enabled: true, showBesideName: false },
    ]) {
      const store = storeFor(settings);
      expect(await store.requestCard(1, 7)).toBeNull();
    }
  });
});
