// D-436: fictional local-MySQL fixtures; no production authentication or provider proof.
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import express from "express";
import supertest from "supertest";
import {
  accountPreferences, canonicalPeople, dataExports, documentBlobs, messages, operationalActivityLogs,
  paymentFulfillments, privacyErasureRecovery, privacyRequests, profiles, referralAttachments, tokenTransactions, users, verifiedLoginAliases,
} from "../drizzle/schema";
import type { PrivateReferralRouteDeps } from "../server/privateReferralRoutes";

function sandboxTarget(): URL {
  if (!process.env.E2E_DATABASE_URL) throw new Error("Erasure QA requires an explicit local E2E_DATABASE_URL");
  const target = new URL(process.env.E2E_DATABASE_URL);
  if (target.protocol !== "mysql:" || !["127.0.0.1", "localhost"].includes(target.hostname)
    || target.pathname !== "/skipwait" || target.search || target.hash) {
    throw new Error("Erasure QA requires the local skipwait test database");
  }
  if (process.env.NODE_ENV && process.env.NODE_ENV !== "test") throw new Error("Erasure QA refuses a non-test NODE_ENV");
  if (process.env.BILLING_ENV && process.env.BILLING_ENV !== "test") throw new Error("Erasure QA refuses live billing configuration");
  const forbidden = /^(?:WORKOS_|VITE_WORKOS_|R2_|BUILT_IN_FORGE_|ZEPTOMAIL_|SMTP_|SENDGRID_|POSTMARK_|RESEND_|MAILGUN_|SENTRY_DSN$|VITE_SENTRY_DSN$)/;
  if (Object.entries(process.env).some(([key, value]) => value && forbidden.test(key))) {
    throw new Error("Erasure QA refuses storage, identity, telemetry or email provider configuration");
  }
  if (process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).href !== target.href) {
    throw new Error("Erasure QA refuses a DATABASE_URL different from its local E2E target");
  }
  return target;
}

const unused = async (): Promise<never> => { throw new Error("Unexpected dependency in erasure-only QA"); };

/** Called only inside a test, never during Playwright collection. Does not create or migrate a schema. */
export async function createErasureSandbox() {
  const target = sandboxTarget(); // Refuse unsafe configuration before importing a default database adapter.
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousKeyRing = process.env.ERASURE_RECOVERY_KEY_RING;
  process.env.DATABASE_URL = target.href;
  // Dedicated test-only ring for the temporary completion-address envelope (never a production secret).
  process.env.ERASURE_RECOVERY_KEY_RING = JSON.stringify({ active: Buffer.alloc(32, 9).toString("base64") });
  const dbModule = await import("../server/db");
  const { registerPrivateReferralRoutes } = await import("../server/privateReferralRoutes");
  const db = await dbModule.getDb();
  if (!db) throw new Error("Local erasure QA MySQL is unavailable");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const seededIds: number[] = [];
  const personIds: number[] = [];
  const fileKeys: string[] = [];
  const writes: Promise<void>[] = [];
  const sent: Array<{ to: string; subject: string; html: string }> = [];
  const settle = async () => { await Promise.all(writes); };
  const cleanup = async () => {
    await Promise.allSettled(writes);
    try {
      await db.transaction(async tx => {
        if (seededIds.length) {
          await tx.delete(privacyErasureRecovery).where(inArray(privacyErasureRecovery.subjectUserId, seededIds));
          await tx.delete(operationalActivityLogs).where(inArray(operationalActivityLogs.actorUserId, seededIds));
          // All seeded user children have CASCADE/SET NULL ownership FKs; no other accounts are selected.
          await tx.delete(users).where(inArray(users.id, seededIds));
        }
        if (fileKeys.length) await tx.delete(documentBlobs).where(inArray(documentBlobs.fileKey, fileKeys));
        if (personIds.length) await tx.delete(canonicalPeople).where(inArray(canonicalPeople.id, personIds));
      });
    } finally {
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
      if (previousKeyRing === undefined) delete process.env.ERASURE_RECOVERY_KEY_RING;
      else process.env.ERASURE_RECOVERY_KEY_RING = previousKeyRing;
    }
  };
  try {
    const email = (label: string) => `${label}-${suffix}@example.invalid`;
    const [person] = await db.insert(canonicalPeople).values({ normalizedVerifiedEmail: email("seeker") }).$returningId();
    if (!person) throw new Error("Fictional canonical person insert failed");
    personIds.push(person.id);
    const account = async (label: string, canonicalPersonId: number | null, role: "user" | "admin" = "user") => {
      const [created] = await db.insert(users).values({ openId: `erasure-${label}-${suffix}`, canonicalPersonId, email: email(label), name: `Fictional ${label} ${suffix}`, loginMethod: "test_seed", role }).$returningId();
      if (!created) throw new Error("Fictional account insert failed");
      seededIds.push(created.id);
      const [row] = await db.select().from(users).where(eq(users.id, created.id));
      if (!row) throw new Error("Fictional account readback failed");
      return row;
    };
    const seeker = await account("seeker", person.id);
    const alias = await account("alias", person.id);
    const admin = await account("admin", null, "admin");
    const counterpart = await account("counterpart", null);
    const subjectIds = [seeker.id, alias.id];
    for (const owner of [seeker, alias]) {
      await db.insert(verifiedLoginAliases).values({ provider: "e2e_fixture", subject: owner.openId, openId: owner.openId, canonicalPersonId: person.id, canonicalUserId: owner.id, normalizedVerifiedEmail: owner.email, verifiedAt: new Date(owner.id === alias.id ? "2026-02-01" : "2026-01-01") });
    }
    for (const owner of [seeker, alias, counterpart]) {
      await db.insert(profiles).values({ userId: owner.id, accountType: owner.id === alias.id ? "referrer" : "job_seeker", bio: `Fictional biography ${suffix}`, handle: `erasure-${owner.id}-${suffix}`, notifyDigest: true });
      await db.insert(accountPreferences).values({ userId: owner.id, timeZone: "UTC", dateFormat: "iso", language: "en" });
      const key = `e2e-erasure/${suffix}/${owner.id}/resume.pdf`;
      fileKeys.push(key);
      const content = Buffer.from(`%PDF-fictional-${suffix}-${owner.id}`);
      await db.insert(documentBlobs).values({ fileKey: key, data: content, sizeBytes: content.length });
      await db.insert(referralAttachments).values({ ownerId: owner.id, fileName: "fictional-resume.pdf", fileKey: key, mimeType: "application/pdf", fileSize: content.length });
      await db.insert(dataExports).values({ userId: owner.id, status: "ready", fileName: "fictional-export.zip", zipData: Buffer.from(`fictional export ${suffix}`), readyAt: new Date() });
      // Synthetic retained records only: no checkout, provider request, or actual payment occurs.
      await db.insert(tokenTransactions).values({ userId: owner.id, role: "job_seeker", kind: "purchase", tokenCount: 2, referenceType: "e2e_fixture", referenceId: suffix, idempotencyKey: `erasure-${suffix}` });
      await db.insert(paymentFulfillments).values({ provider: "e2e_fixture", providerEventId: `erasure-${suffix}-${owner.id}`, providerInvoiceId: `fixture-invoice-${suffix}-${owner.id}`, userId: owner.id, role: "job_seeker", tokenCount: 2, amount: 100, currency: "USD", status: "credited" });
    }
    await db.insert(messages).values([
      { senderId: seeker.id, recipientId: counterpart.id, body: `Fictional seeker text ${suffix}` },
      { senderId: alias.id, recipientId: counterpart.id, body: `Fictional alias text ${suffix}` },
      { senderId: counterpart.id, recipientId: seeker.id, body: `Fictional counterpart text ${suffix}` },
    ]);
    const app = express();
    app.use(express.json());
    const deps: PrivateReferralRouteDeps = {
      // Header identity fixture, NOT a production sign-in or session-verification boundary.
      resolveIdentity: async req => {
        const id = Number(req.header("x-e2e-user"));
        if (!seededIds.includes(id)) return undefined;
        const [row] = await db.select().from(users).where(eq(users.id, id));
        return row && !row.suspended ? { account: row } : undefined;
      },
      dataUrlToBuffer: () => { throw new Error("Unexpected document parser"); }, sanitizeDocumentName: value => value,
      storagePut: unused, storageGetSignedUrl: unused, createReferralAttachment: unused, getAccessibleReferralAttachment: unused,
      saveVerifiedWorkEmail: unused, createCompanyReferralRequest: unused, listCompanyReferralInbox: unused,
      claimCompanyReferralRequest: unused, extendReferredDeadlineTx: unused, stepBackFromReferral: unused,
      confirmReferredBySeeker: unused, lapseReferredTx: unused, getClaimedCompanyReferralDetail: unused,
      listPublicCompanyOpportunities: unused, publishCompanyOpportunity: unused,
      createPrivacyErasureRequest: dbModule.createPrivacyErasureRequest,
      listMyPrivacyRequests: dbModule.listMyPrivacyRequests, listAdminPrivacyRequests: dbModule.listAdminPrivacyRequests,
      reviewPrivacyRequest: dbModule.reviewPrivacyRequest,
      erasureCompletionEnabled: true,
      // Intentionally NO completePrivacyErasure injection: the shipped real store and port must run.
      sendEmail: async message => { sent.push(message); return { sent: true }; },
      recordActivity: input => { const write = dbModule.recordOperationalActivity(input); writes.push(write); return write; },
    };
    registerPrivateReferralRoutes(app, deps);
    const readbacks = {
      requests: () => db.select().from(privacyRequests).where(inArray(privacyRequests.userId, subjectIds)).orderBy(privacyRequests.id),
      accounts: () => db.select().from(users).where(inArray(users.id, subjectIds)).orderBy(users.id),
      aliases: () => db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalPersonId, person.id)),
      people: () => db.select().from(canonicalPeople).where(eq(canonicalPeople.id, person.id)),
      profiles: () => db.select().from(profiles).where(inArray(profiles.userId, subjectIds)),
      preferences: () => db.select().from(accountPreferences).where(inArray(accountPreferences.userId, subjectIds)),
      attachments: () => db.select().from(referralAttachments).where(inArray(referralAttachments.ownerId, subjectIds)),
      exports: () => db.select().from(dataExports).where(inArray(dataExports.userId, subjectIds)),
      blobs: () => db.select().from(documentBlobs).where(inArray(documentBlobs.fileKey, fileKeys.slice(0, 2))),
      written: () => db.select().from(messages).where(inArray(messages.senderId, subjectIds)).orderBy(messages.id),
      money: async () => ({
        ledger: await db.select().from(tokenTransactions).where(inArray(tokenTransactions.userId, subjectIds)).orderBy(tokenTransactions.id),
        payments: await db.select().from(paymentFulfillments).where(inArray(paymentFulfillments.userId, subjectIds)).orderBy(paymentFulfillments.id),
      }),
      counterpart: async () => ({
        account: await db.select().from(users).where(eq(users.id, counterpart.id)),
        profile: await db.select().from(profiles).where(eq(profiles.userId, counterpart.id)),
        preferences: await db.select().from(accountPreferences).where(eq(accountPreferences.userId, counterpart.id)),
        attachments: await db.select().from(referralAttachments).where(eq(referralAttachments.ownerId, counterpart.id)),
        exports: await db.select().from(dataExports).where(eq(dataExports.userId, counterpart.id)),
        blobs: await db.select().from(documentBlobs).where(eq(documentBlobs.fileKey, fileKeys[2] ?? "")),
        written: await db.select().from(messages).where(eq(messages.senderId, counterpart.id)),
        ledger: await db.select().from(tokenTransactions).where(eq(tokenTransactions.userId, counterpart.id)),
        payments: await db.select().from(paymentFulfillments).where(eq(paymentFulfillments.userId, counterpart.id)),
      }),
      activity: () => db.select().from(operationalActivityLogs).where(inArray(operationalActivityLogs.actorUserId, seededIds)).orderBy(operationalActivityLogs.id),
    };
    return { db, http: supertest(app), seeker, alias, admin, counterpart, personId: person.id, suffix, seededIds, subjectIds, fileKeys, sent, readbacks, settle, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
