import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const LIFETIME_MS = 15 * 60_000;
const MAX_DATE_MS = 8_640_000_000_000_000;
const idSchema = z.number().int().min(1).max(2_147_483_647);
const digestSchema = z.string().length(64).regex(/^[a-f0-9]+$/);
const millisecondsSchema = z.number().int().min(-MAX_DATE_MS).max(MAX_DATE_MS);
const scopeSchema = z.strictObject({
  referrerPersonId: idSchema,
  companyId: idSchema,
  policyVersion: z.string().min(1).max(32),
});
const positionSchema = z.strictObject({
  offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  snapshot: digestSchema,
});
const envelopeSchema = z.strictObject({
  version: z.literal(1),
  scope: digestSchema,
  ...positionSchema.shape,
  issuedAt: millisecondsSchema,
  expiresAt: millisecondsSchema,
}).refine(value => value.expiresAt - value.issuedAt === LIFETIME_MS, "Invalid cursor lifetime");
const tokenSchema = z.string().max(2048).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);

export type OpenReferralCursorScope = z.infer<typeof scopeSchema>;
export type OpenReferralCursorPosition = z.infer<typeof positionSchema>;
export type OpenReferralCursorCodec = {
  /** Invalid server inputs, including an invalid clock, throw before a token is returned. */
  encode(scope: OpenReferralCursorScope, position: OpenReferralCursorPosition, now: Date): string;
  /** Malformed, expired, future-issued or differently scoped tokens return null. */
  decode(token: string, scope: OpenReferralCursorScope, now: Date): OpenReferralCursorPosition | null;
};

const hmac = (key: string | Buffer, value: string) => createHmac("sha256", key).update(value).digest();
const canonicalBytes = (segment: string): Buffer | null => {
  const bytes = Buffer.from(segment, "base64url");
  return bytes.toString("base64url") === segment ? bytes : null;
};

/**
 * Call only on the enabled path with the caller's JWT_SECRET; reads no environment or storage.
 * Keys are purpose-separated from the root and from one another. The scope MAC contains no
 * plaintext viewer/company/policy identifiers. A cursor never grants access to a candidate.
 *
 * The caller must recompute every privacy gate, project approved visible fields and hash the
 * ordered filtered consent IDs plus those fields (SHA-256 hex). Before applying the safe-integer
 * ordinal offset, compare that current digest with decode().snapshot; any change invalidates it.
 */
export function createOpenReferralCursorCodec(rootSecret: string): OpenReferralCursorCodec {
  if (!z.string().trim().min(1).safeParse(rootSecret).success) {
    throw new Error("Open referral cursor signing secret is required");
  }
  const signingKey = hmac(rootSecret, "open-referrals/v1/cursor/signature");
  const scopeKey = hmac(rootSecret, "open-referrals/v1/cursor/scope");
  const scopeMac = (scope: OpenReferralCursorScope) => {
    const value = scopeSchema.parse(scope);
    return hmac(scopeKey, JSON.stringify([value.referrerPersonId, value.companyId, value.policyVersion]));
  };

  return {
    encode(scope, position, now) {
      const issuedAt = millisecondsSchema.parse(now.getTime());
      const payload = envelopeSchema.parse({
        version: 1,
        scope: scopeMac(scope).toString("hex"),
        ...positionSchema.parse(position),
        issuedAt,
        expiresAt: issuedAt + LIFETIME_MS,
      });
      const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
      return tokenSchema.parse(`${body}.${hmac(signingKey, body).toString("base64url")}`);
    },
    decode(token, scope, now) {
      try {
        const clock = millisecondsSchema.safeParse(now.getTime());
        if (!clock.success || !tokenSchema.safeParse(token).success) return null;
        const [body, signature] = token.split(".");
        if (!body || !signature) return null;
        const suppliedSignature = canonicalBytes(signature);
        if (!suppliedSignature || suppliedSignature.length !== 32) return null;
        const expectedSignature = hmac(signingKey, body);
        if (!timingSafeEqual(suppliedSignature, expectedSignature)) return null;
        const payloadBytes = canonicalBytes(body);
        if (!payloadBytes) return null;
        const payload = envelopeSchema.safeParse(JSON.parse(payloadBytes.toString("utf8")));
        if (!payload.success) return null;
        const value = payload.data;
        if (value.issuedAt > clock.data || value.expiresAt <= clock.data) return null;
        if (!timingSafeEqual(Buffer.from(value.scope, "hex"), scopeMac(scope))) return null;
        return { offset: value.offset, snapshot: value.snapshot };
      } catch {
        return null;
      }
    },
  };
}
