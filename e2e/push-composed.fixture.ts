// PUSH-composed-proof (D-575, D-179, D-427/D-435): shared fixture for the isolated
// composed push journey. Real MySQL 8 with 0143, fictional non-sandbox accounts,
// synthetic VAPID keys and an in-process synthetic transport (no network call).
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import express, { type Express } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Worker } from "playwright";
import {
  canonicalPeople, companies, companyDomains, jobs, notifications, profiles,
  referralAttachments, referralRequests, tokenBalances, userBlocks, users,
  webPushDeliveries, webPushEvents, webPushRecipients, webPushSubscriptions,
} from "../drizzle/schema";
import * as db from "../server/db";
import { readPushConfig, type PushReadyConfig } from "../server/pushNotificationEndpoint";
import { registerPushNotificationRoutes } from "../server/pushNotificationRoutes";
import type { PushDb } from "../server/pushNotificationStore";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";

export const COMPOSED_SOURCE = readFileSync(new URL("../client/public/sw.js", import.meta.url), "utf8");
export const COMPOSED_FALLBACK = "Open SkipWait to check your updates.";
/** Fixed push clock so the UTC-day cap and quiet hours never depend on the wall clock. */
export const COMPOSED_AT = new Date("2026-12-16T12:00:00.000Z");
export const composedUuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export type ComposedIdentity = { userId: number; personId: number; chain: string };

export type ComposedIds = {
  suffix: string;
  companyId: number;
  companyName: string;
  domain: string;
  otherCompanyId: number;
  otherDomain: string;
  seeker: ComposedIdentity & { attachmentId: number; attachmentId2: number };
  referrerA: ComposedIdentity;
  referrerB: ComposedIdentity;
  referrerC: ComposedIdentity;
};

export type ComposedStack = { db: PushDb; ids: ComposedIds; cleanup: () => Promise<void> };

function testKeys() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" }) as { x?: string; y?: string; d?: string };
  return {
    publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x ?? "", "base64url"), Buffer.from(jwk.y ?? "", "base64url")]).toString("base64url"),
    privateKey: jwk.d ?? "",
  };
}

/** Synthetic ready configuration; fixed test-only key material, never a production key. */
export async function composedReadyConfig(): Promise<PushReadyConfig> {
  const keys = testKeys();
  const config = await readPushConfig({
    PUSH_VAPID_PUBLIC_KEY: keys.publicKey,
    PUSH_VAPID_PRIVATE_KEY: keys.privateKey,
    PUSH_ENDPOINT_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  }, true);
  if (config.state !== "ready") throw new Error("composed push test configuration not ready");
  return config;
}

export type SyntheticPushCall = {
  url: string;
  authorization: string;
  ttl: string | null;
  urgency: string | null;
  body: unknown;
};

/** Synthetic VAPID transport: records the zero-body request and answers 201 without any network call. */
export function syntheticPushTransport(status = 201) {
  const calls: SyntheticPushCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    calls.push({
      url: String(input),
      authorization: headers.get("authorization") ?? "",
      ttl: headers.get("ttl"),
      urgency: headers.get("urgency"),
      body: init?.body ?? null,
    });
    return new Response(null, { status });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const PAST = new Date("2020-01-01T00:00:00.000Z");

async function insertPerson(database: PushDb, input: { openId: string; email: string; name: string; accountType: "job_seeker" | "referrer"; workEmailDomain?: string }) {
  const [person] = await database.insert(canonicalPeople).values({ suspended: false, sessionsValidAfter: PAST }).$returningId();
  if (!person) throw new Error("composed fixture: canonical person insert failed");
  const [user] = await database.insert(users).values({
    openId: input.openId, canonicalPersonId: person.id, name: input.name, email: input.email,
    loginMethod: "test_seed", suspended: false, sessionsValidAfter: PAST,
  }).$returningId();
  if (!user) throw new Error("composed fixture: user insert failed");
  await database.insert(profiles).values({
    userId: user.id, accountType: input.accountType, isOnboarded: true, paused: false,
    referralCapacity: 5, notifyNewAsk: true,
    ...(input.workEmailDomain ? { workEmailDomain: input.workEmailDomain, workEmailVerifiedAt: new Date("2026-12-01T00:00:00.000Z") } : {}),
  });
  return { userId: user.id, personId: person.id, chain: randomUUID() };
}

/**
 * Seeds fictional non-sandbox accounts and a listed fictional company in the prepared local
 * e2e database, runs the journey, then removes every row it created (children first).
 */
export async function withComposedStack(run: (stack: ComposedStack) => Promise<void>): Promise<void> {
  const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["127.0.0.1", "localhost"].includes(target.hostname)) throw new Error("Composed push proof requires local MySQL");
  process.env.DATABASE_URL = target.href;
  const database = await db.getDb();
  if (!database) throw new Error("Local e2e MySQL is unavailable");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const companyName = `Fictional Composed ${suffix}`;
  const domain = `composed-${suffix}.example`;
  const otherDomain = `other-${suffix}.example`;
  const userIds: number[] = [];
  const personIds: number[] = [];
  const companyIds: number[] = [];
  try {
    const [company] = await database.insert(companies).values({
      slug: `composed-${suffix}`, name: companyName, initials: "FC", industry: "Software",
      location: "Remote", functions: "[]", blurb: "Fictional company for the composed push proof", status: "listed",
    }).$returningId();
    const [otherCompany] = await database.insert(companies).values({
      slug: `composed-other-${suffix}`, name: `Fictional Other ${suffix}`, initials: "FO", industry: "Software",
      location: "Remote", functions: "[]", blurb: "Fictional other company for the composed push proof", status: "listed",
    }).$returningId();
    if (!company || !otherCompany) throw new Error("composed fixture: company insert failed");
    companyIds.push(company.id, otherCompany.id);
    await database.insert(companyDomains).values([
      { companyId: company.id, domain, isPrimary: true },
      { companyId: otherCompany.id, domain: otherDomain, isPrimary: true },
    ]);

    const seeker = await insertPerson(database, { openId: `composed-seeker-${suffix}`, email: `seeker-${suffix}@example.invalid`, name: "Fictional Seeker", accountType: "job_seeker" });
    const referrerA = await insertPerson(database, { openId: `composed-referrer-a-${suffix}`, email: `referrer-a-${suffix}@${domain}`, name: "Fictional Referrer A", accountType: "referrer", workEmailDomain: domain });
    const referrerB = await insertPerson(database, { openId: `composed-referrer-b-${suffix}`, email: `referrer-b-${suffix}@${domain}`, name: "Fictional Referrer B", accountType: "referrer", workEmailDomain: domain });
    const referrerC = await insertPerson(database, { openId: `composed-referrer-c-${suffix}`, email: `referrer-c-${suffix}@${otherDomain}`, name: "Fictional Referrer C", accountType: "referrer", workEmailDomain: otherDomain });
    for (const person of [seeker, referrerA, referrerB, referrerC]) { userIds.push(person.userId); personIds.push(person.personId); }

    await database.insert(tokenBalances).values({
      userId: seeker.userId, role: "job_seeker", plan: "free", balance: 0,
      monthlyAllowance: 3, monthlyCreditsRemaining: 3, monthlyCycleKey: currentMonthlyCycleKey(new Date()),
      // FIRST-REQUEST-FREE: this journey sends a second request, so its seeker is a returning carded account.
      cardValidatedAt: new Date(),
    });
    const [attachment] = await database.insert(referralAttachments).values({
      ownerId: seeker.userId, fileName: "fictional-resume.pdf", fileKey: `composed/${suffix}/resume`,
      mimeType: "application/pdf", fileSize: 20,
    }).$returningId();
    const [attachment2] = await database.insert(referralAttachments).values({
      ownerId: seeker.userId, fileName: "fictional-resume-2.pdf", fileKey: `composed/${suffix}/resume-2`,
      mimeType: "application/pdf", fileSize: 20,
    }).$returningId();
    if (!attachment || !attachment2) throw new Error("composed fixture: attachment insert failed");

    const ids: ComposedIds = {
      suffix, companyId: company.id, companyName, domain, otherCompanyId: otherCompany.id, otherDomain,
      seeker: { ...seeker, attachmentId: attachment.id, attachmentId2: attachment2.id }, referrerA, referrerB, referrerC,
    };
    await run({ db: database, ids, cleanup: async () => { /* cleanup runs in finally below */ } });
  } finally {
    await cleanupComposed(database, { userIds, personIds, companyIds, domain });
  }
}

async function cleanupComposed(database: PushDb, input: { userIds: number[]; personIds: number[]; companyIds: number[]; domain: string }) {
  const { userIds, personIds, companyIds, domain } = input;
  if (!userIds.length || !personIds.length) return;
  const subscriptions = await database.select({ id: webPushSubscriptions.id }).from(webPushSubscriptions).where(inArray(webPushSubscriptions.canonicalPersonId, personIds));
  const subscriptionIds = subscriptions.map(row => row.id);
  if (subscriptionIds.length) await database.delete(webPushDeliveries).where(inArray(webPushDeliveries.subscriptionId, subscriptionIds));
  await database.delete(webPushEvents).where(inArray(webPushEvents.canonicalPersonId, personIds));
  await database.delete(webPushRecipients).where(inArray(webPushRecipients.canonicalPersonId, personIds));
  await database.delete(webPushSubscriptions).where(inArray(webPushSubscriptions.canonicalPersonId, personIds));
  await database.delete(notifications).where(inArray(notifications.userId, userIds));
  const requests = await database.select({ id: referralRequests.id, jobId: referralRequests.jobId }).from(referralRequests).where(inArray(referralRequests.jobSeekerId, userIds));
  const requestIds = requests.map(row => row.id);
  if (requestIds.length) await database.delete(referralRequests).where(inArray(referralRequests.id, requestIds));
  const jobIds = requests.map(row => row.jobId).filter((id): id is number => typeof id === "number");
  if (jobIds.length) await database.delete(jobs).where(inArray(jobs.id, jobIds));
  await database.delete(jobs).where(eq(jobs.company, domain));
  await database.delete(referralAttachments).where(inArray(referralAttachments.ownerId, userIds));
  await database.delete(tokenBalances).where(inArray(tokenBalances.userId, userIds));
  await database.delete(userBlocks).where(inArray(userBlocks.blockerUserId, userIds));
  await database.delete(userBlocks).where(inArray(userBlocks.blockedUserId, userIds));
  await database.delete(profiles).where(inArray(profiles.userId, userIds));
  if (companyIds.length) await database.delete(companyDomains).where(inArray(companyDomains.companyId, companyIds));
  if (companyIds.length) await database.delete(companies).where(inArray(companies.id, companyIds));
  await database.delete(users).where(inArray(users.id, userIds));
  await database.delete(canonicalPeople).where(inArray(canonicalPeople.id, personIds));
}

export type PreviewHit = {
  body: unknown;
  contentType: string | undefined;
  status: number;
  cacheControl: string;
  origin: string | undefined;
  secFetchSite: string | undefined;
};

export type ComposedAppInput = {
  db: PushDb;
  config: PushReadyConfig;
  now: () => Date;
  identities: Record<string, ComposedIdentity>;
  hits: PreviewHit[];
  seekerUserId: number;
};

/** Real Express push routes plus the shipped service worker and the two fixed destinations. */
export function composedApp(input: ComposedAppInput): Express {
  const app = express();
  app.get("/sw.js", (_req, res) => { res.type("application/javascript").send(COMPOSED_SOURCE); });
  const shell = new Set(["/offline", "/manifest.webmanifest", "/brand/favicon.svg", "/brand/icon-192.png", "/brand/icon-512.png", "/brand/icon-maskable.png"]);
  app.use((req, res, next) => { if (req.method === "GET" && shell.has(req.path)) { res.type("text/plain").send("ok"); return; } next(); });
  const page = (heading: string, extra = "") => `<!doctype html><html><body><h1>${heading}</h1>${extra}<script>
    navigator.serviceWorker.register('/sw.js').then(() => { document.documentElement.dataset.swReady = 'true'; });
  </script></body></html>`;
  app.get("/", (_req, res) => { res.type("text/html").send(page("Push composed proof")); });
  app.get("/queue", (_req, res) => { res.type("text/html").send(page("Queue")); });
  app.get("/alerts", async (req, res) => {
    const cookie = /(?:^|;\s*)pushcomposed=([A-Za-z]+)(?:;|$)/.exec(req.headers.cookie ?? "")?.[1] ?? "";
    const identity = input.identities[cookie];
    let status = "signed_out";
    if (identity && identity.userId === input.seekerUserId) {
      const latest = (await input.db.select({ status: referralRequests.status }).from(referralRequests)
        .where(eq(referralRequests.jobSeekerId, input.seekerUserId)).orderBy(desc(referralRequests.id)).limit(1))[0];
      status = latest?.status ?? "none";
    }
    res.type("text/html").send(page("Alerts", `<p data-testid="seeker-status">${status}</p>`));
  });
  app.use((req, res, next) => {
    if (req.path === "/api/push/preview") {
      res.on("finish", () => {
        input.hits.push({
          body: req.body, contentType: req.headers["content-type"], status: res.statusCode,
          cacheControl: String(res.getHeader("cache-control") ?? ""), origin: req.headers.origin,
          secFetchSite: req.headers["sec-fetch-site"],
        });
      });
    }
    next();
  });
  registerPushNotificationRoutes(app, {
    resolveIdentity: async req => {
      const cookie = /(?:^|;\s*)pushcomposed=([A-Za-z]+)(?:;|$)/.exec(req.headers.cookie ?? "")?.[1] ?? "";
      const identity = input.identities[cookie];
      return identity ? { account: { id: identity.userId }, sessionKey: `app:${identity.chain}` } : undefined;
    },
    config: async () => input.config,
    database: async () => input.db,
    now: input.now,
  });
  return app;
}

export type Shown = { title: string; body: unknown; destination: unknown };

export async function seedBinding(worker: Worker, subscriptionId: string, generation: number) {
  await worker.evaluate(async binding => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("skipwait-push", 1);
      request.onupgradeneeded = () => { try { request.result.createObjectStore("binding"); } catch { /* already created */ } };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction("binding", "readwrite");
      transaction.objectStore("binding").put(binding, "current");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  }, { subscriptionId, generation });
}

export async function deliverPush(worker: Worker, payload: string): Promise<Shown[]> {
  return worker.evaluate(async data => {
    const scope = self as unknown as { __pushComposedShown?: Shown[] };
    scope.__pushComposedShown = [];
    const registration = self.registration;
    const original = registration.showNotification.bind(registration);
    registration.showNotification = async (title, options) => {
      const shaped = options as { body?: unknown; data?: { destination?: unknown } } | undefined;
      scope.__pushComposedShown!.push({ title, body: shaped?.body ?? null, destination: shaped?.data?.destination ?? null });
    };
    try {
      const event = new Event("push") as Event & { data?: { text: () => string }; waitUntil?: (promise: Promise<unknown>) => void };
      event.data = { text: () => data };
      let pending: Promise<unknown> | undefined;
      event.waitUntil = promise => { pending = promise; };
      self.dispatchEvent(event);
      if (pending) await pending;
      return scope.__pushComposedShown;
    } finally {
      registration.showNotification = original;
    }
  }, payload);
}

export async function clickPush(worker: Worker, destination: string | undefined) {
  await worker.evaluate(async target => {
    // A synthetic NotificationEvent has no user activation, so Chromium refuses WindowClient.focus().
    // Wrap only focus in this same worker evaluation so the worker's real matchAll/navigate path runs.
    const scope = self as unknown as { __pushComposedFocusWrapped?: boolean };
    if (!scope.__pushComposedFocusWrapped) {
      scope.__pushComposedFocusWrapped = true;
      const original = self.clients.matchAll.bind(self.clients);
      self.clients.matchAll = (async options => (await original(options)).map(client => ({
        url: client.url,
        focus: async () => { try { await client.focus(); } catch { /* synthetic click has no user activation */ } },
        navigate: (url: string) => client.navigate(url),
      }))) as unknown as typeof self.clients.matchAll;
    }
    const event = new Event("notificationclick") as Event & { notification?: unknown; waitUntil?: (promise: Promise<unknown>) => void };
    event.notification = { close: () => undefined, data: target === undefined ? undefined : { destination: target } };
    let pending: Promise<unknown> | undefined;
    event.waitUntil = promise => { pending = promise; };
    self.dispatchEvent(event);
    if (pending) await pending;
  }, destination);
}

export async function blockPair(database: PushDb, blockerUserId: number, blockedUserId: number) {
  await database.insert(userBlocks).values({ blockerUserId, blockedUserId, reason: "composed proof" });
}

export async function unblockPair(database: PushDb, blockerUserId: number, blockedUserId: number) {
  await database.delete(userBlocks).where(and(eq(userBlocks.blockerUserId, blockerUserId), eq(userBlocks.blockedUserId, blockedUserId)));
}
