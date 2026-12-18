import { describe, expect, it } from "vitest";
import {
  REFERRAL_PROOF_TTL_MS, referralProofConsentForRole, referralProofCreateInputSchema,
  referralProofEffectiveState, referralProofErrorSchema, referralProofLinkViewSchema,
  referralProofListResponseSchema, referralProofLiveRequestKey, referralProofOperationIdSchema,
  referralProofPublicSchema, referralProofRoleForPerson, referralProofStoredLinkSchema,
  referralProofTokenSchema, referralProofUrl, referralProofUrlSchema,
} from "./referralProof";

const TOKEN = "A".repeat(43);
const CREATED = "2026-12-18T10:00:00.000Z";
const EXPIRES = new Date(Date.parse(CREATED) + REFERRAL_PROOF_TTL_MS).toISOString();
const OPERATION = "123e4567-e89b-42d3-a456-426614174000";
const HASH = "a".repeat(64);
const REFERRAL_AT = "2026-12-17T08:30:00.000Z";

const row = (over: Record<string, unknown> = {}) => ({
  id: 5, requestId: 41, companyId: 71, companyName: "Acme", roleTitle: "Platform Engineer",
  referralStage: "referred", referralAt: REFERRAL_AT, seekerCanonicalPersonId: 10, referrerCanonicalPersonId: 20,
  createdByCanonicalPersonId: 10, operationId: OPERATION, tokenHash: HASH,
  liveRequestKey: "proof:41", state: "awaiting_consent", seekerConsentAt: CREATED, referrerConsentAt: null,
  createdAt: CREATED, expiresAt: EXPIRES, revokedAt: null, ...over,
});

describe("referral proof tokens and public facts", () => {
  it("accepts the canonical 43-character token and rejects malformed tokens", () => {
    expect(referralProofTokenSchema.parse(TOKEN)).toBe(TOKEN);
    for (const bad of ["", "a".repeat(42), "a".repeat(44), `${"A".repeat(42)}B`, "../proof-cana", "A".repeat(43) + "?x=1"]) {
      expect(referralProofTokenSchema.safeParse(bad).success).toBe(false);
    }
    expect(referralProofUrlSchema.parse(`https://skipwait.me/proof/${TOKEN}`)).toContain("/proof/");
    expect(referralProofUrlSchema.safeParse(`https://evil.example/proof/${TOKEN}`).success).toBe(false);
    expect(referralProofUrl(TOKEN)).toBe(`https://skipwait.me/proof/${TOKEN}`);
  });

  it("accepts only the minimal public facts and refuses extra personal or outcome fields", () => {
    const valid = { state: "verified", companyName: "Acme", roleTitle: "Platform Engineer", verifiedEmployee: true, referralStage: "referred", referralAt: REFERRAL_AT };
    expect(referralProofPublicSchema.parse(valid)).toEqual(valid);
    for (const extra of [{ seekerName: "Asha" }, { email: "a@b.co" }, { outcome: "hired" }, { requestId: 41 }, { referrerName: "Ravi" }]) {
      expect(referralProofPublicSchema.safeParse({ ...valid, ...extra }).success).toBe(false);
    }
    expect(referralProofPublicSchema.safeParse({ ...valid, verifiedEmployee: false }).success).toBe(false);
    expect(referralProofPublicSchema.safeParse({ ...valid, referralStage: "hired" }).success).toBe(false);
  });

  it("refuses markup, addresses and control characters in public labels", () => {
    const base = { state: "verified", roleTitle: "Engineer", verifiedEmployee: true, referralStage: "accepted", referralAt: REFERRAL_AT };
    for (const companyName of ["<b>Acme</b>", "Acme https://x.test", "Acme www.x.test", "mailto:a@b.co", " a@b.co ", "Acme\u0007", "Acme\u202e"]) {
      expect(referralProofPublicSchema.safeParse({ ...base, companyName }).success).toBe(false);
    }
    expect(referralProofPublicSchema.safeParse({ ...base, companyName: "Acme" }).success).toBe(true);
  });

  it("validates operation ids and error codes strictly", () => {
    expect(referralProofOperationIdSchema.parse(OPERATION)).toBe(OPERATION);
    for (const bad of [OPERATION.toUpperCase(), OPERATION.slice(1), "not-a-uuid", `${OPERATION}0`]) {
      expect(referralProofOperationIdSchema.safeParse(bad).success).toBe(false);
    }
    expect(referralProofErrorSchema.parse({ error: "link_inactive" })).toEqual({ error: "link_inactive" });
    expect(referralProofErrorSchema.safeParse({ error: "unknown" }).success).toBe(false);
    expect(referralProofErrorSchema.safeParse({ error: "not_available", detail: "x" }).success).toBe(false);
  });

  it("parses the strict owner input and list shapes", () => {
    expect(referralProofCreateInputSchema.parse({ requestId: 41, operationId: OPERATION })).toEqual({ requestId: 41, operationId: OPERATION });
    expect(referralProofCreateInputSchema.safeParse({ requestId: 41, operationId: OPERATION, extra: true }).success).toBe(false);
    expect(referralProofCreateInputSchema.safeParse({ requestId: 0, operationId: OPERATION }).success).toBe(false);
    const view = { id: 5, state: "active", createdAt: CREATED, expiresAt: EXPIRES, youConsented: true, otherConsented: true, url: `https://skipwait.me/proof/${TOKEN}` };
    expect(referralProofLinkViewSchema.parse(view)).toEqual(view);
    expect(referralProofLinkViewSchema.safeParse({ ...view, url: "https://evil.example/proof/x" }).success).toBe(false);
    expect(referralProofListResponseSchema.parse({ items: [] })).toEqual({ items: [] });
    expect(referralProofListResponseSchema.safeParse({ items: [], total: 0 }).success).toBe(false);
  });
});

describe("referral proof stored-link lifecycle", () => {
  it("accepts coherent awaiting, active, revoked and expired rows", () => {
    expect(referralProofStoredLinkSchema.parse(row())).toMatchObject({ id: 5, state: "awaiting_consent" });
    expect(referralProofStoredLinkSchema.parse(row({
      state: "active", referrerConsentAt: "2026-12-18T11:00:00.000Z",
    })).state).toBe("active");
    expect(referralProofStoredLinkSchema.parse(row({
      state: "revoked", liveRequestKey: null, revokedAt: "2026-12-18T11:00:00.000Z",
    })).state).toBe("revoked");
    expect(referralProofStoredLinkSchema.parse(row({
      state: "expired", liveRequestKey: null, referrerConsentAt: null,
    })).state).toBe("expired");
  });

  it("refuses incoherent states, lifetimes and participants", () => {
    const invalid = [
      row({ state: "awaiting_consent", referrerConsentAt: CREATED }),
      row({ state: "awaiting_consent", seekerConsentAt: null }),
      row({ state: "active", referrerConsentAt: null }),
      row({ state: "active", liveRequestKey: null }),
      row({ state: "awaiting_consent", liveRequestKey: "proof:99" }),
      row({ state: "active", liveRequestKey: null, referrerConsentAt: CREATED }),
      row({ expiresAt: new Date(Date.parse(CREATED) + REFERRAL_PROOF_TTL_MS - 1).toISOString() }),
      row({ state: "revoked", liveRequestKey: null, revokedAt: null }),
      row({ state: "revoked", liveRequestKey: null, revokedAt: "2026-12-18T09:59:59.999Z" }),
      row({ state: "revoked", liveRequestKey: "proof:41", revokedAt: "2026-12-18T11:00:00.000Z" }),
      row({ state: "expired", liveRequestKey: null, revokedAt: "2026-12-18T11:00:00.000Z" }),
      row({ referralAt: "2026-12-18T10:00:00.001Z" }),
      row({ referrerConsentAt: "2026-12-18T09:00:00.000Z", seekerConsentAt: null }),
      row({ referrerCanonicalPersonId: 10 }),
      row({ createdByCanonicalPersonId: 30 }),
      row({ tokenHash: "A".repeat(64) }),
      row({ operationId: "bad" }),
    ];
    for (const candidate of invalid) {
      expect(referralProofStoredLinkSchema.safeParse(candidate).success, JSON.stringify(candidate)).toBe(false);
    }
  });

  it("applies the wall clock to the effective state and never revives a revoked link", () => {
    const awaiting = referralProofStoredLinkSchema.parse(row());
    const active = referralProofStoredLinkSchema.parse(row({ state: "active", referrerConsentAt: "2026-12-18T11:00:00.000Z" }));
    const revoked = referralProofStoredLinkSchema.parse(row({ state: "revoked", liveRequestKey: null, revokedAt: "2026-12-18T11:00:00.000Z" }));
    expect(referralProofEffectiveState(awaiting, Date.parse("2026-12-18T10:00:00.000Z"))).toBe("awaiting_consent");
    expect(referralProofEffectiveState(awaiting, Date.parse(EXPIRES))).toBe("expired");
    expect(referralProofEffectiveState(active, Date.parse(EXPIRES) - 1)).toBe("active");
    expect(referralProofEffectiveState(active, Date.parse(EXPIRES) + 1)).toBe("expired");
    expect(referralProofEffectiveState(revoked, Date.parse(EXPIRES) + 1)).toBe("revoked");
  });

  it("resolves each participant's side and consent without leaking the other side", () => {
    const stored = referralProofStoredLinkSchema.parse(row());
    expect(referralProofRoleForPerson(stored, 10)).toBe("seeker");
    expect(referralProofRoleForPerson(stored, 20)).toBe("referrer");
    expect(referralProofRoleForPerson(stored, 30)).toBeNull();
    expect(referralProofConsentForRole(stored, "seeker")).toBe(true);
    expect(referralProofConsentForRole(stored, "referrer")).toBe(false);
    expect(referralProofLiveRequestKey(41)).toBe("proof:41");
  });
});
