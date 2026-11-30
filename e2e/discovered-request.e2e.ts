// D-423 real-MySQL acceptance. Only discovery's upstream HTTP is a deterministic fixture;
// admission transactions, unique indexes, quota row locks, requests and delivery are real.
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { test, expect } from "playwright/test";
import { companies, companyDomains, jobs, operationalActivityLogs, profiles, referralAttachments, referralRequests, tokenBalances, tokenTransactions, users } from "../drizzle/schema";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { addDiscoveredCompany, DiscoveredCompanyAddError } from "../server/discoveredCompanyAdd";
import * as db from "../server/db";

const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/skipwait") throw new Error("Discovered-request QA requires the local e2e database");
process.env.DATABASE_URL = target.href;

test("same-domain races add once, durable quotas hold, and a linkless request spends only on verified delivery", async () => {
  const fx = await db.getDb();
  if (!fx) throw new Error("Local e2e MySQL is unavailable");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const picked = Array.from({ length: 7 }, (_, index) => ({ name: `Fictional Worldwide ${suffix} ${index}`, domain: `worldwide-${suffix}-${index}.example` }));
  const first = picked[0];
  if (!first) throw new Error("Missing fictional discovery fixture");
  const originalFetch = globalThis.fetch;
  const originalBanded = process.env.BANDED_SALES_ENABLED;
  process.env.BANDED_SALES_ENABLED = "false";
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
    globalThis.fetch = originalFetch;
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
