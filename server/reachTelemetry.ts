// REACH-backend (D-429): the private keys and actor rules behind company-resolution telemetry.
//
// Every key is domain-separated from the existing server JWT_SECRET (the scheduled-tick HMAC precedent): no new
// secret, never a VITE value, never a process-random or plaintext fallback. The root, the canonical person id and
// the per-day key live only in memory; persistence sees the daily searcher hash and a non-person key epoch.
// This is daily identifier rotation, not cryptographic erasure while the root remains recoverable.
//
//   witnessKey   = HMAC(root, "reach/v1/witness")       discovery proof: base64url(payload) "." hex(HMAC)
//   dayKey       = HMAC(root, "reach/v1/day/" + UTCday)
//   searcherHash = HMAC(dayKey, "person/" + personKey)  only for an opted-in, signed-in, non-internal caller
//   keyEpoch     = HMAC(root, "reach/v1/epoch")         detects a signing-key rotation that splits a day
import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { z } from "zod";
import { COOKIE_NAME } from "../shared/const";
import { reachWitnessPayloadSchema, reachWitnessPayloadSchemaAt, REACH_WITNESS_PURPOSE, REACH_WITNESS_TTL_MS } from "../shared/reach";
import { reachWitnessSchema } from "../shared/companies";
import { isSandboxAccount, SANDBOX_DOMAIN } from "../shared/sandboxRequests";

/** The signing root is missing: collection answers a sanitized 503, never a weaker hash. */
export class ReachSigningUnavailableError extends Error {
  constructor() { super("reach_signing_unavailable"); this.name = "ReachSigningUnavailableError"; }
}

export type ReachWitnessCheck = "valid" | "expired" | "invalid";

export type ReachSigner = {
  /** A witness for a server-normalized discovered domain; undefined when the domain is not canonical. */
  witness(domain: string, now: Date): string | undefined;
  verifyWitness(witness: string, domain: string, now: Date): ReachWitnessCheck;
  searcherHash(dayUtc: string, personKey: string): string;
  readonly keyEpoch: string;
};

const hmac = (key: string | Buffer, message: string) => createHmac("sha256", key).update(message).digest();
const DIGEST_PATTERN = /^[a-f0-9]{64}$/;

export function createReachSigner(root: string): ReachSigner {
  if (!root) throw new ReachSigningUnavailableError();
  const witnessKey = hmac(root, "reach/v1/witness");
  const keyEpoch = hmac(root, "reach/v1/epoch").toString("hex");
  const sign = (encoded: string) => hmac(witnessKey, encoded);
  return {
    keyEpoch,
    witness(domain, now) {
      const payload = reachWitnessPayloadSchema.safeParse({ version: 1, purpose: REACH_WITNESS_PURPOSE, domain, expiresAt: new Date(now.getTime() + REACH_WITNESS_TTL_MS).toISOString() });
      if (!payload.success) return undefined;
      const encoded = Buffer.from(JSON.stringify(payload.data), "utf8").toString("base64url");
      const witness = `${encoded}.${sign(encoded).toString("hex")}`;
      return reachWitnessSchema.safeParse(witness).success ? witness : undefined;
    },
    verifyWitness(witness, domain, now) {
      if (!reachWitnessSchema.safeParse(witness).success) return "invalid";
      const dot = witness.lastIndexOf(".");
      const encoded = witness.slice(0, dot);
      const presented = Buffer.from(witness.slice(dot + 1), "hex");
      const expected = sign(encoded);
      if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) return "invalid";
      let decoded: unknown;
      try { decoded = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")); } catch { return "invalid"; }
      const payload = reachWitnessPayloadSchema.safeParse(decoded);
      if (!payload.success || payload.data.domain !== domain) return "invalid";
      if (reachWitnessPayloadSchemaAt(now).safeParse(payload.data).success) return "valid";
      return Date.parse(payload.data.expiresAt) <= now.getTime() ? "expired" : "invalid";
    },
    searcherHash(dayUtc, personKey) {
      const hash = hmac(hmac(root, `reach/v1/day/${dayUtc}`), `person/${personKey}`).toString("hex");
      if (!DIGEST_PATTERN.test(hash)) throw new ReachSigningUnavailableError();
      return hash;
    },
  };
}

/** Adds a witness to each server-returned discovered candidate when collection is on; otherwise returns the input unchanged. */
export type ReachWitnessIssuer = (domain: string) => string | undefined;

export function createReachWitnessIssuer(options: { enabled: () => boolean; root: () => string; now?: () => Date }): ReachWitnessIssuer {
  return domain => {
    if (!options.enabled()) return undefined;
    try { return createReachSigner(options.root()).witness(domain, options.now?.() ?? new Date()); }
    catch { return undefined; } // Telemetry never breaks search: an unsigned candidate just cannot be counted.
  };
}

export function withReachWitnesses<T extends { domain: string }>(candidates: T[], issue: ReachWitnessIssuer | undefined): T[] {
  if (!issue) return candidates;
  return candidates.map(candidate => {
    const reachWitness = issue(candidate.domain);
    return reachWitness ? { ...candidate, reachWitness } : candidate;
  });
}

// ---- Who is asking ---------------------------------------------------------------------------------------------

const emailSchema = z.object({ emailAddress: z.string() });
/** Only the fields the actor rule reads; everything else on the identity is ignored, never stored. */
export const reachIdentitySchema = z.object({
  account: z.object({
    id: z.number().int().positive(),
    role: z.enum(["user", "admin"]).optional(),
    email: z.string().nullable().optional(),
    canonicalPersonId: z.number().int().positive().nullable().optional(),
  }),
  primaryEmail: emailSchema.nullable().optional(),
  emailAddresses: z.array(emailSchema).optional(),
});

export type ReachIdentity = z.infer<typeof reachIdentitySchema>;

export type ReachActor =
  | { kind: "anonymous" }
  | { kind: "excluded" }
  | { kind: "person"; personKey: string };

/** True when the caller presented a session credential, valid or not. An invalid one is never anonymous. */
export function hasSuppliedSession(req: { headers: IncomingHttpHeaders }): boolean {
  if (typeof req.headers.authorization === "string" && req.headers.authorization.trim()) return true;
  const cookie = req.headers.cookie ?? "";
  return cookie.split(";").some(part => part.trim().startsWith(`${COOKIE_NAME}=`));
}

const domainOf = (email: string) => email.trim().toLowerCase().split("@")[1] ?? "";

/**
 * The measurement actor. Signed-out traffic is anonymous (no fingerprint, no pseudo-person). A supplied but
 * unresolved session, administrators, the sandbox demo accounts and operator-domain accounts are excluded and
 * admit nothing. A signed-in person is keyed by canonical person, or by account when no canonical person exists.
 */
export function classifyReachActor(identity: ReachIdentity | undefined, suppliedSession: boolean, operatorDomains: readonly string[]): ReachActor {
  if (!identity) return suppliedSession ? { kind: "excluded" } : { kind: "anonymous" };
  if (identity.account.role === "admin") return { kind: "excluded" };
  const internal = new Set([SANDBOX_DOMAIN, ...operatorDomains.map(domain => domain.trim().toLowerCase())]);
  const emails = [identity.account.email ?? "", identity.primaryEmail?.emailAddress ?? "", ...(identity.emailAddresses ?? []).map(entry => entry.emailAddress)].filter(Boolean);
  if (emails.some(email => isSandboxAccount(email) || internal.has(domainOf(email)))) return { kind: "excluded" };
  const personId = identity.account.canonicalPersonId;
  return { kind: "person", personKey: personId ? String(personId) : `account:${identity.account.id}` };
}
