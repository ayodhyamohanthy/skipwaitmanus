import { randomBytes } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { claimDurableOnce, durableLimiterKey, type DurableLimitStore } from "./durableRateLimit";
import type { createGoogleOneTapVerifier, VerifiedGoogleOneTap } from "./googleOneTap";

export type GoogleOneTapCeremonyOptions = {
  readonly secret: string;
  readonly verifier: ReturnType<typeof createGoogleOneTapVerifier>;
  /** Undefined uses MySQL; null explicitly refuses durable consumption. */
  readonly store?: DurableLimitStore | null;
  /** Deterministic clock/entropy seams are for tests, never browser input. */
  readonly clock?: () => Date;
  readonly nonceBytes?: () => Uint8Array;
};

export type IssuedGoogleOneTapCeremony = {
  readonly nonce: string;
  /** Opaque browser binding; the HTTP adapter must keep this in an HttpOnly cookie. */
  readonly ceremonyToken: string;
  readonly expiresAt: Date;
};
export type GoogleOneTapCeremonyInput = { readonly ceremonyToken: string; readonly credential: string };
export type GoogleOneTapCeremony = {
  issue(): Promise<IssuedGoogleOneTapCeremony>;
  consume(input: GoogleOneTapCeremonyInput): Promise<VerifiedGoogleOneTap>;
};

export class GoogleOneTapCeremonyError extends Error {
  constructor(readonly code: "not_configured" | "ceremony_invalid" | "proof_invalid" | "replayed" | "unavailable") {
    super("Google One Tap ceremony refused");
    this.name = "GoogleOneTapCeremonyError";
  }
}

const ISSUER = "skipwait-google-one-tap-ceremony";
const AUDIENCE = "skipwait-google-one-tap-browser";
const PURPOSE = "google-one-tap";
const LIFETIME_SECONDS = 300;
const nonceSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
  .refine(value => Buffer.from(value, "base64url").toString("base64url") === value);
const claimsSchema = z.object({
  iss: z.literal(ISSUER), aud: z.literal(AUDIENCE), purpose: z.literal(PURPOSE), nonce: nonceSchema,
  iat: z.number().int().nonnegative().safe(), exp: z.number().int().positive().safe(),
}).strict();
type CeremonyClaims = z.infer<typeof claimsSchema>;
const inputSchema = z.object({
  ceremonyToken: z.string().min(1).max(4096), credential: z.string().min(1).max(16_384),
}).strict();

function assertLifetime(claims: CeremonyClaims, currentDate: Date): void {
  const nowSeconds = Math.floor(currentDate.getTime() / 1000);
  if (claims.iat > nowSeconds || claims.exp <= nowSeconds || claims.exp <= claims.iat
    || claims.exp - claims.iat > LIFETIME_SECONDS || !Number.isFinite(new Date(claims.exp * 1000).getTime())) {
    throw new GoogleOneTapCeremonyError("ceremony_invalid");
  }
}

/**
 * D-510: server-generated browser binding and durable single use only. A verified
 * proof is returned after consumption; WorkOS continuation, identity, HTTP and
 * session creation remain separate. Never pass a request-body nonce to the verifier.
 */
export function createGoogleOneTapCeremony(options: GoogleOneTapCeremonyOptions): GoogleOneTapCeremony {
  const configured = z.string().safeParse(options.secret);
  if (!configured.success) throw new GoogleOneTapCeremonyError("not_configured");
  const key = new TextEncoder().encode(configured.data);
  if (key.byteLength < 32) throw new GoogleOneTapCeremonyError("not_configured");
  const clock = options.clock ?? (() => new Date());
  const nonceBytes = options.nonceBytes ?? (() => randomBytes(32));
  const currentDate = () => {
    const date = clock();
    if (!Number.isSafeInteger(date.getTime()) || date.getTime() < 0) {
      throw new GoogleOneTapCeremonyError("ceremony_invalid");
    }
    return date;
  };

  return {
    async issue(): Promise<IssuedGoogleOneTapCeremony> {
      try {
        const iat = Math.floor(currentDate().getTime() / 1000);
        const exp = iat + LIFETIME_SECONDS;
        const expiresAt = new Date(exp * 1000);
        const bytes = nonceBytes();
        if (!(bytes instanceof Uint8Array) || bytes.byteLength !== 32 || !Number.isFinite(expiresAt.getTime())) {
          throw new GoogleOneTapCeremonyError("unavailable");
        }
        const nonce = Buffer.from(bytes).toString("base64url");
        const ceremonyToken = await new SignJWT({ purpose: PURPOSE, nonce })
          .setProtectedHeader({ alg: "HS256", typ: "JWT" })
          .setIssuer(ISSUER).setAudience(AUDIENCE).setIssuedAt(iat).setExpirationTime(exp).sign(key);
        return { nonce, ceremonyToken, expiresAt };
      } catch {
        throw new GoogleOneTapCeremonyError("unavailable");
      }
    },

    async consume(input: GoogleOneTapCeremonyInput): Promise<VerifiedGoogleOneTap> {
      const parsed = inputSchema.safeParse(input);
      if (!parsed.success) throw new GoogleOneTapCeremonyError("ceremony_invalid");
      let claims: CeremonyClaims;
      try {
        const now = currentDate();
        const { payload } = await jwtVerify(parsed.data.ceremonyToken, key, {
          algorithms: ["HS256"], typ: "JWT", issuer: ISSUER, audience: AUDIENCE, currentDate: now,
          requiredClaims: ["iss", "aud", "purpose", "nonce", "iat", "exp"],
        });
        claims = claimsSchema.parse(payload);
        assertLifetime(claims, now);
      } catch {
        throw new GoogleOneTapCeremonyError("ceremony_invalid");
      }

      let proof: VerifiedGoogleOneTap;
      try {
        proof = await options.verifier.verify({ credential: parsed.data.credential, nonce: claims.nonce });
      } catch {
        throw new GoogleOneTapCeremonyError("proof_invalid");
      }

      let now: Date;
      try {
        now = currentDate();
        // A slow provider must not let an expired marker be pruned and claimed again.
        assertLifetime(claims, now);
      } catch {
        throw new GoogleOneTapCeremonyError("ceremony_invalid");
      }
      let result: Awaited<ReturnType<typeof claimDurableOnce>>;
      try {
        result = await claimDurableOnce({
          key: durableLimiterKey("google-one-tap-ceremony", claims.nonce),
          // Signed whole seconds are immutable across retries and match MySQL TIMESTAMP precision.
          windowStart: new Date(claims.iat * 1000), expiresAt: new Date(claims.exp * 1000),
        }, { store: options.store, now: now.getTime() });
      } catch {
        // Missing database and SQL errors never become a successful authentication proof.
        throw new GoogleOneTapCeremonyError("unavailable");
      }
      if (result === "unavailable") throw new GoogleOneTapCeremonyError("unavailable");
      if (result === "already_claimed") throw new GoogleOneTapCeremonyError("replayed");
      return proof;
    },
  };
}
