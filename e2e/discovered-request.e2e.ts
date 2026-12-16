// D-423 real-MySQL acceptance. Only discovery's upstream HTTP is a deterministic fixture;
// admission transactions, unique indexes, quota row locks, requests and delivery are real.
// SEARCH-worldwide-request-release (D-431) adds the released routes themselves: the referral POST and the
// administrator's additions list, wired to the real database functions with the shipped switch.
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import express from "express";
import supertest from "supertest";
import { test, expect } from "playwright/test";
import { companies, companyDomains, jobs, notifications, operationalActivityLogs, profiles, referralAttachments, referralAvailabilitySlots, referralRequests, tokenBalances, tokenTransactions, users } from "../drizzle/schema";
import { adminCompanyListResponseSchema, DISCOVERED_REQUEST_ENABLED } from "../shared/companies";
import { SANDBOX_DOMAIN, SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { addDiscoveredCompany, DiscoveredCompanyAddError } from "../server/discoveredCompanyAdd";
import { registerCompanyDirectoryRoutes } from "../server/companyDirectoryRoutes";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "../server/privateReferralRoutes";
import * as db from "../server/db";

const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/skipwait") throw new Error("Discovered-request QA requires the local e2e database");
process.env.DATABASE_URL = target.href;

type Pick = { name: string; domain: string };

/** Wikidata is the only upstream discovery reads; anything else fails the journey. Returns the restore. */
function stubWikidata(picked: readonly Pick[]): () => void {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname !== "www.wikidata.org") throw new Error("Unexpected network request during isolated discovery QA");
    if (url.searchParams.get("action") === "wbsearchentities") {
      const index = picked.findIndex(company => company.name === url.searchParams.get("search"));
      const item = picked[index];
      return Response.json({ search: item ? [{ id: `Q${800000 + index}`, label: item.name }] : [] });
    }
    const ids = url.searchParams.get("ids")?.split("|") ?? [];
    return Response.json({ entities: Object.fromEntries(picked.flatMap((company, index) => ids.includes(`Q${800000 + index}`) ? [[`Q${800000 + index}`, {
      labels: { en: { value: company.name } },
      claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q783794" } } } }], P856: [{ mainsnak: { datavalue: { value: `https://${company.domain}` } } }] },
    }]] : [])) });
  };
  return () => { globalThis.fetch = originalFetch; };
}

test("same-domain races add once, durable quotas hold, and a linkless request spends only on verified delivery", async () => {
  const fx = await db.getDb();
  if (!fx) throw new Error("Local e2e MySQL is unavailable");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const picked = Array.from({ length: 7 }, (_, index) => ({ name: `Fictional Worldwide ${suffix} ${index}`, domain: `worldwide-${suffix}-${index}.example` }));
  const first = picked[0];
  if (!first) throw new Error("Missing fictional discovery fixture");
  const originalBanded = process.env.BANDED_SALES_ENABLED;
  process.env.BANDED_SALES_ENABLED = "false";
  const restoreFetch = stubWikidata(picked);
  const ownedUserIds: number[] = [];
  try {
    for (const role of ["seeker", "rival", "employee"]) {
      const [row] = await fx.insert(users).values({ openId: `worldwide-${role}-${suffix}`, email: `${role}-${suffix}@example.invalid`, name: `Fictional ${role}`, loginMethod: "test_seed" }).$returningId();
      if (!row) throw new Error("Fictional user insert failed");
      ownedUserIds.push(row.id);
    }
    const [seeker, rival, employee] = ownedUserIds;
    if (!seeker || !rival || !employee) throw new Error("Missing fictional users");

    const admitted = await Promise.all([addDiscoveredCompany(seeker, first), addDiscoveredCompany(rival, first)]);
    expect(admitted[0]).toEqual(admitted[1]);
    const owners = await fx.select().from(companyDomains).where(eq(companyDomains.domain, first.domain));
    expect(owners).toHaveLength(1);
    const additions = await fx.select().from(operationalActivityLogs).where(and(eq(operationalActivityLogs.action, "company_referral.company_discovered_added"), eq(operationalActivityLogs.companyDomain, first.domain)));
    expect(additions).toHaveLength(1);
    const quotaOwner = additions[0]?.actorUserId;
    if (!quotaOwner) throw new Error("Admission did not record its successful actor");
    for (const pick of picked.slice(1, 4)) await addDiscoveredCompany(quotaOwner, pick);
    // Four additions stand. Two simultaneous new domains have room for exactly one more.
    const quotaRace = await Promise.allSettled(picked.slice(4, 6).map(pick => addDiscoveredCompany(quotaOwner, pick)));
    expect(quotaRace.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const refusal = quotaRace.find(result => result.status === "rejected");
    expect(refusal?.status === "rejected" && refusal.reason instanceof DiscoveredCompanyAddError && refusal.reason.status).toBe(429);
    expect(await fx.select().from(operationalActivityLogs).where(and(eq(operationalActivityLogs.action, "company_referral.company_discovered_added"), eq(operationalActivityLogs.actorUserId, quotaOwner)))).toHaveLength(5);
    expect(await addDiscoveredCompany(quotaOwner, first)).toEqual(admitted[0]);

    const now = new Date();
    await fx.insert(tokenBalances).values({ userId: seeker, role: "job_seeker", plan: "free", balance: 0, monthlyAllowance: 3, monthlyCreditsRemaining: 2, monthlyCycleKey: currentMonthlyCycleKey(now) });
    const [document] = await fx.insert(referralAttachments).values({ ownerId: seeker, fileName: "fictional-resume.pdf", fileKey: `worldwide/${suffix}/resume`, mimeType: "application/pdf", fileSize: 20 }).$returningId();
    if (!document) throw new Error("Fictional resume insert failed");
    const input = { selectedCompany: { name: admitted[0].name, domains: admitted[0].domains }, openCompanyRequest: true, personalPitch: "I build reliable systems and would like to join your engineering team.", attachmentIds: [document.id], idempotencyKey: `worldwide-${suffix}`, expectedCoverage: "waiting_for_company_coverage" as const };
    const created = await db.createCompanyReferralRequest(seeker, input);
    expect(created).toMatchObject({ coverageStatus: "waiting_for_company_coverage", notifiedEmployees: 0, remainingTokens: 2 });
    const spends = () => fx.select().from(tokenTransactions).where(and(eq(tokenTransactions.userId, seeker), eq(tokenTransactions.kind, "credit_spend")));
    expect(await spends()).toEqual([]);
    expect((await db.createCompanyReferralRequest(seeker, input)).replayed).toBe(true);
    const [requestRow] = await fx.select().from(referralRequests).where(eq(referralRequests.id, created.requestId));
    expect(requestRow).toMatchObject({ waitingForCoverage: true, debitTransactionId: null });
    expect(await fx.select().from(jobs).where(eq(jobs.id, requestRow.jobId))).toMatchObject([{ targetRoleUrl: "", title: "Open referral request", company: first.domain }]);

    await fx.insert(profiles).values({ userId: employee, accountType: "referrer", workEmailDomain: null, workEmailVerifiedAt: null, paused: false, referralCapacity: 3 });
    await db.saveVerifiedWorkEmail(employee, `employee@${first.domain}`);
    expect(await fx.select().from(referralRequests).where(eq(referralRequests.id, created.requestId))).toMatchObject([{ waitingForCoverage: false, referrerId: employee }]);
    expect(await spends()).toMatchObject([{ tokenCount: -1, idempotencyKey: `ask-delivery:${created.requestId}#1` }]);
    await db.tryDeliverWaitingAsk(created.requestId, Date.now());
    expect(await spends()).toHaveLength(1);
    test.info().annotations.push({ type: "D-423 MySQL proof", description: "same-domain race: one owner/audit; quota race: one fifth addition/one 429; send: zero debits; employee verification: one keyed debit; replay: still one" });
  } finally {
    restoreFetch();
    if (originalBanded === undefined) delete process.env.BANDED_SALES_ENABLED;
    else process.env.BANDED_SALES_ENABLED = originalBanded;
    if (ownedUserIds.length) {
      await fx.delete(operationalActivityLogs).where(inArray(operationalActivityLogs.actorUserId, ownedUserIds));
      await fx.delete(users).where(inArray(users.id, ownedUserIds));
    }
    const domains = picked.map(company => company.domain);
    await fx.delete(jobs).where(inArray(jobs.company, domains));
    const discovered = await fx.select({ companyId: companyDomains.companyId }).from(companyDomains).where(inArray(companyDomains.domain, domains));
    if (discovered.length) await fx.delete(companies).where(inArray(companies.id, discovered.map(row => row.companyId)));
  }
});

const unused = async (): Promise<never> => { throw new Error("Unexpected route dependency in the discovered-request journey"); };

/**
 * The released routes over HTTP, in process: the real referral POST (admission, creator, audit) and the real
 * administrator additions list, each on the real database functions. Identity is a header naming a fictional
 * account this journey created; the switch is the shipped one, never injected.
 */
function releasedRoutes(roles: ReadonlyMap<number, "user" | "admin">) {
  const app = express();
  // The routes write their audit rows without awaiting them; the journey settles every write before cleanup.
  const writes: Promise<unknown>[] = [];
  const recordActivity = (input: Parameters<typeof db.recordOperationalActivity>[0]) => { const write = db.recordOperationalActivity(input); writes.push(write); return write; };
  app.use(express.json());
  const resolveIdentity = async (req: express.Request) => {
    const id = Number(req.header("x-e2e-user"));
    const role = roles.get(id);
    return role ? { account: { id, openId: `e2e-${id}`, role } } : undefined;
  };
  const deps: PrivateReferralRouteDeps = {
    resolveIdentity, dataUrlToBuffer: () => { throw new Error("Unexpected document parser"); }, sanitizeDocumentName: () => { throw new Error("Unexpected document name"); },
    storagePut: unused, storageGetSignedUrl: unused, createReferralAttachment: unused,
    getAccessibleReferralAttachment: db.getAccessibleReferralAttachment,
    saveVerifiedWorkEmail: unused, listCompanyReferralInbox: unused, claimCompanyReferralRequest: unused,
    extendReferredDeadlineTx: unused, stepBackFromReferral: unused, confirmReferredBySeeker: unused, lapseReferredTx: unused,
    getClaimedCompanyReferralDetail: unused, listPublicCompanyOpportunities: unused, publishCompanyOpportunity: unused,
    createCompanyReferralRequest: db.createCompanyReferralRequest,
    listJobSeekerCompanyReferrals: db.listJobSeekerCompanyReferrals,
    recordActivity,
  };
  registerPrivateReferralRoutes(app, deps);
  registerCompanyDirectoryRoutes(app, { resolveIdentity, recordActivity });
  return { http: supertest(app), settle: () => Promise.allSettled(writes) };
}

test("the released route admits a company only from its verified official domain, the request waits free, the admin sees the addition, and the demo seeker's request waits too", async () => {
  expect(DISCOVERED_REQUEST_ENABLED, "D-431 released the worldwide request switch").toBe(true);
  const fx = await db.getDb();
  if (!fx) throw new Error("Local e2e MySQL is unavailable");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const real: Pick = { name: `Fictional Released ${suffix}`, domain: `released-${suffix}.example` };
  const sandbox: Pick = { name: `Fictional Sandbox ${suffix}`, domain: `sandbox-${suffix}.example` };
  const originalBanded = process.env.BANDED_SALES_ENABLED;
  process.env.BANDED_SALES_ENABLED = "false";
  const restoreFetch = stubWikidata([real, sandbox]);
  const ownedUserIds: number[] = [];
  const createdDemoIds: number[] = [];
  const roles = new Map<number, "user" | "admin">();
  const { http, settle } = releasedRoutes(roles);
  try {
    const account = async (openId: string, email: string, role: "user" | "admin" = "user") => {
      const [row] = await fx.insert(users).values({ openId, email, name: "Fictional account", loginMethod: "test_seed", role }).$returningId();
      if (!row) throw new Error("Fictional user insert failed");
      ownedUserIds.push(row.id);
      return row.id;
    };
    const seeker = await account(`released-seeker-${suffix}`, `seeker-${suffix}@example.invalid`);
    const admin = await account(`released-admin-${suffix}`, `admin-${suffix}@example.invalid`, "admin");
    // The demo accounts as on production: the demo referrer exists, verified at its own sandbox domain.
    const demo = async (email: string) => {
      const [existing] = await fx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      if (existing) return existing.id;
      const id = await account(`reviewer-${email}-${suffix}`, email);
      createdDemoIds.push(id);
      return id;
    };
    const demoSeeker = await demo(SANDBOX_SEEKER_EMAIL);
    const demoReferrer = await demo(SANDBOX_REFERRER_EMAIL);
    if (createdDemoIds.includes(demoReferrer)) {
      await fx.insert(profiles).values({ userId: demoReferrer, accountType: "referrer", workEmailDomain: SANDBOX_DOMAIN, workEmailVerifiedAt: new Date(), paused: false, referralCapacity: 3 });
    }
    const now = new Date();
    for (const userId of [seeker, demoSeeker]) {
      await fx.insert(tokenBalances).values({ userId, role: "job_seeker", plan: "free", balance: 0, monthlyAllowance: 3, monthlyCreditsRemaining: 2, monthlyCycleKey: currentMonthlyCycleKey(now) }).onDuplicateKeyUpdate({ set: { userId } });
    }
    const resume = async (ownerId: number, name: string) => {
      const [row] = await fx.insert(referralAttachments).values({ ownerId, fileName: `${name}.pdf`, fileKey: `released/${suffix}/${name}`, mimeType: "application/pdf", fileSize: 20 }).$returningId();
      if (!row) throw new Error("Fictional resume insert failed");
      return row.id;
    };
    roles.set(seeker, "user").set(admin, "admin").set(demoSeeker, "user");
    const send = (userId: number, pick: Pick, attachmentId: number, key: string) => http.post("/api/company-referrals")
      .set("x-e2e-user", String(userId)).set("Idempotency-Key", key)
      .send({ discoveredCompany: pick, attachmentIds: [attachmentId], candidateMessage: "I build reliable systems and would like to join your engineering team." });
    const ownedDomain = (domain: string) => fx.select().from(companyDomains).where(eq(companyDomains.domain, domain));
    const spends = (userId: number) => fx.select().from(tokenTransactions).where(and(eq(tokenTransactions.userId, userId), eq(tokenTransactions.kind, "credit_spend")));

    // 1. A forged official domain is refused before any directory row exists.
    const seekerResume = await resume(seeker, "seeker-resume");
    const forged = await send(seeker, { name: real.name, domain: `forged-${suffix}.example` }, seekerResume, `released-forged-${suffix}`);
    expect(forged.status).toBe(400);
    expect(forged.body.code).toBe("discovered_company_unverified_domain");
    expect(await ownedDomain(`forged-${suffix}.example`)).toEqual([]);
    expect(await ownedDomain(real.domain)).toEqual([]);

    // 2. The real pick: admitted once from the discovered official domain, and the request waits free.
    const wallet = () => fx.select({ remaining: tokenBalances.monthlyCreditsRemaining, balance: tokenBalances.balance }).from(tokenBalances).where(and(eq(tokenBalances.userId, seeker), eq(tokenBalances.role, "job_seeker")));
    const walletBefore = await wallet();
    const sent = await send(seeker, real, seekerResume, `released-real-${suffix}`);
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect(sent.body).toMatchObject({ companyDomain: real.domain, coverageStatus: "waiting_for_company_coverage", notifiedEmployees: 0 });
    const owners = await ownedDomain(real.domain);
    expect(owners).toMatchObject([{ isPrimary: true }]);
    const [company] = await fx.select().from(companies).where(eq(companies.id, owners[0]?.companyId ?? 0));
    expect(company).toMatchObject({ name: real.name, status: "listed" });
    const [request] = await fx.select().from(referralRequests).where(eq(referralRequests.id, sent.body.requestId));
    expect(request).toMatchObject({ jobSeekerId: seeker, waitingForCoverage: true, referrerId: null, debitTransactionId: null });
    expect(await spends(seeker)).toEqual([]);
    expect(await wallet()).toEqual(walletBefore);
    expect(await fx.select().from(referralAvailabilitySlots).where(eq(referralAvailabilitySlots.referralRequestId, request?.id ?? 0))).toEqual([]);

    // 3. The administrator sees the addition; nobody else may read the list.
    expect((await http.get("/api/admin/companies/discovered").set("x-e2e-user", String(seeker))).status).toBe(403);
    const listed = await http.get("/api/admin/companies/discovered").set("x-e2e-user", String(admin));
    expect(listed.status).toBe(200);
    expect(listed.headers["cache-control"]).toBe("private, no-store");
    const additions = adminCompanyListResponseSchema.parse(listed.body).companies;
    expect(additions.filter(row => row.primaryDomain === real.domain)).toMatchObject([{ name: real.name, status: "listed", openToReferrals: false }]);

    // 4. The demo seeker, with the demo referrer present: the request waits free and reaches nobody.
    const demoNoticesBefore = (await fx.select({ id: notifications.id }).from(notifications).where(eq(notifications.userId, demoReferrer))).length;
    const demoSpendsBefore = (await spends(demoSeeker)).length;
    const demoSent = await send(demoSeeker, sandbox, await resume(demoSeeker, "demo-resume"), `released-demo-${suffix}`);
    expect(demoSent.status, JSON.stringify(demoSent.body)).toBe(201);
    expect(demoSent.body).toMatchObject({ companyDomain: sandbox.domain, coverageStatus: "waiting_for_company_coverage", notifiedEmployees: 0 });
    const [demoRequest] = await fx.select().from(referralRequests).where(eq(referralRequests.id, demoSent.body.requestId));
    expect(demoRequest).toMatchObject({ jobSeekerId: demoSeeker, waitingForCoverage: true, referrerId: null, debitTransactionId: null });
    expect(await spends(demoSeeker)).toHaveLength(demoSpendsBefore);
    expect(await fx.select({ id: notifications.id }).from(notifications).where(eq(notifications.userId, demoReferrer))).toHaveLength(demoNoticesBefore);
    expect(await fx.select().from(referralAvailabilitySlots).where(eq(referralAvailabilitySlots.referralRequestId, demoRequest?.id ?? 0))).toEqual([]);
    test.info().annotations.push({ type: "D-431 release proof", description: "forged domain: 400, no row; real pick: one primary domain row, waiting, zero debits; admin list: the addition; demo seeker with demo referrer present: waiting, zero debits, no notice" });
  } finally {
    await settle();
    restoreFetch();
    if (originalBanded === undefined) delete process.env.BANDED_SALES_ENABLED;
    else process.env.BANDED_SALES_ENABLED = originalBanded;
    const domains = [real.domain, sandbox.domain];
    const requestJobs = await fx.select({ id: jobs.id }).from(jobs).where(inArray(jobs.company, domains));
    if (requestJobs.length) await fx.delete(referralRequests).where(inArray(referralRequests.jobId, requestJobs.map(row => row.id)));
    await fx.delete(jobs).where(inArray(jobs.company, domains));
    const discovered = await fx.select({ companyId: companyDomains.companyId }).from(companyDomains).where(inArray(companyDomains.domain, domains));
    if (discovered.length) await fx.delete(companies).where(inArray(companies.id, discovered.map(row => row.companyId)));
    if (ownedUserIds.length) {
      await fx.delete(operationalActivityLogs).where(inArray(operationalActivityLogs.actorUserId, ownedUserIds));
      await fx.delete(referralAttachments).where(inArray(referralAttachments.ownerId, ownedUserIds));
      await fx.delete(tokenBalances).where(inArray(tokenBalances.userId, ownedUserIds));
      await fx.delete(profiles).where(inArray(profiles.userId, createdDemoIds));
      await fx.delete(users).where(inArray(users.id, ownedUserIds));
    }
  }
});
