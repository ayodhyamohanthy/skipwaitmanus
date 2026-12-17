// ALERTS-referrer-joins (D-455, D-475): composed release proof on real MySQL 8.
//
// The released switch is read from source (ALERTS_DIGEST_ENABLED = true), never injected. The journey runs the
// shipped Express routes (early feature gate + CRUD + one-click unsubscribe) against the real store and MySQL,
// then the shipped hourly digest sweep with its default enabled seam; only the email provider is a captured stub.
// Fictional rows only, unique per run; no production host or address is reachable.
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import express from "express";
import supertest from "supertest";
import { expect, test } from "playwright/test";
import {
  canonicalPeople, catalogJobs, companies, companyDomains, companyJobSources, profiles,
  seekerAlertDigestReceipts, seekerAlerts, seekerJobAlerts, users,
} from "../drizzle/schema";
import {
  ALERTS_DIGEST_ENABLED, SEEKER_ALERT_UNSUBSCRIBE_PATH, SEEKER_JOB_ALERTS_PATH,
} from "../shared/seekerJobAlerts";

const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
const databaseName = target.pathname.replace(/^\//, "");
if (!["127.0.0.1", "localhost"].includes(target.hostname) || !/^skipwait(?:_[a-z0-9_]+)?$/.test(databaseName)) {
  throw new Error("Seeker job alerts release proof requires a local e2e database");
}
process.env.DATABASE_URL = target.href;
process.env.JWT_SECRET = "seeker-alerts-release-e2e-secret-only";

const SECRET = process.env.JWT_SECRET;
const NOW_MS = Date.parse("2026-12-14T10:00:00.000Z");
const NEXT_DAY_MS = Date.parse("2026-12-15T10:00:00.000Z");
const THIRD_DAY_MS = Date.parse("2026-12-16T10:00:00.000Z");
const ORIGIN = "https://skipwait.test";

type SentDigest = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  headers: Readonly<Record<string, string>>;
};

test("released digest: CRUD saves a search, one combined email a day sends the signed one-click link, and unsubscribe pauses it", async () => {
  expect(ALERTS_DIGEST_ENABLED, "ALERTS-referrer-joins releases the digest switch").toBe(true);

  const db = await import("../server/db");
  const { registerSeekerJobAlertsRoutes, seekerJobAlertsFeatureGateMiddleware } = await import("../server/seekerJobAlertsRoutes");
  const { createSeekerAlertsDigestSweep } = await import("../server/seekerJobAlertsSweep");
  const fx = await db.getDb();
  if (!fx) throw new Error("Local e2e MySQL is unavailable");

  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const seekerEmail = `alerts-seeker-${suffix}@example.invalid`;
  const otherEmail = `alerts-other-${suffix}@example.invalid`;
  const watchDomain = `kestrel-${suffix}.example`;
  const otherWatchDomain = `osprey-${suffix}.example`;
  const watchCompanyName = `Kestrel Fictional ${suffix}`;
  const jobCompanyName = `Cedar Fictional ${suffix}`;
  const watchCompanySlug = `kestrel-${suffix}`;
  const jobCompanySlug = `cedar-${suffix}`;

  // Fictional seeker (watched company + saved search) and a second person whose search never matches.
  const [seekerPerson] = await fx.insert(canonicalPeople).values({ normalizedVerifiedEmail: seekerEmail }).$returningId();
  const [seekerUser] = await fx.insert(users).values({
    openId: `alerts-seeker-${suffix}`, canonicalPersonId: seekerPerson.id, email: seekerEmail, name: "Fictional Seeker", loginMethod: "test_seed",
  }).$returningId();
  const [otherPerson] = await fx.insert(canonicalPeople).values({ normalizedVerifiedEmail: otherEmail }).$returningId();
  const [otherUser] = await fx.insert(users).values({
    openId: `alerts-other-${suffix}`, canonicalPersonId: otherPerson.id, email: otherEmail, name: "Fictional Other", loginMethod: "test_seed",
  }).$returningId();

  // Watched company with a verified insider who became reachable after the seeker's last notice.
  const [watchCompany] = await fx.insert(companies).values({
    slug: watchCompanySlug, name: watchCompanyName, initials: "KF", industry: "Software", location: "Remote",
    functions: "[]", blurb: "Fictional watched company.", status: "listed",
  }).$returningId();
  await fx.insert(companyDomains).values({ companyId: watchCompany.id, domain: watchDomain, isPrimary: true });
  const [referrerPerson] = await fx.insert(canonicalPeople).values({ normalizedVerifiedEmail: `insider-${suffix}@${watchDomain}` }).$returningId();
  const [referrerUser] = await fx.insert(users).values({
    openId: `alerts-insider-${suffix}`, canonicalPersonId: referrerPerson.id, email: `insider-${suffix}@${watchDomain}`, name: "Fictional Insider", loginMethod: "test_seed",
  }).$returningId();
  await fx.insert(profiles).values({
    userId: referrerUser.id, accountType: "referrer", workEmailDomain: watchDomain,
    workEmailVerifiedAt: new Date(NOW_MS - 60 * 60_000), paused: false, referralCapacity: 3,
  });
  await fx.insert(seekerAlerts).values({
    userId: seekerUser.id, companyDomain: watchDomain, paused: false, notifiedAt: new Date(NOW_MS - 24 * 60 * 60_000),
  });
  await fx.insert(seekerAlerts).values({
    userId: otherUser.id, companyDomain: otherWatchDomain, paused: false, notifiedAt: new Date(NOW_MS - 24 * 60 * 60_000),
  });

  // Verified company board with two open matching jobs; the second is indexed after the first digest.
  const [jobCompany] = await fx.insert(companies).values({
    slug: jobCompanySlug, name: jobCompanyName, initials: "CF", industry: "Software", location: "Bengaluru",
    functions: "[]", blurb: "Fictional job company.", status: "listed",
  }).$returningId();
  await fx.insert(companyDomains).values({ companyId: jobCompany.id, domain: `cedar-${suffix}.example`, isPrimary: true });
  const [source] = await fx.insert(companyJobSources).values({
    companyId: jobCompany.id, provider: "greenhouse", boardToken: `alerts-${suffix}`,
    evidenceUrl: `https://boards.greenhouse.io/alerts-${suffix}`, verifiedAt: new Date(NOW_MS - 3 * 60 * 60_000), status: "verified",
  }).$returningId();
  const [firstJob] = await fx.insert(catalogJobs).values({
    companyId: jobCompany.id, sourceId: source.id, externalId: `job-1-${suffix}`, title: "Senior Backend Engineer",
    rawLocation: "Bengaluru", locations: JSON.stringify(["Bengaluru"]), workMode: "hybrid", level: 5,
    applyUrl: `https://careers.example/${suffix}/job-1`, snippet: "Fictional first role.",
  }).$returningId();

  // The shipped early gate runs before the JSON parser, exactly as server/_core/index.ts mounts it.
  const app = express();
  app.use(seekerJobAlertsFeatureGateMiddleware);
  app.use(express.json());
  const resolveIdentity = async (req: express.Request) => {
    const id = Number(req.header("x-e2e-user"));
    return Number.isSafeInteger(id) && id > 0 ? { account: { id } } : undefined;
  };
  registerSeekerJobAlertsRoutes(app, {
    resolveIdentity,
    recordActivity: input => db.recordOperationalActivity(input),
  });
  const http = supertest(app);

  // 1. Real CRUD route -> store -> MySQL: create, list, idempotent replay, then a second person's own search.
  const idempotencyKey = randomUUID();
  const created = await http.post(SEEKER_JOB_ALERTS_PATH).set("x-e2e-user", String(seekerUser.id)).send({
    query: "Backend Engineer", location: "Bengaluru", workMode: "hybrid", companySlug: jobCompanySlug, idempotencyKey,
  });
  expect(created.status).toBe(201);
  expect(created.headers["cache-control"]).toBe("private, no-store");
  const alertId = Number((created.body as { alert: { id: number } }).alert.id);
  expect(Number.isSafeInteger(alertId) && alertId > 0).toBe(true);
  const replay = await http.post(SEEKER_JOB_ALERTS_PATH).set("x-e2e-user", String(seekerUser.id)).send({
    query: "Backend Engineer", location: "Bengaluru", workMode: "hybrid", companySlug: jobCompanySlug, idempotencyKey,
  });
  expect(replay.status).toBe(200);
  expect((replay.body as { alert: { id: number } }).alert.id).toBe(alertId);
  const listed = await http.get(SEEKER_JOB_ALERTS_PATH).set("x-e2e-user", String(seekerUser.id));
  expect(listed.status).toBe(200);
  expect((listed.body as { alerts: Array<{ id: number; query: string; companySlug: string }> }).alerts).toMatchObject([{ id: alertId, query: "Backend Engineer", companySlug: jobCompanySlug }]);
  const otherAlert = await http.post(SEEKER_JOB_ALERTS_PATH).set("x-e2e-user", String(otherUser.id)).send({
    query: "Marine Biologist", location: null, workMode: null, companySlug: null, idempotencyKey: randomUUID(),
  });
  expect(otherAlert.status).toBe(201);
  const otherAlertId = Number((otherAlert.body as { alert: { id: number } }).alert.id);
  const stored = await fx.select().from(seekerJobAlerts).where(eq(seekerJobAlerts.id, alertId));
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ canonicalPersonId: seekerPerson.id, userId: seekerUser.id, query: "Backend Engineer", companySlug: jobCompanySlug, paused: false });

  // The shipped sweep with its default enabled seam and the released switch on.
  const sent: SentDigest[] = [];
  const sweep = createSeekerAlertsDigestSweep({
    now: () => NOW_MS,
    sendEmail: async input => { sent.push(input); return { sent: true, reason: "sent" as const }; },
    origin: () => ORIGIN,
    placeMatcher: async location => (locations: readonly string[]) => locations.some(value => value.toLowerCase().includes(location.toLowerCase())),
  });

  // 2. First daily run: one combined email (arrival + job), signed RFC 8058 headers, markers advanced.
  const firstRun = await sweep({ nowMs: NOW_MS, windowKey: "2026-12-14T10:00Z" });
  expect(firstRun).toEqual({ processed: 1, failed: 0 });
  expect(sent).toHaveLength(1);
  const firstMessage = sent[0];
  if (!firstMessage) throw new Error("Expected the first digest email");
  expect(firstMessage.to).toBe(seekerEmail);
  expect(firstMessage.subject).toBe("1 new job match and 1 watched company with a verified insider");
  expect(firstMessage.text).toContain(watchCompanyName);
  expect(firstMessage.text).toContain(`${ORIGIN}/explore/${watchCompanySlug}`);
  expect(firstMessage.text).toContain(`Senior Backend Engineer — ${jobCompanyName}`);
  expect(firstMessage.text).toContain(`${ORIGIN}/jobs?job=${firstJob.id}`);
  expect(firstMessage.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  const firstLink = /^<(.+)>$/.exec(firstMessage.headers["List-Unsubscribe"] ?? "")?.[1];
  expect(firstLink).toBeTruthy();
  const firstToken = new URL(firstLink ?? "").searchParams.get("token");
  expect(firstToken).toBeTruthy();
  expect(firstMessage.text).toContain(`${ORIGIN}${SEEKER_ALERT_UNSUBSCRIBE_PATH}?token=`);
  expect(firstMessage.html).toContain("You get at most one digest email a day");

  const receiptsDayOne = await fx.select().from(seekerAlertDigestReceipts)
    .where(and(eq(seekerAlertDigestReceipts.canonicalPersonId, seekerPerson.id), eq(seekerAlertDigestReceipts.utcDay, "2026-12-14")));
  expect(receiptsDayOne).toHaveLength(1);
  expect(receiptsDayOne[0]).toMatchObject({ status: "sent", itemCount: 2, leaseOwner: null, leaseExpiresAt: null });
  const afterFirst = (await fx.select().from(seekerJobAlerts).where(eq(seekerJobAlerts.id, alertId)))[0];
  expect(afterFirst).toMatchObject({ lastMatchedJobId: firstJob.id });
  expect(afterFirst?.lastDigestAt).not.toBeNull();
  const watchAfterFirst = (await fx.select().from(seekerAlerts).where(eq(seekerAlerts.userId, seekerUser.id)))[0];
  expect(watchAfterFirst?.notifiedAt ? watchAfterFirst.notifiedAt.getTime() : 0).toBeGreaterThanOrEqual(NOW_MS);
  const otherReceiptsDayOne = await fx.select().from(seekerAlertDigestReceipts).where(eq(seekerAlertDigestReceipts.canonicalPersonId, otherPerson.id));
  expect(otherReceiptsDayOne, "zero matching items means zero email and zero receipt").toHaveLength(0);

  // 3. A later same-day run with a newer matching job still sends nothing: one digest per person per UTC day.
  const [secondJob] = await fx.insert(catalogJobs).values({
    companyId: jobCompany.id, sourceId: source.id, externalId: `job-2-${suffix}`, title: "Backend Engineer",
    rawLocation: "Bengaluru", locations: JSON.stringify(["Bengaluru"]), workMode: "hybrid", level: 4,
    applyUrl: `https://careers.example/${suffix}/job-2`, snippet: "Fictional second role.",
  }).$returningId();
  const sameDayRun = await sweep({ nowMs: NOW_MS + 60 * 60_000, windowKey: "2026-12-14T11:00Z" });
  expect(sameDayRun).toEqual({ processed: 0, failed: 0 });
  expect(sent).toHaveLength(1);

  // 4. Next UTC day: the second job is sent once; the first job is never repeated.
  const nextDayRun = await sweep({ nowMs: NEXT_DAY_MS, windowKey: "2026-12-15T10:00Z" });
  expect(nextDayRun).toEqual({ processed: 1, failed: 0 });
  expect(sent).toHaveLength(2);
  const secondMessage = sent[1];
  if (!secondMessage) throw new Error("Expected the next-day digest email");
  expect(secondMessage.subject).toBe("1 new job match on SkipWait");
  expect(secondMessage.text).toContain(`Backend Engineer — ${jobCompanyName}`);
  expect(secondMessage.text).toContain(`${ORIGIN}/jobs?job=${secondJob.id}`);
  expect(secondMessage.text).not.toContain(`${ORIGIN}/jobs?job=${firstJob.id}`);
  const secondLink = /^<(.+)>$/.exec(secondMessage.headers["List-Unsubscribe"] ?? "")?.[1];
  const secondToken = new URL(secondLink ?? "").searchParams.get("token");
  expect(secondToken).toBeTruthy();
  const receiptsDayTwo = await fx.select().from(seekerAlertDigestReceipts)
    .where(and(eq(seekerAlertDigestReceipts.canonicalPersonId, seekerPerson.id), eq(seekerAlertDigestReceipts.utcDay, "2026-12-15")));
  expect(receiptsDayTwo).toHaveLength(1);
  expect(receiptsDayTwo[0]).toMatchObject({ status: "sent", itemCount: 1 });
  const afterSecond = (await fx.select().from(seekerJobAlerts).where(eq(seekerJobAlerts.id, alertId)))[0];
  expect(afterSecond).toMatchObject({ lastMatchedJobId: secondJob.id });

  // 5. RFC 8058 one-click unsubscribe from the email token through the shipped route -> real MySQL.
  const oneClick = await http.post(`${SEEKER_ALERT_UNSUBSCRIBE_PATH}?token=${encodeURIComponent(secondToken ?? "")}`)
    .set("Content-Type", "application/x-www-form-urlencoded").send("List-Unsubscribe=One-Click");
  expect(oneClick.status).toBe(200);
  expect(oneClick.body).toEqual({ unsubscribed: true });
  expect(oneClick.headers["cache-control"]).toBe("private, no-store");
  expect(oneClick.headers["referrer-policy"]).toBe("no-referrer");
  expect(oneClick.headers["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
  const pausedAlert = (await fx.select().from(seekerJobAlerts).where(eq(seekerJobAlerts.id, alertId)))[0];
  expect(pausedAlert?.paused).toBe(true);
  const pausedWatch = (await fx.select().from(seekerAlerts).where(eq(seekerAlerts.userId, seekerUser.id)))[0];
  expect(pausedWatch?.paused).toBe(true);
  const otherUnchanged = (await fx.select().from(seekerJobAlerts).where(eq(seekerJobAlerts.id, otherAlertId)))[0];
  expect(otherUnchanged?.paused, "unsubscribe pauses only this canonical person").toBe(false);
  const otherWatchUnchanged = (await fx.select().from(seekerAlerts).where(eq(seekerAlerts.userId, otherUser.id)))[0];
  expect(otherWatchUnchanged?.paused).toBe(false);

  // Idempotent repeat and the GET confirmation page keep the same token authority and headers.
  const repeat = await http.post(`${SEEKER_ALERT_UNSUBSCRIBE_PATH}?token=${encodeURIComponent(secondToken ?? "")}`)
    .set("Content-Type", "application/x-www-form-urlencoded").send("List-Unsubscribe=One-Click");
  expect(repeat.status).toBe(200);
  expect(repeat.body).toEqual({ unsubscribed: true });
  const page = await http.get(`${SEEKER_ALERT_UNSUBSCRIBE_PATH}?token=${encodeURIComponent(secondToken ?? "")}`);
  expect(page.status).toBe(200);
  expect(page.headers["referrer-policy"]).toBe("no-referrer");
  expect(page.text).toContain("You&#39;re unsubscribed.");
  expect(page.text).toContain("You will no longer receive SkipWait job and company alerts.");
  expect(page.text).toContain("/alerts");

  // 6. After unsubscribe: a new matching job on a later day sends nothing to this person again.
  await fx.insert(catalogJobs).values({
    companyId: jobCompany.id, sourceId: source.id, externalId: `job-3-${suffix}`, title: "Backend Engineer",
    rawLocation: "Bengaluru", locations: JSON.stringify(["Bengaluru"]), workMode: "hybrid", level: 4,
    applyUrl: `https://careers.example/${suffix}/job-3`, snippet: "Fictional third role.",
  });
  const thirdDayRun = await sweep({ nowMs: THIRD_DAY_MS, windowKey: "2026-12-16T10:00Z" });
  expect(thirdDayRun).toEqual({ processed: 0, failed: 0 });
  expect(sent).toHaveLength(2);

  test.info().annotations.push({
    type: "ALERTS-referrer-joins proof",
    description: `database ${databaseName}; alert ${alertId}; emails ${sent.length}; receipts ${receiptsDayOne.length}+${receiptsDayTwo.length}; unsubscribe 200 idempotent; first token ${firstToken ? "signed" : "missing"}`,
  });
});
