import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, type SQL } from "drizzle-orm";
import { getTableName, is } from "drizzle-orm";
import { getTableConfig, MySqlColumn, MySqlDialect, type MySqlTable } from "drizzle-orm/mysql-core";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  canonicalPeople, companies, companyDomains, jobs, profiles, referralRequests, referralRequestPasses,
  referralTransitionEvents, requestShareLinks, requestSharePublications, requestShareQuotas, userBlocks, users,
  verifiedLoginAliases,
} from "../drizzle/schema";
import { REQUEST_SHARE_TTL_MS, type RequestShareCreateResponse } from "../shared/requestSharing";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";
import { createRequestShareStore, RequestShareStoreError, type RequestShareDb } from "./requestShareStore";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";

const BASE = Date.parse("2026-12-05T12:34:56.123Z");
const verifiedAt = new Date("2026-11-01T00:00:00.000Z");
const account = (id: number, canonicalPersonId: number | null, extra: Row = {}): Row =>
  ({ id, canonicalPersonId, suspended: false, email: `account-${id}@example.test`, ...extra });
const person = (id: number, extra: Row = {}): Row =>
  ({ id, suspended: false, reviewReason: null, normalizedVerifiedEmail: null, ...extra });
const alias = (canonicalUserId: number, canonicalPersonId: number, extra: Row = {}): Row =>
  ({ id: canonicalUserId, canonicalUserId, canonicalPersonId, normalizedVerifiedEmail: null, ...extra });
const request = (id: number, extra: Row = {}): Row => ({ id, jobId: 100 + id, jobSeekerId: id === 7 ? 5 : 1,
  status: "pending", waitingForCoverage: false, coverageHeldAt: null, idempotencyKey: `native-request-${id}`,
  createdAt: new Date(BASE), referrerId: null, firstLookReferrerId: null, firstLookUntil: null,
  askRulesVersion: null, ...extra });
const job = (id: number, company: string, extra: Row = {}): Row => ({ id, company,
  title: "Private target", description: "Private referral request routed from a Target Role URL.",
  referralRoleTitle: "Platform engineer", isPrivateReferral: true, targetRoleUrl: "https://private.example/job", ...extra });
const profile = (userId: number, workEmailDomain: string, extra: Row = {}): Row =>
  ({ id: userId, userId, accountType: "referrer", workEmailDomain, workEmailVerifiedAt: verifiedAt, ...extra });
const seed: Seed = [
  [canonicalPeople, [person(10), person(20), person(21), person(30), person(40)]],
  [users, [account(1, 10, { email: "seeker@example.test" }), account(2, 10, { email: "alias@example.test" }),
    account(3, 20, { email: "referrer@example.test" }), account(6, 21, { email: "second@example.test" }),
    account(4, 30, { email: "beta@example.test" }), account(5, 40, { email: "other@example.test" })]],
  [verifiedLoginAliases, [alias(1, 10), alias(2, 10), alias(3, 20), alias(6, 21), alias(4, 30), alias(5, 40)]],
  [profiles, [profile(3, "acme.example"), profile(6, "acme.example"), profile(4, "beta.example")]],
  [companies, [{ id: 71, name: "Acme", status: "listed" }, { id: 72, name: "Beta", status: "listed" }]],
  [companyDomains, [{ id: 1, companyId: 71, domain: "acme.example" }, { id: 2, companyId: 71, domain: "acme-alt.example" },
    { id: 3, companyId: 72, domain: "beta.example" }]],
  [jobs, [job(101, "acme.example"), job(102, "acme.example"), job(103, "acme.example"), job(104, "acme.example"),
    job(105, "acme.example"), job(106, "acme.example"), job(107, "beta.example")]],
  [referralRequests, [request(1), request(2), request(3), request(4), request(5), request(6), request(7)]],
  [referralTransitionEvents, []], [referralRequestPasses, []], [userBlocks, []],
  [requestShareQuotas, []], [requestShareLinks, []], [requestSharePublications, []],
];
function fixture(replacements: Seed = []) {
  const f = createInMemoryDrizzle(seed.map(([table, rows]) => [table,
    replacements.find(([changed]) => changed === table)?.[1] ?? rows] as const));
  const clock = { now: BASE };
  const store = createRequestShareStore(f.db as unknown as RequestShareDb, { clock: () => new Date(clock.now) });
  return { ...f, store, clock };
}
function tokenOf(response: RequestShareCreateResponse) {
  if (response.state !== "created") throw new Error("Expected a newly created generation");
  return response.url.slice("https://skipwait.me/request-share/".length);
}
async function createShare(store: ReturnType<typeof fixture>["store"], requestId = 1, userId = 1) {
  const preview = await store.preview({ userId, requestId });
  const operationId = randomUUID();
  const created = await store.create({ userId, requestId, operationId, publicationDigest: preview.publicationDigest });
  return { preview, operationId, created };
}
const snapshot = (f: ReturnType<typeof fixture>) => ({
  quotas: f.rows(requestShareQuotas), links: f.rows(requestShareLinks), publications: f.rows(requestSharePublications),
});

describe("request share store boundary", () => {
  it("rejects malformed inputs before any transaction", async () => {
    const f = fixture();
    const transaction = vi.spyOn(f.db, "transaction");
    for (const token of ["", "a".repeat(42), "a".repeat(44), `${"A".repeat(42)}B`, "../private-canary"]) {
      await expect(f.store.publicRead({ token })).resolves.toBeNull();
      await expect(f.store.resolve({ token, viewerUserId: 1 })).resolves.toEqual({ shareId: null, response: { state: "not_available" } });
    }
    await expect(f.store.preview({ userId: 0, requestId: 1 })).rejects.toMatchObject({ code: "invalid_input", status: 400 });
    await expect(f.store.metadata({ userId: 1, requestId: 0 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(f.store.revoke({ userId: 1, requestId: 0 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(f.store.create({ userId: 1, requestId: 1, operationId: "NOT-A-UUID", publicationDigest: "a".repeat(64) }))
      .rejects.toMatchObject({ code: "invalid_input", status: 400 });
    await expect(f.store.create({ userId: 1, requestId: 1,
      operationId: "00000000-0000-4000-8000-000000000001", publicationDigest: "A".repeat(64) }))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(f.store.publicRead({ token: "A".repeat(43), viewerUserId: 0 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(f.store.resolve({ token: "A".repeat(43), viewerUserId: 0 })).rejects.toMatchObject({ code: "invalid_input" });
    expect(transaction).not.toHaveBeenCalled();
  });

  it("sanitizes driver failures for every valid path without retaining a cause", async () => {
    const failing = { transaction: async () => { throw new Error("SQL token=private-canary"); } } as unknown as RequestShareDb;
    const store = createRequestShareStore(failing);
    const calls = [
      () => store.create({ userId: 1, requestId: 1, operationId: "00000000-0000-4000-8000-000000000001", publicationDigest: "a".repeat(64) }),
      () => store.preview({ userId: 1, requestId: 1 }),
      () => store.metadata({ userId: 1, requestId: 1 }),
      () => store.revoke({ userId: 1, requestId: 1 }),
      () => store.publicRead({ token: "A".repeat(43), viewerUserId: 1 }),
      () => store.resolve({ token: "A".repeat(43), viewerUserId: 1 }),
    ];
    for (const run of calls) {
      const error = await run().catch((caught: Error) => caught);
      expect(error).toBeInstanceOf(RequestShareStoreError);
      expect(error).toMatchObject({ code: "temporarily_unavailable", status: 503 });
      expect(JSON.stringify(error)).not.toMatch(/SQL|token=|private-canary/);
      expect(String(error)).not.toMatch(/SQL|token=|private-canary/);
      expect(error).not.toHaveProperty("cause");
    }
  });
});

describe("hash-only link lifecycle and exact preview binding", () => {
  it("creates one hash-only generation and a publication receipt bound to the previewed facts", async () => {
    const f = fixture();
    const preview = await f.store.preview({ userId: 1, requestId: 1 });
    expect(preview).toEqual({ companyName: "Acme", roleTitle: "Platform engineer",
      text: "Anyone at Acme who can refer me for Platform engineer? I'm on SkipWait.",
      publicationDigest: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(snapshot(f)).toEqual({ quotas: [], links: [], publications: [] });

    const operationId = randomUUID();
    const response = await f.store.create({ userId: 1, requestId: 1, operationId, publicationDigest: preview.publicationDigest });
    const token = tokenOf(response);
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(response).toMatchObject({ state: "created", companyName: preview.companyName, roleTitle: preview.roleTitle,
      expiresAt: new Date(BASE + REQUEST_SHARE_TTL_MS).toISOString(), text: preview.text });
    const stored = snapshot(f);
    expect(stored.quotas).toHaveLength(1);
    expect(stored.links).toHaveLength(1);
    expect(stored.links[0]).toMatchObject({ tokenHash: createHash("sha256").update(token).digest("hex"),
      activeRequestKey: "share:1", state: "active", canonicalPersonId: 10, requestId: 1, operationId });
    expect(stored.publications).toHaveLength(1);
    expect(stored.publications[0]).toMatchObject({ linkId: stored.links[0]?.id, companyId: 71,
      publicationDigest: preview.publicationDigest });
    expect(JSON.stringify(stored)).not.toContain(token);

    expect(await f.store.metadata({ userId: 1, requestId: 1 })).toEqual({ state: "active",
      expiresAt: response.expiresAt, canCreate: false, publicationCurrent: true });
    expect(await f.store.metadata({ userId: 2, requestId: 1 })).toMatchObject({ state: "active", publicationCurrent: true });
    expect(await f.store.publicRead({ token })).toEqual({ shareId: stored.links[0]?.id,
      publication: { state: "open", companyName: "Acme", roleTitle: "Platform engineer" } });
    expect(await f.store.publicRead({ token, viewerUserId: 3 })).toMatchObject({ publication: { state: "open" } });
    expect(await f.store.publicRead({ token, viewerUserId: 4 })).toMatchObject({ publication: { state: "open" } });
  });

  it("replays a committed operation with the same digest through an alias and refuses a different digest", async () => {
    const f = fixture();
    const first = await createShare(f.store);
    const replay = await f.store.create({ userId: 2, requestId: 1, operationId: first.operationId,
      publicationDigest: first.preview.publicationDigest });
    expect(replay).toEqual({ state: "already_created", expiresAt: first.created.expiresAt });
    await f.db.update(jobs).set({ referralRoleTitle: "Data engineer" }).where(eq(jobs.id, 102));
    const otherDigest = (await f.store.preview({ userId: 1, requestId: 2 })).publicationDigest;
    expect(otherDigest).not.toBe(first.preview.publicationDigest);
    await expect(f.store.create({ userId: 1, requestId: 1, operationId: first.operationId,
      publicationDigest: otherDigest })).rejects.toMatchObject({ code: "invalid_input", status: 400 });
    await expect(f.store.create({ userId: 1, requestId: 2, operationId: first.operationId,
      publicationDigest: otherDigest })).rejects.toMatchObject({ code: "invalid_input" });
    expect(snapshot(f).links).toHaveLength(1);
    await expect(f.store.create({ userId: 1, requestId: 1, operationId: randomUUID(),
      publicationDigest: first.preview.publicationDigest })).rejects.toMatchObject({ code: "link_active", status: 409 });
    expect(snapshot(f).links).toHaveLength(1);
  });

  it("answers preview_changed without a link, publication row or cap slot when the facts changed after preview", async () => {
    const f = fixture();
    const preview = await f.store.preview({ userId: 1, requestId: 1 });
    await f.db.update(jobs).set({ referralRoleTitle: "Senior platform engineer" }).where(eq(jobs.id, 101));
    const operationId = randomUUID();
    await expect(f.store.create({ userId: 1, requestId: 1, operationId,
      publicationDigest: preview.publicationDigest })).rejects.toMatchObject({ code: "preview_changed", status: 409 });
    expect(snapshot(f)).toEqual({ quotas: [], links: [], publications: [] });

    for (let requestId = 2; requestId <= 5; requestId += 1) await createShare(f.store, requestId);
    const fresh = await f.store.preview({ userId: 1, requestId: 1 });
    expect(fresh.publicationDigest).not.toBe(preview.publicationDigest);
    expect((await f.store.create({ userId: 1, requestId: 1, operationId, publicationDigest: fresh.publicationDigest })).state).toBe("created");
    await expect(createShare(f.store, 6)).rejects.toMatchObject({ code: "weekly_link_cap", status: 429 });
  });

  it("retains the publication receipt on revoke and expiry while closing every public read", async () => {
    const f = fixture();
    const { created, operationId } = await createShare(f.store);
    const token = tokenOf(created);
    expect(await f.store.revoke({ userId: 1, requestId: 1 })).toEqual({ revoked: true });
    expect(await f.store.revoke({ userId: 1, requestId: 1 })).toEqual({ revoked: false });
    expect(await f.store.publicRead({ token })).toBeNull();
    expect(await f.store.metadata({ userId: 1, requestId: 1 })).toEqual({ state: "revoked", expiresAt: created.expiresAt, canCreate: true });
    expect(snapshot(f).links[0]).toMatchObject({ state: "revoked", activeRequestKey: null });
    expect(snapshot(f).publications).toHaveLength(1);
    await expect(f.store.create({ userId: 1, requestId: 1, operationId,
      publicationDigest: (await f.store.preview({ userId: 1, requestId: 1 })).publicationDigest }))
      .rejects.toMatchObject({ code: "not_shareable", status: 409 });

    const second = fixture();
    const next = await createShare(second.store);
    const nextToken = tokenOf(next.created);
    second.clock.now = Date.parse(next.created.expiresAt) - 1;
    expect(await second.store.publicRead({ token: nextToken })).not.toBeNull();
    second.clock.now = Date.parse(next.created.expiresAt);
    expect(await second.store.publicRead({ token: nextToken })).toBeNull();
    expect(await second.store.metadata({ userId: 1, requestId: 1 }))
      .toEqual({ state: "expired", expiresAt: next.created.expiresAt, canCreate: true });
    expect(await second.store.publicRead({ token: nextToken })).toBeNull();
    expect(snapshot(second).links).toHaveLength(1);
  });

  it("allows at most five generations per canonical person per rolling seven days across aliases", async () => {
    const f = fixture();
    for (let requestId = 1; requestId <= 5; requestId += 1) await createShare(f.store, requestId, requestId % 2 ? 1 : 2);
    const sixth = f.store.preview({ userId: 1, requestId: 6 }).then(preview => f.store.create({ userId: 1, requestId: 6,
      operationId: randomUUID(), publicationDigest: preview.publicationDigest }));
    await expect(sixth).rejects.toMatchObject({ code: "weekly_link_cap", status: 429,
      response: { error: "weekly_link_cap", nextSlotAt: new Date(BASE + REQUEST_SHARE_TTL_MS).toISOString() } });
    expect(snapshot(f).links).toHaveLength(5);
    expect(snapshot(f).quotas).toHaveLength(1);
    // Another canonical person has a separate quota.
    expect((await createShare(f.store, 7, 5)).created.state).toBe("created");
    f.clock.now = BASE + REQUEST_SHARE_TTL_MS - 1;
    await expect(f.store.create({ userId: 1, requestId: 6, operationId: randomUUID(),
      publicationDigest: (await f.store.preview({ userId: 1, requestId: 6 })).publicationDigest }))
      .rejects.toMatchObject({ code: "weekly_link_cap" });
    f.clock.now = BASE + REQUEST_SHARE_TTL_MS;
    const seventh = await f.store.preview({ userId: 1, requestId: 6 });
    expect((await f.store.create({ userId: 1, requestId: 6, operationId: randomUUID(),
      publicationDigest: seventh.publicationDigest })).state).toBe("created");
  });

  it("closes a live page and marks publicationCurrent false after a company rename or role change", async () => {
    const f = fixture();
    const { created } = await createShare(f.store);
    const token = tokenOf(created);
    await f.db.update(companies).set({ name: "Acme Renamed" }).where(eq(companies.id, 71));
    expect(await f.store.publicRead({ token })).toBeNull();
    expect(await f.store.metadata({ userId: 1, requestId: 1 })).toMatchObject({ state: "active", publicationCurrent: false });
    expect((await f.store.revoke({ userId: 1, requestId: 1 })).revoked).toBe(true);
    await f.db.update(companies).set({ name: "Acme" }).where(eq(companies.id, 71));
    await f.db.update(jobs).set({ referralRoleTitle: "Senior platform engineer" }).where(eq(jobs.id, 101));
    expect(await f.store.publicRead({ token })).toBeNull();
    expect(await f.store.metadata({ userId: 1, requestId: 1 })).toMatchObject({ state: "revoked" });

    const moved = fixture();
    const live = await createShare(moved.store);
    const liveToken = tokenOf(live.created);
    await moved.db.update(companyDomains).set({ companyId: 72 }).where(eq(companyDomains.domain, "acme.example"));
    expect(await moved.store.publicRead({ token: liveToken })).toBeNull();
    expect(await moved.store.metadata({ userId: 1, requestId: 1 })).toMatchObject({ state: "active", publicationCurrent: false });
  });

  it("denies non-owners neutrally and never transfers a link after an ownership change", async () => {
    const f = fixture();
    const { created } = await createShare(f.store);
    const token = tokenOf(created);
    for (const call of [
      () => f.store.preview({ userId: 5, requestId: 1 }),
      () => f.store.metadata({ userId: 5, requestId: 1 }),
      () => f.store.revoke({ userId: 5, requestId: 1 }),
      () => f.store.create({ userId: 5, requestId: 1, operationId: randomUUID(), publicationDigest: "a".repeat(64) }),
    ]) await expect(call()).rejects.toMatchObject({ code: "not_available", status: 404 });
    await f.db.update(referralRequests).set({ jobSeekerId: 5 }).where(eq(referralRequests.id, 1));
    expect(await f.store.publicRead({ token })).toBeNull();
    for (const userId of [1, 5]) {
      await expect(f.store.metadata({ userId, requestId: 1 })).rejects.toMatchObject({ code: "not_available" });
    }
  });

  it("fails closed without creating quota receipts for missing identity, review and suspension", async () => {
    const missing = fixture([[users, [account(1, null), account(2, 10), account(3, 20), account(6, 21),
      account(4, 30), account(5, 40)]]]);
    await expect(missing.store.preview({ userId: 1, requestId: 1 })).rejects.toMatchObject({ code: "temporarily_unavailable" });
    expect(snapshot(missing).quotas).toEqual([]);
    const review = fixture([[canonicalPeople, [person(10, { reviewReason: "operator review" }), person(20), person(21), person(30), person(40)]]]);
    await expect(review.store.create({ userId: 1, requestId: 1, operationId: randomUUID(),
      publicationDigest: "a".repeat(64) })).rejects.toMatchObject({ code: "temporarily_unavailable" });
    expect(snapshot(review).quotas).toEqual([]);
    const suspended = fixture([[users, [account(1, 10), account(2, 10, { suspended: true }), account(3, 20),
      account(6, 21), account(4, 30), account(5, 40)]]]);
    await expect(suspended.store.preview({ userId: 1, requestId: 1 })).rejects.toMatchObject({ code: "not_available" });
  });

  it("keeps a blocked supplied viewer out of public reads while leaving anonymous reads open", async () => {
    const f = fixture();
    const { created } = await createShare(f.store);
    const token = tokenOf(created);
    await f.db.insert(userBlocks).values({ id: 1, blockerUserId: 1, blockedUserId: 3 });
    expect(await f.store.publicRead({ token, viewerUserId: 3 })).toBeNull();
    expect(await f.store.publicRead({ token })).not.toBeNull();
  });
});

describe("authorized resolve states without delivery or side effects", () => {
  const resolveSeed = (requestPatch: Row = {}, events: Row[] = [], passes: Row[] = []): Seed => [
    [referralRequests, [request(1, requestPatch), request(2), request(3), request(4), request(5), request(6), request(7)]],
    [referralTransitionEvents, events], [referralRequestPasses, passes],
  ];
  async function resolveFixture(replacements: Seed = []) {
    const f = fixture(replacements);
    const { created } = await createShare(f.store);
    return { f, token: tokenOf(created) };
  }

  it("gives a same-company verified employee the local queue target for an accessible request", async () => {
    const { f, token } = await resolveFixture();
    const outcome = await f.store.resolve({ token, viewerUserId: 3 });
    expect(outcome.response).toEqual({ state: "review", nextHref: "/queue?request=1" });
    expect(outcome.shareId).toEqual(expect.any(Number));
    expect(await f.store.resolve({ token, viewerUserId: 4 }))
      .toMatchObject({ response: { state: "not_available" } });
    expect(await f.store.resolve({ token, viewerUserId: 2 }))
      .toMatchObject({ response: { state: "not_available" } });
    expect(await f.store.resolve({ token, viewerUserId: 6 }))
      .toMatchObject({ response: { state: "review" } });
  });

  it.each([
    ["waiting", { waitingForCoverage: true }, [], "waiting"],
    ["held", { waitingForCoverage: true, coverageHeldAt: new Date(BASE) }, [], "held"],
    ["awaiting reconfirm by age", { waitingForCoverage: true, createdAt: new Date(BASE - 31 * 86_400_000) }, [], "awaiting_reconfirm"],
    ["awaiting reconfirm by event", { waitingForCoverage: true }, [{ id: 1, referralRequestId: 1, action: "reconfirm_requested" }], "awaiting_reconfirm"],
  ] as Array<[string, Row, Row[], string]>)("reports %s without delivering or reserving for the viewer", async (_label, requestPatch, events, expected) => {
    const f = fixture(resolveSeed(requestPatch, events));
    const { created } = await createShare(f.store);
    const before = snapshot(f);
    expect(await f.store.resolve({ token: tokenOf(created), viewerUserId: 3 }))
      .toMatchObject({ response: { state: expected } });
    expect(snapshot(f)).toEqual(before);
  });

  it("preserves first-look, rules-poster, assignment and prior-pass guards as waiting", async () => {
    const future = new Date(BASE + 86_400_000);
    const firstLook = fixture(resolveSeed({ firstLookReferrerId: 3, firstLookUntil: future }));
    const firstToken = tokenOf((await createShare(firstLook.store)).created);
    expect(await firstLook.store.resolve({ token: firstToken, viewerUserId: 3 }))
      .toMatchObject({ response: { state: "review" } });
    expect(await firstLook.store.resolve({ token: firstToken, viewerUserId: 6 }))
      .toMatchObject({ response: { state: "waiting" } });

    const rules = fixture(resolveSeed({ firstLookReferrerId: 3, firstLookUntil: new Date(BASE - 1), askRulesVersion: "rules-v1" }));
    const rulesToken = tokenOf((await createShare(rules.store)).created);
    expect(await rules.store.resolve({ token: rulesToken, viewerUserId: 6 }))
      .toMatchObject({ response: { state: "waiting" } });
    expect(await rules.store.resolve({ token: rulesToken, viewerUserId: 3 }))
      .toMatchObject({ response: { state: "review" } });

    const assigned = fixture(resolveSeed({ referrerId: 3 }));
    const assignedToken = tokenOf((await createShare(assigned.store)).created);
    expect(await assigned.store.resolve({ token: assignedToken, viewerUserId: 6 }))
      .toMatchObject({ response: { state: "waiting" } });
    expect(await assigned.store.resolve({ token: assignedToken, viewerUserId: 3 }))
      .toMatchObject({ response: { state: "review" } });

    const passed = fixture(resolveSeed({}, [], [{ id: 1, referralRequestId: 1, referrerId: 3 }]));
    const passedToken = tokenOf((await createShare(passed.store)).created);
    expect(await passed.store.resolve({ token: passedToken, viewerUserId: 3 }))
      .toMatchObject({ response: { state: "waiting" } });
  });

  it("rechecks publication changes before granting review", async () => {
    const f = fixture();
    const { created } = await createShare(f.store);
    const token = tokenOf(created);
    await f.db.update(companies).set({ name: "Acme Renamed" }).where(eq(companies.id, 71));
    expect(await f.store.resolve({ token, viewerUserId: 3 }))
      .toEqual({ shareId: expect.any(Number), response: { state: "not_available" } });
  });

  it("keeps a sandbox share reachable by the demo referrer only", async () => {
    const sandboxUsers = [account(1, 10, { email: SANDBOX_SEEKER_EMAIL }), account(2, 10, { email: "alias@example.test" }),
      account(3, 20, { email: SANDBOX_REFERRER_EMAIL }), account(6, 21, { email: "second@example.test" }),
      account(4, 30, { email: "beta@example.test" }), account(5, 40, { email: "other@example.test" })];
    const f = fixture([[users, sandboxUsers]]);
    const { created } = await createShare(f.store);
    const token = tokenOf(created);
    expect(await f.store.resolve({ token, viewerUserId: 3 }))
      .toMatchObject({ response: { state: "review" } });
    expect(await f.store.resolve({ token, viewerUserId: 6 }))
      .toMatchObject({ response: { state: "not_available" } });
  });
});

describe("D-494: resolve refuses a stale or bounced work email", () => {
  const DAY_MS = 86_400_000;
  const seedProfiles = (viewer: Row) => [[profiles, [profile(3, "acme.example", viewer),
    profile(6, "acme.example", { workEmailVerifiedAt: new Date(BASE - 10 * DAY_MS) }),
    profile(4, "beta.example", { workEmailVerifiedAt: new Date(BASE - 10 * DAY_MS) })]]] as Seed;

  it("answers not_available for a viewer whose work email was verified 31+ days ago, and review for a fresh one", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    try {
      const f = fixture(seedProfiles({ workEmailVerifiedAt: new Date(BASE - 31 * DAY_MS), workEmailBouncedAt: null }));
      const { created } = await createShare(f.store);
      const token = tokenOf(created);
      expect(await f.store.resolve({ token, viewerUserId: 3 }))
        .toMatchObject({ shareId: expect.any(Number), response: { state: "not_available" } });
      expect(await f.store.resolve({ token, viewerUserId: 6 }))
        .toMatchObject({ response: { state: "review", nextHref: "/queue?request=1" } });
    } finally { vi.unstubAllEnvs(); }
  });

  it("answers not_available for a bounced viewer even with a recent verification", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    try {
      const f = fixture(seedProfiles({ workEmailVerifiedAt: new Date(BASE - DAY_MS), workEmailBouncedAt: new Date(BASE - 1_000) }));
      const { created } = await createShare(f.store);
      const token = tokenOf(created);
      expect(await f.store.resolve({ token, viewerUserId: 3 }))
        .toMatchObject({ shareId: expect.any(Number), response: { state: "not_available" } });
      expect(await f.store.resolve({ token, viewerUserId: 6 }))
        .toMatchObject({ response: { state: "review" } });
    } finally { vi.unstubAllEnvs(); }
  });
});

describe("request-sharing models and readiness match immutable migrations 0134 and 0160", () => {
  const statements = [readFileSync(new URL("../drizzle/deploy/0134_request_sharing.sql", import.meta.url), "utf8"),
    readFileSync(new URL("../drizzle/deploy/0160_request_share_publications.sql", import.meta.url), "utf8")].join(";");
  const dialect = new MySqlDialect();
  const normalize = (text: string) => text.split(/('(?:''|[^'])*')/g).map((part, index) => index % 2
    ? part : part.replaceAll("`", "").replace(/\s+/g, "").toLowerCase()).join("");
  function clauses(statement: string): string[] {
    const start = statement.indexOf("("), end = statement.lastIndexOf(")");
    if (start < 0 || end <= start) throw new Error("Missing table declaration");
    const body = statement.slice(start + 1, end), result: string[] = [];
    let depth = 0, quoted = false, offset = 0;
    for (let position = 0; position < body.length; position += 1) {
      const character = body[position];
      if (character === "'") {
        if (quoted && body[position + 1] === "'") { position += 1; continue; }
        quoted = !quoted;
      } else if (!quoted) {
        if (character === "(") depth += 1;
        if (character === ")") depth -= 1;
        if (character === "," && depth === 0) { result.push(body.slice(offset, position).trim()); offset = position + 1; }
      }
    }
    if (depth !== 0 || quoted) throw new Error("Unbalanced table declaration");
    return [...result, body.slice(offset).trim()];
  }
  function migrated(table: string): string[] {
    const statement = statements.split(";").find(text => text.trimStart().startsWith(`CREATE TABLE IF NOT EXISTS ${table} (`));
    if (!statement) throw new Error(`Missing migration table: ${table}`);
    return clauses(statement);
  }
  const models = [["requestShareQuotas", requestShareQuotas], ["requestShareLinks", requestShareLinks],
    ["requestSharePublications", requestSharePublications]] as const;
  const migratedColumns = (table: string) => migrated(table).filter(clause => /^\w+ (?:INT|CHAR|VARCHAR|ENUM|DATETIME)\b/.test(clause));
  function columnDeclaration(column: MySqlColumn): string {
    const increment = "autoIncrement" in column && column.autoIncrement === true;
    return `${column.name} ${column.getSQLType()} ${column.notNull ? "NOT NULL" : "NULL"}${increment ? " AUTO_INCREMENT" : ""}`;
  }
  function primaryColumns(table: MySqlTable): string[][] {
    const config = getTableConfig(table);
    return [...config.columns.filter(column => column.primary).map(column => [column.name]),
      ...config.primaryKeys.map(key => key.columns.map(column => column.name))];
  }
  function indexColumns(columns: readonly (MySqlColumn | SQL)[]): string[] {
    return columns.map(column => {
      if (!is(column, MySqlColumn)) throw new Error("Unexpected expression index");
      return column.name;
    });
  }

  it.each(models)("%s has exact columns, independent keys, restrictive FKs and checks", (name, table) => {
    expect(table, "missing sharing model").toBeDefined();
    const config = getTableConfig(table), expected = migrated(name);
    expect(config.name).toBe(name);
    expect(config.columns.map(column => normalize(columnDeclaration(column)))).toEqual(migratedColumns(name).map(normalize));
    expect(primaryColumns(table).map(columns => normalize(`PRIMARY KEY (${columns.join(",")})`)))
      .toEqual(expected.filter(clause => clause.startsWith("PRIMARY KEY")).map(normalize));
    expect(config.indexes.map(index => normalize(`${index.config.unique ? "UNIQUE " : ""}KEY ${index.config.name} (${indexColumns(index.config.columns).join(",")})`)).sort())
      .toEqual(expected.filter(clause => /^(UNIQUE )?KEY /.test(clause)).map(normalize).sort());
    expect(config.uniqueConstraints).toEqual([]);
    expect(config.foreignKeys.map(key => {
      const reference = key.reference();
      expect(key.onDelete).toBe("restrict");
      expect(key.onUpdate).toBe("restrict");
      return normalize(`CONSTRAINT ${key.getName()} FOREIGN KEY (${reference.columns.map(column => column.name).join(",")}) REFERENCES ${getTableName(reference.foreignTable)} (${reference.foreignColumns.map(column => column.name).join(",")}) ON DELETE RESTRICT ON UPDATE RESTRICT`);
    }).sort()).toEqual(expected.filter(clause => clause.includes(" FOREIGN KEY ")).map(normalize).sort());
    expect(config.checks.map(check => normalize(`CONSTRAINT ${check.name} CHECK (${dialect.sqlToQuery(check.value).sql})`)).sort())
      .toEqual(expected.filter(clause => clause.includes(" CHECK (")).map(normalize).sort());
    for (const column of config.columns) {
      expect(column.hasDefault).toBe(name === "requestShareLinks" && column.name === "id");
      expect([column.default, column.defaultFn, column.onUpdateFn, column.generated]).toEqual([undefined, undefined, undefined, undefined]);
    }
    const declaration = DESIRED_TABLES.find(item => item.table === name);
    expect(declaration, "missing SELECT-only declaration").toBeDefined();
    expect(clauses(declaration?.createSql ?? "").map(normalize)).toEqual(expected.map(normalize));
    expect(DESIRED_COLUMNS.filter(item => item.table === name).map(item => normalize(`${item.column} ${item.definition}`)))
      .toEqual(migratedColumns(name).map(normalize));
    expect(DESIRED_INDEXES.filter(item => item.table === name).map(item => ({ name: item.name,
      columns: item.columns.replaceAll("`", "").split(","), unique: !item.nonUnique })))
      .toEqual([{ name: "PRIMARY", columns: primaryColumns(table)[0], unique: true },
        ...config.indexes.map(index => ({ name: index.config.name, columns: indexColumns(index.config.columns), unique: index.config.unique }))]);
    expect(DESIRED_FOREIGN_KEYS.filter(item => item.table === name)).toEqual(config.foreignKeys.map(key => {
      const reference = key.reference();
      return { table: name, column: reference.columns[0]?.name, referencedTable: getTableName(reference.foreignTable), referencedColumn: reference.foreignColumns[0]?.name };
    }));
  });

  it("keeps dates UTC millisecond-precise with explicit app-clock values", () => {
    const instant = new Date("2026-12-05T23:59:59.123Z");
    for (const [, table] of models) {
      for (const column of getTableConfig(table).columns.filter(column => column.getSQLType() === "datetime(3)")) {
        expect(column.mapToDriverValue(instant)).toBe("2026-12-05 23:59:59.123");
        expect(column.mapFromDriverValue("2026-12-05 23:59:59.123")).toEqual(instant);
      }
    }
    expectTypeOf<typeof requestShareLinks.$inferSelect.state>().toEqualTypeOf<"active" | "revoked" | "expired">();
    expectTypeOf<typeof requestShareLinks.$inferSelect.revokedAt>().toEqualTypeOf<Date | null>();
    expectTypeOf<typeof requestShareLinks.$inferSelect.activeRequestKey>().toEqualTypeOf<string | null>();
    expectTypeOf<typeof requestSharePublications.$inferSelect.publicationDigest>().toEqualTypeOf<string>();
  });
});
