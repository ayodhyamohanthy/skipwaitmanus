/**
 * QA test-account seeder. Test gateway only — never point this at production
 * billing. Real-money QA is prohibited; test payments run against the
 * Chargebee TEST site (see docs/QA_PAYMENTS.md).
 *
 * Usage:
 *   DATABASE_URL='mysql://...' JWT_SECRET='...' VITE_APP_ID=skipwait \
 *     pnpm tsx scripts/seed-test-accounts.ts [--reset]
 *
 * Creates (idempotently, fixed openIds) one seeker, one referrer and one
 * admin, each clearly marked loginMethod=test_seed. Prints fresh
 * app_session_id cookies (30-minute TTL — re-run to rotate).
 *
 * Local e2e harness only (NODE_ENV=test and a localhost DATABASE_URL, which is
 * how scripts/e2e-server.mjs runs it): the seeded referrer's printed session
 * then also confirms its work email through the real step-up handlers
 * (POST /api/referrer/step-up/send, then /verify; D-057 §0b.8a), with the code
 * captured in this process instead of a provider call. The account stays a
 * test_seed account; nothing here signs in, relabels, links or merges it.
 */
import { parse as parseCookieHeader } from "cookie";
import { eq } from "drizzle-orm";
import express from "express";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { COOKIE_NAME } from "@shared/const";
import { jobs, profiles, referralRequests, referralTransitionEvents, users } from "../drizzle/schema";
import { SANDBOX_DOMAIN, SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { getDb, recordOperationalActivity } from "../server/db";
import { sdk } from "../server/_core/sdk";
import { resolveDevIdentity } from "../server/_core/devAuth";
import { registerReferrerStepUpRoutes, type ReferrerStepUpRouteDeps } from "../server/referrerStepUpRoutes";
import { REFERRER_STEP_UP_SEND_PATH, REFERRER_STEP_UP_VERIFY_PATH } from "../shared/referrerStepUp";

export type SeedAccount = {
  openId: string;
  name: string;
  email: string;
  role: "user" | "admin";
  profile: {
    accountType: "job_seeker" | "referrer";
    headline?: string;
    location?: string;
    company?: string;
    workEmailDomain?: string;
    workEmailVerifiedAt?: Date;
    isOnboarded: boolean;
  } | null;
};

export const SEED_ACCOUNTS: SeedAccount[] = [
  {
    openId: "test_seeker_qa",
    name: "QA Seeker",
    email: "qa.seeker@example.com",
    role: "user",
    profile: { accountType: "job_seeker", headline: "QA product designer", location: "Remote", isOnboarded: true },
  },
  {
    openId: "test_referrer_qa",
    name: "QA Referrer",
    email: "qa.referrer@acme.example",
    role: "user",
    profile: { accountType: "referrer", company: "acme.example", workEmailDomain: "acme.example", workEmailVerifiedAt: new Date(), isOnboarded: true },
  },
  {
    openId: "test_admin_qa",
    name: "QA Admin",
    email: "qa.admin@example.com",
    role: "admin",
    profile: null,
  },
];

type SeedDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;

type SeedDeps = {
  db: SeedDb;
  createSessionToken: typeof sdk.createSessionToken;
  log?: (message: string) => void;
};

export type SeededAccount = { name: string; email: string; userId: number; openId: string; cookie: string };

export async function seedTestAccounts(deps: SeedDeps, options: { reset?: boolean; afterSeed?: (seeded: SeededAccount[]) => Promise<void> } = {}): Promise<SeededAccount[]> {
  const { db, createSessionToken, log = console.log } = deps;
  const seeded = [];
  for (const account of SEED_ACCOUNTS) {
    if (options.reset) await db.delete(users).where(eq(users.openId, account.openId));
    const existing = (await db.select({ id: users.id }).from(users).where(eq(users.openId, account.openId)).limit(1))[0] as { id: number } | undefined;
    let userId: number;
    if (existing) {
      userId = existing.id;
    } else {
      const inserted = await db.insert(users).values({
        openId: account.openId, name: account.name, email: account.email,
        loginMethod: "test_seed", role: account.role, lastSignedIn: new Date(),
      });
      userId = Number(inserted[0].insertId);
    }
    if (account.profile) {
      await db.insert(profiles).values({ userId, ...account.profile }).onDuplicateKeyUpdate({ set: { ...account.profile } });
    }
    const token = await createSessionToken(account.openId, { name: account.name });
    log(`--- ${account.name} (${account.email}) ---`);
    log(`userId=${userId} openId=${account.openId}`);
    log(`cookie: app_session_id=${token}`);
    seeded.push({ name: account.name, email: account.email, userId, openId: account.openId, cookie: token });
  }
  // Before the closing line: scripts/e2e-server.mjs stops this process as soon as it reads it.
  if (options.afterSeed) await options.afterSeed(seeded);
  log("\nCookies expire in 30 minutes. Re-run to rotate. See docs/QA_PAYMENTS.md for the payment loop.");
  return seeded;
}

/** The fixed D-393 reviewer accounts; only these two are touched by reset-demo-accounts.ts. */
export const DEMO_ACCOUNTS = [
  { role: "seeker", openId: "reviewer_seeker", email: SANDBOX_SEEKER_EMAIL, name: "Demo seeker" },
  { role: "referrer", openId: "reviewer_referrer", email: SANDBOX_REFERRER_EMAIL, name: "Demo referrer" },
] as const;

/** The one labelled sandbox journey shown to reviewers after a reset; never real data (D-086/D-087). */
export const DEMO_JOURNEY = {
  jobTitle: "Demo referral — Product Designer",
  companyDomain: SANDBOX_DOMAIN,
  location: "Remote",
  seniority: "Mid",
  employmentType: "Full-time",
  workMode: "Remote",
  description: "Labelled sandbox demo journey for the SkipWait reviewer accounts. This is not a real company, job or referral.",
  personalPitch: "Demo journey (sandbox): I'd like to be referred for this Product Designer role. This is labelled sandbox data, not a real request.",
  referrerMessage: "Demo referral submitted (sandbox). This is the labelled demo journey, not a real company referral.",
  referenceId: "DEMO-SANDBOX-REFERRED",
} as const;

export type DemoJourneyIds = { seekerUserId: number; referrerUserId: number; jobId: number };
export type DemoJourneyEventIds = { requestId: number; referrerUserId: number };

const demoCreatedAt = (now: Date) => new Date(now.getTime() - 2 * 60 * 60_000);
const demoClaimedAt = (now: Date) => new Date(now.getTime() - 105 * 60_000);
const demoApprovedAt = (now: Date) => new Date(now.getTime() - 75 * 60_000);
const demoReferredAt = (now: Date) => new Date(now.getTime() - 30 * 60_000);

export function demoJourneyJobRow(now: Date): typeof jobs.$inferInsert {
  const createdAt = demoCreatedAt(now);
  return {
    title: DEMO_JOURNEY.jobTitle, referralRoleTitle: DEMO_JOURNEY.jobTitle, isPrivateReferral: true,
    company: DEMO_JOURNEY.companyDomain, location: DEMO_JOURNEY.location, seniority: DEMO_JOURNEY.seniority,
    employmentType: DEMO_JOURNEY.employmentType, workMode: DEMO_JOURNEY.workMode, description: DEMO_JOURNEY.description,
    targetRoleUrl: null, compatibilityHint: "Demo sandbox journey", publishedAt: createdAt, createdAt, updatedAt: createdAt,
  };
}

export function demoJourneyRequestRow(ids: DemoJourneyIds, now: Date): typeof referralRequests.$inferInsert {
  const createdAt = demoCreatedAt(now);
  return {
    jobId: ids.jobId, jobSeekerId: ids.seekerUserId, referrerId: ids.referrerUserId,
    personalPitch: DEMO_JOURNEY.personalPitch, status: "intro_made", revision: 3, waitingForCoverage: false,
    coverageVisibleAt: createdAt, referrerMessage: DEMO_JOURNEY.referrerMessage,
    createdAt, updatedAt: demoReferredAt(now),
  };
}

export function demoJourneyEventRows(ids: DemoJourneyEventIds, now: Date): Array<typeof referralTransitionEvents.$inferInsert> {
  return [
    { referralRequestId: ids.requestId, operationKey: `claim:${ids.referrerUserId}`, actorUserId: ids.referrerUserId, action: "claim", fromStatus: "pending", resultingStatus: "pending", resultingRevision: 1, createdAt: demoClaimedAt(now) },
    { referralRequestId: ids.requestId, operationKey: `review:${ids.referrerUserId}:approved`, actorUserId: ids.referrerUserId, action: "review", fromStatus: "pending", resultingStatus: "approved", resultingRevision: 2, vouchBasis: "profile_match", createdAt: demoApprovedAt(now) },
    { referralRequestId: ids.requestId, operationKey: `progress:${ids.referrerUserId}:intro_made`, actorUserId: ids.referrerUserId, action: "progress", fromStatus: "approved", resultingStatus: "intro_made", resultingRevision: 3, referenceId: DEMO_JOURNEY.referenceId, createdAt: demoReferredAt(now) },
  ];
}

/** The local e2e harness: NODE_ENV=test and a localhost database (scripts/e2e-server.mjs refuses any other host). */
export function isLocalSeedHarness(env: Record<string, string | undefined>): boolean {
  if (env.NODE_ENV !== "test" || !env.DATABASE_URL) return false;
  try { return ["127.0.0.1", "localhost"].includes(new URL(env.DATABASE_URL).hostname); } catch { return false; }
}

export type SeededStepUpDeps = Omit<ReferrerStepUpRouteDeps, "sendCode">;

/**
 * OPS-e2e-stepup-source (owner, 1 Jan 2027): the address one fictional person calls
 * the step-up handlers from.
 *
 * The handlers key one of their four rate-limit buckets on the caller's address
 * (`stepup-ip10m`, five sends per ten minutes then; thirty since REFER-stepup-ip-bucket,
 * `STEP_UP_IP_SENDS_PER_10_MIN` in server/referrerStepUpRoutes.ts). Every
 * journey in a run shares this machine, so while they all called from 127.0.0.1 that
 * bucket was a budget for the whole suite rather than for a caller. A push to main
 * collapses the suite into one job, and seven referral journeys failed there, one of
 * them on a 429 `step_up_rate_limited` (issue #7764).
 *
 * Each fictional person is its own caller, so each presents its own loopback address,
 * the way real people arrive from different addresses. Nothing about the limiter
 * changes - same buckets, same windows, same thresholds, and the per-email and
 * per-account buckets still bind the same person across the run. Only the identity the
 * harness presents stops being the artifact. Two emails may hash to one address; that
 * is harmless while no address carries five sends inside ten minutes, which is all the
 * bucket allows anyway.
 */
export function stepUpSourceAddress(email: string): string {
  // 127.0.0.0/8 is entirely loopback on Linux, so every address in it is local. The
  // range starts at .2 on purpose: .1 is the address the harness used to share, and
  // leaving it out makes a regression here show up as a shared bucket again.
  let hash = 0;
  for (const character of email) hash = (hash * 31 + (character.codePointAt(0) ?? 0)) >>> 0;
  return `127.0.0.${2 + (hash % 250)}`;
}

export type LoopbackPost = { status: number; ok: boolean; setCookie?: string; body: Record<string, unknown> };

/**
 * POST JSON to the loopback server in this process, from one caller's own address.
 * `fetch` cannot choose its source address, so this is node:http, which can.
 */
export function postJsonFrom(source: string, port: number, path: string, headers: Record<string, string>, body: object): Promise<LoopbackPost> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const call = httpRequest(
      { host: "127.0.0.1", port, path, method: "POST", localAddress: source, headers: { ...headers, "content-length": Buffer.byteLength(payload) } },
      response => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () => {
          let parsed: Record<string, unknown> = {};
          try { parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>; } catch { parsed = {}; }
          const status = response.statusCode ?? 0;
          const setCookie = response.headers["set-cookie"]?.[0];
          resolve({ status, ok: status >= 200 && status < 300, ...(setCookie ? { setCookie } : {}), body: parsed });
        });
      },
    );
    call.on("error", reject);
    call.end(payload);
  });
}

/**
 * OPS-e2e-stepup-cooldown (owner, 1 Jan 2027): the seeded referrer's step-up send waits out the
 * limiter's own cooldown instead of failing the server start.
 *
 * A shard starts the e2e server once per playwright config, and each start re-seeds the same three
 * fictional people. The second start's send for the same address lands inside `stepup-email30s` (one
 * send per 30 seconds), so the handler refuses it with 429 `step_up_rate_limited` and the whole shard
 * reports "Process from config.webServer was not able to start" - a red run that says nothing about
 * the commit. Observed on main at 4c381c61, shard 1: privacy-erasure's config seeded, ran 17 seconds,
 * and the next config's seed was refused.
 *
 * The limiter is right and stays exactly as it is - same buckets, same windows, same thresholds. The
 * harness is the caller with the wrong assumption: it asks again immediately and treats the refusal
 * as an error. So it waits the seconds the refusal names, then asks once more, and only a second
 * refusal stops the seed.
 */
const MAX_STEP_UP_COOLDOWN_WAIT_MS = 35_000;

export async function sendStepUpCodeWithCooldown(
  post: (path: string, body: object) => Promise<LoopbackPost>,
  path: string,
  body: object,
  log: (message: string) => void,
  wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
  attempts = 2,
): Promise<LoopbackPost> {
  for (let attempt = 1; ; attempt += 1) {
    const sent = await post(path, body);
    const cooldownRefusal = sent.status === 429 && sent.body.code === "step_up_rate_limited";
    if (!cooldownRefusal || attempt >= attempts) return sent;
    const asked = typeof sent.body.retryAfterSeconds === "number" ? sent.body.retryAfterSeconds : 30;
    const waitMs = Math.min(Math.max(asked, 1) * 1000 + 250, MAX_STEP_UP_COOLDOWN_WAIT_MS);
    log(`step-up: the limiter asked for ${asked}s before another code for ${String((body as { email?: string }).email ?? "this address")}; waiting ${Math.round(waitMs / 1000)}s, then asking once more`);
    await wait(waitMs);
  }
}

/**
 * D-057 §0b.8a: confirms the seeded referrer's work email inside its own seeded
 * session through the real step-up handlers, mounted on a loopback-only server
 * in this process. Delivery goes to an in-process outbox (the handlers' own
 * sendCode dependency), never a provider. The proof it leaves is the ordinary
 * account- and session-bound one a person gets; any refusal stops the seed.
 */
export async function stepUpSeededReferrer(input: { cookie: string; email: string }, deps: SeededStepUpDeps, log: (message: string) => void = console.log): Promise<{ deliveredTo: string; expiresAt: string }> {
  const outbox: Array<{ to: string; code: string }> = [];
  const app = express();
  app.use(express.json());
  registerReferrerStepUpRoutes(app, { ...deps, sendCode: async ({ to, code }) => { outbox.push({ to, code }); return { sent: true, reason: "sent" }; } });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve, reject) => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)).on("error", reject); });
  try {
    const port = (server.address() as AddressInfo).port;
    const headers = { "content-type": "application/json", cookie: `${COOKIE_NAME}=${input.cookie}` };
    // This person's own address, not the machine's (see stepUpSourceAddress).
    const post = (path: string, body: object) => postJsonFrom(stepUpSourceAddress(input.email), port, path, headers, body);
    const sent = await sendStepUpCodeWithCooldown(post, REFERRER_STEP_UP_SEND_PATH, { email: input.email }, log);
    if (!sent.ok || typeof sent.body.challengeId !== "string") throw new Error(`step-up send answered ${sent.status} ${String(sent.body.code ?? sent.body.error ?? "")}`.trim());
    // A re-signed cookie would be a different credential from the one the journeys use.
    const renewed = sent.setCookie;
    if (renewed && parseCookieHeader(renewed)[COOKIE_NAME]) throw new Error("step-up send re-signed the seeded session; the seeded cookie must already carry its session key");
    const mail = outbox.filter(message => message.to === input.email);
    if (outbox.length !== 1 || mail.length !== 1) throw new Error(`expected one captured code for ${input.email}, captured ${outbox.length}`);
    const verified = await post(REFERRER_STEP_UP_VERIFY_PATH, { challengeId: sent.body.challengeId, code: mail[0].code });
    if (!verified.ok || verified.body.verified !== true || typeof verified.body.expiresAt !== "string") throw new Error(`step-up verify answered ${verified.status} ${String(verified.body.code ?? verified.body.error ?? "")}`.trim());
    log(`step-up: ${input.email} confirmed in its seeded session (proof until ${verified.body.expiresAt})`);
    return { deliveredTo: mail[0].to, expiresAt: verified.body.expiresAt };
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

async function main() {
  const reset = process.argv.includes("--reset");
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required (local or staging database — never production billing data)");
  if (!process.env.JWT_SECRET || !process.env.VITE_APP_ID) throw new Error("JWT_SECRET and VITE_APP_ID are required to mint session cookies");
  const db = await getDb();
  if (!db) throw new Error("Database unavailable — check DATABASE_URL");
  const afterSeed = isLocalSeedHarness(process.env) ? async (seeded: SeededAccount[]) => {
    const referrer = seeded.find(account => account.openId === "test_referrer_qa");
    if (!referrer) throw new Error("the seeded referrer is missing");
    // The e2e server's own resolver (no WorkOS keys there): the identity and session key come from the verified cookie.
    await stepUpSeededReferrer({ cookie: referrer.cookie, email: referrer.email }, {
      resolveIdentity: async req => { const identity = await resolveDevIdentity(req); return identity ? { account: identity.account, ...(identity.sessionAmr ? { sessionAmr: identity.sessionAmr } : {}), ...(identity.sessionKey ? { sessionKey: identity.sessionKey } : {}) } : undefined; },
      recordActivity: async entry => { await recordOperationalActivity(entry); },
    });
  } : undefined;
  await seedTestAccounts({ db, createSessionToken: (openId, options) => sdk.createSessionToken(openId, options) }, { reset, afterSeed });
}

if (process.argv[1]?.endsWith("seed-test-accounts.ts")) {
  main().catch(error => {
    console.error("seed failed:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
