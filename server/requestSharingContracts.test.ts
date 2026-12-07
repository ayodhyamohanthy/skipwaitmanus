import { describe, expect, it } from "vitest";
import {
  REQUEST_SHARE_TTL_MS,
  prepareRequestShare,
  requestShareActiveRequestKey,
  requestShareActivitySchema,
  requestShareCreateResponseSchema,
  requestSharePreparedPostSchema,
  requestSharePublicationSchema,
  requestSharePublicSchema,
  requestShareQuotaSchema,
  requestShareStoredLinkSchema,
} from "../shared/requestSharing";

const createdAt = "2026-12-01T12:00:00.000Z";
const expiresAt = "2026-12-08T12:00:00.000Z";
const revokedAt = "2026-12-02T12:00:00.000Z";
const active = {
  id: 41,
  requestId: 19,
  canonicalPersonId: 7,
  operationId: "f31f8692-9be2-4a12-b130-d714c62fe798",
  tokenHash: "a".repeat(64),
  activeRequestKey: "share:19",
  state: "active" as const,
  createdAt,
  expiresAt,
  revokedAt: null,
};

describe("server consumer publication projections", () => {
  const projection = {
    kind: "company_request",
    companyName: "Example Labs",
    status: "pending",
    visibility: "waiting",
    role: { source: "presentation", title: "Platform Engineer" },
  };

  it.each([
    ["waiting", "presentation"], ["visible", "presentation"],
    ["waiting", "catalog"], ["visible", "catalog"],
  ])("round-trips a %s projection without retagging its %s role witness", (visibility, source) => {
    const input = { ...projection, visibility, role: { source, title: projection.role.title } };
    const publication = requestSharePublicationSchema.parse(JSON.parse(JSON.stringify(input)));
    expect(publication).toEqual(input);
    expect(publication.role.source).toBe(source);
    const prepared = prepareRequestShare(publication);
    const expected = {
      companyName: projection.companyName,
      roleTitle: projection.role.title,
      text: "Anyone at Example Labs who can refer me for Platform Engineer? I'm on SkipWait.",
    };
    expect(requestSharePreparedPostSchema.parse(JSON.parse(JSON.stringify(prepared)))).toEqual(expected);
    expect(requestSharePublicSchema.parse({
      state: "open", companyName: prepared.companyName, roleTitle: prepared.roleTitle,
    })).toEqual({ state: "open", companyName: expected.companyName, roleTitle: expected.roleTitle });
    const created = {
      state: "created", url: `https://skipwait.me/request-share/${"A".repeat(43)}`, expiresAt, ...prepared,
    };
    expect(requestShareCreateResponseSchema.parse(JSON.parse(JSON.stringify(created)))).toEqual(created);
    expect(requestSharePublicSchema.safeParse({ state: "open", ...publication }).success).toBe(false);
  });

  it.each([false, true])("rejects a legacy isPrivate:%s consumer projection", isPrivate => {
    expect(requestSharePublicationSchema.safeParse({
      companyName: projection.companyName, status: projection.status,
      visibility: projection.visibility, role: projection.role, isPrivate,
    }).success).toBe(false);
    expect(requestSharePublicationSchema.safeParse({ ...projection, isPrivate }).success).toBe(false);
  });

  it("keeps the explicit missing-role fallback separate from unsupported source claims", () => {
    const publication = requestSharePublicationSchema.parse({ ...projection, role: { source: "missing" } });
    expect(publication.role).toEqual({ source: "missing" });
    expect(prepareRequestShare(publication)).toEqual({
      companyName: projection.companyName,
      roleTitle: "an open role",
      text: "Anyone at Example Labs who can refer me for an open role? I'm on SkipWait.",
    });
    for (const source of ["jobs.title", "url", "opportunity", "private"]) {
      expect(requestSharePublicationSchema.safeParse({
        ...projection, role: { source, title: projection.role.title },
      }).success).toBe(false);
    }
    expect(requestSharePublicationSchema.safeParse({
      ...projection, role: { source: "missing", title: "An unproven role" },
    }).success).toBe(false);
    expect(requestSharePublicationSchema.safeParse({ kind: "company_request" }).success).toBe(false);
  });
});

describe("hash-only request-share persistence contract", () => {
  it("round-trips every legal generation without persisting publication facts or a secret", () => {
    for (const row of [
      active,
      { ...active, state: "revoked", activeRequestKey: null, revokedAt },
      { ...active, state: "expired", activeRequestKey: null },
    ]) {
      expect(requestShareStoredLinkSchema.parse(JSON.parse(JSON.stringify(row)))).toEqual(row);
    }
  });

  it("accepts the SQL key bounds without rounding an out-of-range identifier", () => {
    expect(requestShareStoredLinkSchema.parse({ ...active, id: 4294967295 }).id).toBe(4294967295);
    const lastRequest = { ...active, requestId: 2147483647, activeRequestKey: "share:2147483647", canonicalPersonId: 2147483647 };
    expect(requestShareStoredLinkSchema.parse(lastRequest)).toEqual(lastRequest);
    for (const patch of [
      { id: 0 }, { id: -1 }, { id: 1.5 }, { id: 4294967296 },
      { requestId: 0 }, { requestId: 2147483648 }, { canonicalPersonId: 0 },
      { canonicalPersonId: 2147483648 }, { canonicalPersonId: "7" },
    ]) expect(requestShareStoredLinkSchema.safeParse({ ...active, ...patch }).success).toBe(false);
  });

  it("keeps the nullable active key tied to exactly one positive request id", () => {
    expect(requestShareActiveRequestKey(19)).toBe("share:19");
    for (const id of [0, -1, 0.5, 2147483648, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => requestShareActiveRequestKey(id)).toThrow();
    }
  });

  it.each([
    { activeRequestKey: null },
    { activeRequestKey: "share:20" },
    { activeRequestKey: "share:019" },
    { activeRequestKey: "link:19" },
    { revokedAt },
    { state: "revoked", activeRequestKey: null },
    { state: "revoked", revokedAt },
    { state: "expired" },
    { state: "expired", activeRequestKey: null, revokedAt },
    { state: "claimed" },
    { state: "delivered" },
    { state: "revoked", activeRequestKey: null, revokedAt: "2026-11-30T12:00:00.000Z" },
  ])("rejects an impossible state/key/revocation combination: %j", patch => {
    expect(requestShareStoredLinkSchema.safeParse({ ...active, ...patch }).success).toBe(false);
  });

  it("preserves the original seven-day expiry, including millisecond precision", () => {
    expect(Date.parse(expiresAt) - Date.parse(createdAt)).toBe(REQUEST_SHARE_TTL_MS);
    const precise = { ...active, createdAt: "2028-02-28T23:59:59.999Z", expiresAt: "2028-03-06T23:59:59.999Z" };
    expect(requestShareStoredLinkSchema.parse(precise)).toEqual(precise);
    for (const expiry of [createdAt, "2026-11-30T12:00:00.000Z", "2026-12-08T11:59:59.999Z", "2026-12-08T12:00:00.001Z", "2026-12-09T12:00:00.000Z"]) {
      expect(requestShareStoredLinkSchema.safeParse({ ...active, expiresAt: expiry }).success).toBe(false);
    }
  });

  it("requires canonical operation and digest encodings at the database-output boundary", () => {
    for (const patch of [
      { operationId: "not-a-uuid" }, { operationId: active.operationId.toUpperCase() },
      { tokenHash: "a".repeat(63) }, { tokenHash: "A".repeat(64) }, { tokenHash: "g".repeat(64) }, { tokenHash: `${"a".repeat(64)}\n` },
      { tokenHash: `${"a".repeat(63)} ` },
    ]) expect(requestShareStoredLinkSchema.safeParse({ ...active, ...patch }).success).toBe(false);
  });

  it.each(["token", "url", "text", "companyName", "roleTitle", "jobUrl", "candidateName", "files", "metadata"])("refuses stored %s data", key => {
    expect(requestShareStoredLinkSchema.safeParse({ ...active, [key]: "private canary" }).success).toBe(false);
  });

  it("uses a canonical-person lock row, never a per-login identity or mutable balance", () => {
    const quota = { canonicalPersonId: 7, createdAt };
    expect(requestShareQuotaSchema.parse(quota)).toEqual(quota);
    for (const patch of [
      { userId: 7 }, { email: "private@example.test" }, { remaining: 5 },
      { count: 0 }, { canonicalPersonId: 0 }, { createdAt: "2026-02-30T12:00:00.000Z" },
    ]) expect(requestShareQuotaSchema.safeParse({ ...quota, ...patch }).success).toBe(false);
  });
});

describe("minimized request-share activity contracts", () => {
  it("records explicit event occurrences, not publication or a unique conversion", () => {
    for (const event of [
      { action: "request_share.prepared", resourceId: 41, outcome: "created" },
      { action: "request_share.opened", resourceId: 41, outcome: "opened" },
      { action: "request_share.verified", resourceId: 41, outcome: "verified" },
      { action: "request_share.continued", resourceId: 41, outcome: "review" },
      { action: "request_share.continued", resourceId: 41, outcome: "waiting" },
    ]) expect(requestShareActivitySchema.parse(event)).toEqual(event);
  });

  it.each(["actorId", "userId", "requestId", "token", "tokenHash", "url", "text", "ip", "metadata"])("rejects analytics %s leakage", key => {
    expect(requestShareActivitySchema.safeParse({
      action: "request_share.opened", resourceId: 41, outcome: "opened", [key]: "private canary",
    }).success).toBe(false);
  });

  it("refuses invented events, contradictory outcomes and missing resource binding", () => {
    for (const event of [
      { action: "request_share.published", resourceId: 41, outcome: "created" },
      { action: "request_share.prepared", resourceId: 41, outcome: "review" },
      { action: "request_share.opened", resourceId: 41, outcome: "verified" },
      { action: "request_share.verified", resourceId: 41, outcome: "created" },
      { action: "request_share.continued", resourceId: 41, outcome: "delivered" },
      { action: "request_share.opened", resourceId: 0, outcome: "opened" },
      { action: "request_share.opened", outcome: "opened" },
    ]) expect(requestShareActivitySchema.safeParse(event).success).toBe(false);
  });
});
