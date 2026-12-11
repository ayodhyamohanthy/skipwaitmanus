import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { z } from "zod";

export type VerifiedGoogleOneTap = {
  readonly subject: string;
  readonly email: string;
  /** Only Gmail or a matching verified Workspace domain proves current mailbox authority. */
  readonly emailAuthoritative: boolean;
};

export type GoogleOneTapVerifierOptions = {
  readonly clientId: string;
  /** Local key resolution and time injection are for tests; production uses Google's fixed JWKS. */
  readonly getKey?: JWTVerifyGetKey;
  readonly clock?: () => Date;
};

export class GoogleOneTapError extends Error {
  constructor(readonly code: "not_configured" | "proof_invalid") {
    super("Google One Tap proof refused");
    this.name = "GoogleOneTapError";
  }
}

const clientIdSchema = z.string().min(1).max(255).regex(/^\S+$/);
const nonceSchema = z.string().min(1).max(1024).regex(/^\S+$/);
const proofSchema = z.object({ credential: z.string().min(1).max(16_384), nonce: nonceSchema });
const googleJwks = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"), {
  timeoutDuration: 5_000, cooldownDuration: 30_000, cacheMaxAge: 10 * 60_000,
});

/**
 * D-510: cryptographic Google subject proof only. No account lookup, mailbox binding or session.
 * https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
 * A third-party email may remain email_verified after its owner changes; callers must never
 * use emailAuthoritative=false as verified mailbox proof or to bind identities by email.
 * The caller supplies a server-bound ceremony nonce; consuming that ceremony belongs to integration.
 */
export function createGoogleOneTapVerifier(options: GoogleOneTapVerifierOptions) {
  const configured = clientIdSchema.safeParse(options.clientId);
  if (!configured.success) throw new GoogleOneTapError("not_configured");
  const clientId = configured.data;
  const getKey = options.getKey ?? googleJwks;
  const clock = options.clock ?? (() => new Date());
  const claimsSchema = z.object({
    iss: z.enum(["accounts.google.com", "https://accounts.google.com"]), aud: z.literal(clientId),
    sub: z.string().min(1).max(255).regex(/^\S+$/),
    exp: z.number().int().positive().safe(), iat: z.number().int().nonnegative().safe(),
    email: z.email().max(320), email_verified: z.literal(true), nonce: nonceSchema,
    hd: z.string().min(1).max(253).regex(/^\S+$/).optional(),
  });

  return {
    async verify(input: { readonly credential: string; readonly nonce: string }): Promise<VerifiedGoogleOneTap> {
      try {
        const proof = proofSchema.parse(input);
        const currentDate = clock();
        const nowSeconds = Math.floor(currentDate.getTime() / 1000);
        if (!Number.isSafeInteger(nowSeconds)) throw new GoogleOneTapError("proof_invalid");
        const { payload } = await jwtVerify(proof.credential, getKey, {
          algorithms: ["RS256"], issuer: ["accounts.google.com", "https://accounts.google.com"],
          audience: clientId, currentDate,
          requiredClaims: ["exp", "iat", "sub", "email", "email_verified", "nonce"],
        });
        // Accept Google's additional standard claims, but project only validated minimal facts.
        const claims = claimsSchema.parse(payload);
        if (claims.iat > nowSeconds || claims.exp <= claims.iat || claims.nonce !== proof.nonce) {
          throw new GoogleOneTapError("proof_invalid");
        }
        const email = claims.email.toLowerCase();
        const domain = email.slice(email.lastIndexOf("@") + 1);
        return {
          subject: claims.sub, email,
          emailAuthoritative: domain === "gmail.com" || claims.hd?.toLowerCase() === domain,
        };
      } catch {
        // Never attach raw JOSE/provider errors, the credential or personal claims to public errors.
        throw new GoogleOneTapError("proof_invalid");
      }
    },
  };
}
