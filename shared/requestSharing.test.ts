import { describe, expect, it } from "vitest";
import {
  REQUEST_SHARING_ENABLED,
  REQUEST_SHARE_TOKEN_BYTES,
  REQUEST_SHARE_WEEKLY_CAP,
  REQUEST_SHARE_TTL_MS,
  prepareRequestShare,
  requestShareCreateInputSchema,
  requestShareCreateResponseSchema,
  requestShareErrorSchema,
  requestShareOwnerMetadataSchema,
  requestSharePublicSchema,
  requestSharePublicationSchema,
  requestShareResolveInputSchema,
  requestShareResolveResponseSchema,
  requestShareRevokeInputSchema,
  requestShareRevokeResponseSchema,
  requestShareTokenSchema,
  requestShareUtcTimestampSchema,
} from "./requestSharing";

const token = Buffer.alloc(32, 17).toString("base64url");
const operationId = "f31f8692-9be2-4a12-b130-d714c62fe798";
const expiresAt = "2026-12-08T12:00:00.000Z";
const facts = { companyName: "Example Labs", roleTitle: "Platform Engineer" };
const publication = {
  companyName: facts.companyName,
  status: "pending" as const,
  visibility: "waiting" as const,
  kind: "company_request" as const,
  role: { source: "catalog" as const, title: facts.roleTitle },
};
const created = {
  state: "created" as const,
  url: `https://skipwait.me/request-share/${token}`,
  expiresAt,
  ...facts,
  text: "Anyone at Example Labs who can refer me for Platform Engineer? I'm on SkipWait.",
};

const roundTrip = <T>(value: T): T => JSON.parse(JSON.stringify(value));

describe("request sharing publication", () => {
  it("keeps the independently released creation boundary disabled", () => {
    expect(REQUEST_SHARING_ENABLED).toBe(false);
  });

  it.each([false, true])("refuses the former isPrivate:%s shape with or without the native kind", isPrivate => {
    const legacy = {
      companyName: publication.companyName,
      status: publication.status,
      visibility: publication.visibility,
      isPrivate,
      role: publication.role,
    };
    expect(requestSharePublicationSchema.safeParse(legacy).success).toBe(false);
    expect(requestSharePublicationSchema.safeParse({ ...publication, isPrivate }).success).toBe(false);
  });

  it.each(["public_job", "private_job", "custom_request", "legacy_request", "job", "", null, undefined])(
    "refuses a missing or unsupported publication kind: %j", kind => {
      expect(requestSharePublicationSchema.safeParse({ ...publication, kind }).success).toBe(false);
    },
  );

  it.each(["waiting", "visible"] as const)("prepares an existing %s request without private fields", visibility => {
    const input = { ...publication, visibility };
    expect(requestSharePublicationSchema.parse(roundTrip(input))).toEqual(input);
    expect(prepareRequestShare(input)).toEqual({ ...facts, text: created.text });
  });

  it.each(["catalog", "presentation"] as const)("accepts a trusted %s title", source => {
    const input = { ...publication, role: { source, title: "R&D Engineer — 東京" } };
    expect(requestSharePublicationSchema.parse(roundTrip(input)).role).toEqual(input.role);
    expect(prepareRequestShare({ ...publication, role: { source, title: "R&D Engineer — 東京" } }).roleTitle)
      .toBe("R&D Engineer — 東京");
  });

  it("uses the explicit fallback when no trustworthy role title exists", () => {
    expect(prepareRequestShare({ ...publication, role: { source: "missing" } })).toEqual({
      companyName: facts.companyName,
      roleTitle: "an open role",
      text: "Anyone at Example Labs who can refer me for an open role? I'm on SkipWait.",
    });
  });

  it.each([
    { isPrivate: true },
    { status: "approved" },
    { status: "withdrawn" },
    { visibility: "unknown" },
    { role: { source: "url", title: facts.roleTitle } },
    { role: { source: "private", title: facts.roleTitle } },
    { role: { source: "missing", title: "A guessed title" } },
    { candidateName: "Private identity" },
    { note: "Private note" },
    { jobUrl: "https://example.test/private-job" },
  ])("refuses unpublished or untrusted publication inputs: %j", patch => {
    expect(requestSharePublicationSchema.safeParse({ ...publication, ...patch }).success).toBe(false);
  });

  it.each(["title", "job", "requestId", "jobId", "idempotencyKey", "isPrivateReferral", "reasons", "files", "canonicalPersonId"])(
    "rejects raw %s data instead of stripping it into a minimal projection", field => {
      const input = { ...publication, [field]: "private canary" };
      expect(requestSharePublicationSchema.safeParse(input).success).toBe(false);
      expect(() => prepareRequestShare(input)).toThrow();
    },
  );

  it.each([
    "", "   ", " Leading", "Trailing ", "x".repeat(201), "<b>Engineer</b>",
    "Engineer\nPrivate name", "Engineer\u0000", "Engineer\u007f", "Engineer\u202e", "Engineer\u200b",
    "https://example.test/job", "www.example.test/job", "mailto:person@example.test", "person@example.test",
  ])("rejects unsafe company/role labels without sanitizing them into publishable text: %j", label => {
    expect(requestSharePublicationSchema.safeParse({ ...publication, companyName: label }).success).toBe(false);
    expect(requestSharePublicationSchema.safeParse({ ...publication, role: { source: "catalog", title: label } }).success).toBe(false);
    expect(() => prepareRequestShare({ ...publication, companyName: label })).toThrow();
  });
});

describe("share management wire contracts", () => {
  it("accepts exactly one canonical UUID operation receipt", () => {
    expect(requestShareCreateInputSchema.parse(roundTrip({ operationId }))).toEqual({ operationId });
    for (const value of [{}, { operationId: "bad" }, { operationId: `${operationId}\n` }, { operationId: operationId.toUpperCase() }, { operationId, token }, { operationId, requestId: 1 }, { operationId, kind: "company_request" }, { operationId, ...publication }]) {
      expect(requestShareCreateInputSchema.safeParse(value).success).toBe(false);
    }
  });

  it("validates the 32-byte canonical unpadded base64url token", () => {
    expect(token).toHaveLength(43);
    expect(REQUEST_SHARE_TOKEN_BYTES).toBe(32);
    expect(requestShareTokenSchema.parse(token)).toBe(token);
    for (const value of ["A".repeat(42), "A".repeat(44), `${token}\n`, `${token}=`, `${"A".repeat(42)}B`, `${"A".repeat(42)}/`]) {
      expect(requestShareTokenSchema.safeParse(value).success).toBe(false);
    }
  });

  it("round-trips one-time create and secret-free replay responses", () => {
    expect(requestShareCreateResponseSchema.parse(roundTrip(created))).toEqual(created);
    expect(requestShareCreateResponseSchema.parse({ state: "already_created", expiresAt }))
      .toEqual({ state: "already_created", expiresAt });
    expect(requestShareCreateResponseSchema.safeParse({ state: "already_created", expiresAt, url: created.url }).success).toBe(false);
    expect(requestShareCreateResponseSchema.safeParse({ ...created, candidateName: "Private" }).success).toBe(false);
    expect(requestShareCreateResponseSchema.safeParse({ ...created, text: "A different promise" }).success).toBe(false);
  });

  it.each([
    `http://skipwait.me/request-share/${token}`,
    `https://skipwait.me.evil.test/request-share/${token}`,
    `https://skipwait.me@evil.test/request-share/${token}`,
    `https://user@skipwait.me/request-share/${token}`,
    `https://skipwait.me:443/request-share/${token}`,
    `https://skipwait.me/request-share/${token}?request=12`,
    `https://skipwait.me/request-share/${token}#private`,
    `https://skipwait.me/request-share/${token}/`,
    "/queue?request=12", "javascript:alert(1)", `https://skipwait.me/request-share/${token}\n`,
  ])("refuses an unsafe or noncanonical outbound URL: %s", url => {
    expect(requestShareCreateResponseSchema.safeParse({ ...created, url }).success).toBe(false);
  });

  it("keeps owner metadata secret-free with coherent state hints", () => {
    for (const value of [
      { state: "none", expiresAt: null, canCreate: true },
      { state: "none", expiresAt: null, canCreate: false },
      { state: "active", expiresAt, canCreate: false },
      { state: "revoked", expiresAt, canCreate: true },
      { state: "expired", expiresAt, canCreate: false },
    ]) expect(requestShareOwnerMetadataSchema.parse(roundTrip(value))).toEqual(value);
    for (const value of [
      { state: "none", expiresAt, canCreate: true },
      { state: "active", expiresAt: null, canCreate: false },
      { state: "active", expiresAt, canCreate: true },
      { state: "active", expiresAt, canCreate: false, url: created.url },
      { state: "active", expiresAt, canCreate: false, tokenHash: "a".repeat(64) },
    ]) expect(requestShareOwnerMetadataSchema.safeParse(value).success).toBe(false);
  });

  it("requires strict empty revoke/resolve inputs and an explicit idempotent revoke result", () => {
    for (const schema of [requestShareRevokeInputSchema, requestShareResolveInputSchema]) {
      expect(schema.parse({})).toEqual({});
      expect(schema.safeParse({ userId: 1 }).success).toBe(false);
      expect(schema.safeParse(null).success).toBe(false);
    }
    expect(requestShareRevokeResponseSchema.parse({ revoked: true })).toEqual({ revoked: true });
    expect(requestShareRevokeResponseSchema.parse({ revoked: false })).toEqual({ revoked: false });
    expect(requestShareRevokeResponseSchema.safeParse({ revoked: true, url: created.url }).success).toBe(false);
  });

  it("requires exact real UTC millisecond timestamps, including leap-day validation", () => {
    expect(requestShareUtcTimestampSchema.parse("2028-02-29T12:30:00.001Z")).toBe("2028-02-29T12:30:00.001Z");
    for (const value of ["2026-02-29T12:00:00.000Z", "2026-12-32T12:00:00.000Z", "2026-12-08T24:00:00.000Z", "2026-12-08T12:00:00Z", "2026-12-08T12:00:00.000+00:00", "yesterday"]) {
      expect(requestShareUtcTimestampSchema.safeParse(value).success).toBe(false);
      expect(requestShareCreateResponseSchema.safeParse({ ...created, expiresAt: value }).success).toBe(false);
    }
  });

  it("keeps cap recovery typed without exposing balances or token-existence details", () => {
    expect(REQUEST_SHARE_WEEKLY_CAP).toBe(5);
    expect(REQUEST_SHARE_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(requestShareErrorSchema.parse({ error: "weekly_link_cap", nextSlotAt: expiresAt }))
      .toEqual({ error: "weekly_link_cap", nextSlotAt: expiresAt });
    expect(requestShareErrorSchema.safeParse({ error: "weekly_link_cap" }).success).toBe(false);
    expect(requestShareErrorSchema.safeParse({ error: "not_available", requestId: 12 }).success).toBe(false);
    expect(requestShareErrorSchema.safeParse({ error: "link_active", token }).success).toBe(false);
  });
});

describe("public and authorized continuation projections", () => {
  it("publishes only company and safe role, never the request's private target", () => {
    expect(requestSharePublicSchema.parse(roundTrip({ state: "open", ...facts }))).toEqual({ state: "open", ...facts });
    for (const privateField of ["requestId", "requesterId", "referrerId", "note", "files", "jobUrl", "location", "count", "isEligible", "tokenHash", "nextHref", "kind", "isPrivate", "isPrivateReferral", "role", "status", "visibility"]) {
      expect(requestSharePublicSchema.safeParse({ state: "open", ...facts, [privateField]: "private" }).success).toBe(false);
    }
    expect(requestSharePublicSchema.safeParse({ state: "closed", ...facts }).success).toBe(false);
  });

  it("carries the queue target only on a private authorized review result", () => {
    const review = { state: "review", nextHref: "/queue?request=2147483647" };
    expect(requestShareResolveResponseSchema.parse(roundTrip(review))).toEqual(review);
    for (const state of ["waiting", "awaiting_reconfirm", "held", "not_available"]) {
      expect(requestShareResolveResponseSchema.parse({ state })).toEqual({ state });
      expect(requestShareResolveResponseSchema.safeParse({ state, nextHref: "/queue?request=12" }).success).toBe(false);
    }
  });

  it.each([
    "/queue?request=0", "/queue?request=-1", "/queue?request=01", "/queue?request=1.5",
    "/queue?request=2147483648", "/queue?request=1&token=secret", "/queue?request=1#secret", "/queue?request=12\n",
    "/queue?request=%31", "/queue?request=1e2", "/queue?request=1/", "//evil.test/queue?request=1",
    "https://skipwait.me/queue?request=1", "/sign-in?next=/queue?request=1",
  ])("rejects a noncanonical or external review target: %s", nextHref => {
    expect(requestShareResolveResponseSchema.safeParse({ state: "review", nextHref }).success).toBe(false);
  });
});
