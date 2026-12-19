// D-057-referrer-continuity.qa (D-443/D-475): fictional, local-MySQL fixtures for the composed
// continuity journey. Nothing here touches production, a real provider, a real mailbox or a real
// person's rows. Every row is suffixed and deleted by its own ids in cleanup.
import { randomBytes, randomUUID } from "node:crypto";
import { eq, or } from "drizzle-orm";
import {
  canonicalPeople, identityEmailOwners, identityLinkAudits, profiles, referrerContinuityIntents,
  referrerEmploymentEvents, sessionRevocations, tokenBalances, tokenTransactions, users, verifiedLoginAliases,
} from "../../drizzle/schema";
import type { DevIdentity } from "../../server/_core/devAuth";
import type { LinkGoogleClient, LinkPasswordClient } from "../../server/_core/workosLinkProof";
import type * as DbModule from "../../server/db";

export type E2eDb = NonNullable<Awaited<ReturnType<typeof DbModule.getDb>>>;

/** The shared e2e database only; a second database would leak through the cached server connection. */
export function useLocalContinuityDatabase(): string {
  const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (target.protocol !== "mysql:" || !["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/skipwait") {
    throw new Error("Continuity QA requires the local e2e database (127.0.0.1/skipwait)");
  }
  process.env.DATABASE_URL = target.href;
  return target.href;
}

export const continuitySuffix = () => randomUUID().replaceAll("-", "").slice(0, 12);

export type ContinuitySeed = {
  readonly suffix: string;
  readonly workEmail: string;
  readonly personalEmail: string;
  readonly workosSubject: string;
  readonly sessionChainId: string;
  readonly personId: number;
  readonly userId: number;
  readonly identity: DevIdentity;
};

function sessionEpoch(date: Date): Date {
  return new Date(Math.floor(date.getTime() / 1000) * 1000);
}

/** Seeds one verified work-email referrer with its own canonical person/user, wallet and ledger row. */
export async function seedContinuitySource(db: E2eDb, now = new Date()): Promise<ContinuitySeed> {
  const suffix = continuitySuffix();
  const workEmail = `qa-continuity-${suffix}@old-company.example`;
  const personalEmail = `qa-continuity-${suffix}@gmail.com`;
  const workosSubject = `user_01QA${suffix.toUpperCase()}`;
  const openId = `qa-continuity-${suffix}`;
  const sessionChainId = randomUUID();
  const epoch = sessionEpoch(new Date(now.getTime() - 60_000));
  const verifiedAt = new Date(now.getTime() - 3_600_000);

  await db.insert(canonicalPeople).values({ normalizedVerifiedEmail: workEmail, suspended: false, sessionsValidAfter: epoch });
  const person = (await db.select({ id: canonicalPeople.id }).from(canonicalPeople).where(eq(canonicalPeople.normalizedVerifiedEmail, workEmail)).limit(1))[0];
  if (!person) throw new Error("Continuity QA person was not created");

  await db.insert(users).values({
    openId, canonicalPersonId: person.id, name: "QA Continuity", email: workEmail, loginMethod: "work_email_otp",
    role: "user", suspended: false, sessionsValidAfter: epoch, lastSignedIn: now,
  });
  const user = (await db.select({ id: users.id }).from(users).where(eq(users.openId, openId)).limit(1))[0];
  if (!user) throw new Error("Continuity QA user was not created");

  await db.insert(verifiedLoginAliases).values({
    provider: "work_email_otp", subject: workEmail, openId: `workemail_${suffix}`, canonicalPersonId: person.id,
    canonicalUserId: user.id, normalizedVerifiedEmail: workEmail, verifiedAt,
  });
  await db.insert(profiles).values({
    userId: user.id, accountType: "referrer", workEmail: workEmail, workEmailDomain: "old-company.example",
    workEmailVerifiedAt: verifiedAt, paused: false, referralCapacity: 3,
  });
  await db.insert(tokenBalances).values({ userId: user.id, role: "referrer", balance: 5, monthlyAllowance: 0, monthlyCreditsRemaining: 0 });
  await db.insert(tokenTransactions).values({
    userId: user.id, role: "referrer", tokenCount: 1, kind: "purchase", idempotencyKey: `qa-continuity-${suffix}-seed`,
  });

  const authTime = Math.floor(now.getTime() / 1000) - 30;
  const identity: DevIdentity = {
    account: { id: user.id, openId, role: "user", name: "QA Continuity", email: workEmail, loginMethod: "work_email_otp" },
    primaryEmail: { id: `dev-email-${workEmail}`, emailAddress: workEmail, verification: { status: "verified" } },
    emailAddresses: [{ id: `dev-email-${workEmail}`, emailAddress: workEmail, verification: { status: "verified" } }],
    sessionAmr: ["otp"], sessionKey: `app:${sessionChainId}`, authTime,
  };
  return { suffix, workEmail, personalEmail, workosSubject, sessionChainId, personId: person.id, userId: user.id, identity };
}

/** Deletes only the rows this fixture's ids own, child first, so other journeys keep their data. */
export async function cleanupContinuitySource(db: E2eDb, seed: ContinuitySeed): Promise<void> {
  await db.delete(referrerContinuityIntents).where(or(
    eq(referrerContinuityIntents.sourcePersonId, seed.personId),
    eq(referrerContinuityIntents.sourceUserId, seed.userId),
  ));
  await db.delete(referrerEmploymentEvents).where(or(
    eq(referrerEmploymentEvents.canonicalPersonId, seed.personId),
    eq(referrerEmploymentEvents.canonicalUserId, seed.userId),
  ));
  await db.delete(identityLinkAudits).where(eq(identityLinkAudits.canonicalUserId, seed.userId));
  await db.delete(identityEmailOwners).where(eq(identityEmailOwners.canonicalUserId, seed.userId));
  await db.delete(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, seed.userId));
  await db.delete(sessionRevocations).where(eq(sessionRevocations.userId, seed.userId));
  await db.delete(tokenTransactions).where(eq(tokenTransactions.userId, seed.userId));
  await db.delete(tokenBalances).where(eq(tokenBalances.userId, seed.userId));
  await db.delete(profiles).where(eq(profiles.userId, seed.userId));
  await db.delete(users).where(eq(users.id, seed.userId));
  await db.delete(canonicalPeople).where(eq(canonicalPeople.id, seed.personId));
}

export type PasswordLinkDoubles = {
  readonly client: LinkPasswordClient;
  readonly calls: { listUsers: number; createUser: number; createPasswordReset: number; resetPassword: number; resetPasswordEmail: string | null; lastResetToken: string | null };
};

/** Simulated WorkOS password client: no network, a fresh one-use reset token per request, explicit call counters. */
export function passwordLinkDoubles(subject: string, email: string): PasswordLinkDoubles {
  const calls = { listUsers: 0, createUser: 0, createPasswordReset: 0, resetPassword: 0, resetPasswordEmail: null as string | null, lastResetToken: null as string | null };
  const user = { id: subject, email, emailVerified: true };
  return {
    calls,
    client: {
      async listUsers() { calls.listUsers += 1; return { data: [] }; },
      async createUser(input) { calls.createUser += 1; return { id: subject, email: input.email, emailVerified: false }; },
      async createPasswordReset(input) {
        calls.createPasswordReset += 1;
        calls.lastResetToken = randomBytes(32).toString("base64url");
        return { userId: subject, email: input.email, passwordResetToken: calls.lastResetToken };
      },
      async resetPassword() {
        calls.resetPassword += 1;
        calls.resetPasswordEmail = email;
        return { user };
      },
    },
  };
}

export type GoogleLinkDoubles = {
  readonly client: LinkGoogleClient;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly calls: { authorize: number; authenticate: number; lastCode: string | null };
};

/** Simulated WorkOS Google client: no network; the authorization URL carries the service's state. */
export function googleLinkDoubles(subject: string, email: string): GoogleLinkDoubles {
  const calls = { authorize: 0, authenticate: 0, lastCode: null as string | null };
  return {
    clientId: "continuity-qa-client",
    redirectUri: "https://skipwait.me/api/auth/workos/callback",
    calls,
    client: {
      getAuthorizationUrl: options => {
        calls.authorize += 1;
        return `https://api.workos.test/user_management/authorize?state=${encodeURIComponent(options.state)}`;
      },
      authenticateWithCode: async options => {
        calls.authenticate += 1;
        calls.lastCode = options.code;
        return { user: { id: subject, email, emailVerified: true }, authenticationMethod: "GoogleOAuth", accessToken: "qa-simulated-access", refreshToken: "qa-simulated-refresh" };
      },
    },
  };
}

/** Reads the one-use reset link the service mailed; the fragment carries the intent and reset token. */
export function parsePasswordLink(mailText: string): { intentId: string; resetToken: string; purpose: string | null } {
  const link = /https:\/\/\S+/.exec(mailText)?.[0];
  if (!link) throw new Error("No reset link in the mailable");
  const fragment = new URLSearchParams(new URL(link).hash.slice(1));
  return { intentId: fragment.get("intent") ?? "", resetToken: fragment.get("token") ?? "", purpose: fragment.get("purpose") };
}
