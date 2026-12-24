// PUSH-composed-proof (D-575, D-179, D-427/D-435): isolated composed journey on the
// local stack. Real Express push routes, real server producers/store/worker, real
// MySQL 8 with 0143, fictional non-sandbox accounts and a synthetic VAPID transport
// (no network call). The shipped client/public/sw.js runs in a real Chromium service
// worker for the zero-body wake, safe preview and fixed same-origin click.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import { expect, test } from "playwright/test";
import {
  companies, notifications, referralRequests, webPushDeliveries, webPushEvents, webPushSubscriptions,
} from "../drizzle/schema";
import * as db from "../server/db";
import { drainPushNotifications } from "../server/pushNotificationDelivery";
import { nextQuietEnd, revokePushBindingsTx } from "../server/pushNotificationStore";
import {
  COMPOSED_AT, COMPOSED_FALLBACK, blockPair, clickPush, composedApp, composedReadyConfig, composedUuid,
  deliverPush, seedBinding, syntheticPushTransport, unblockPair, withComposedStack, type PreviewHit,
} from "./push-composed.fixture";

const PITCH = "I build reliable systems and would like to join your team.";
const PAYLOAD_CANARY = "PAYLOAD-CANARY";

test("composed push journey: real producer -> outbox -> worker -> sw.js preview/click -> off/revoke", async ({ browser }) => {
  const originalBanded = process.env.BANDED_SALES_ENABLED;
  process.env.BANDED_SALES_ENABLED = "false";
  try {
    await withComposedStack(async ({ db: database, ids }) => {
      const config = await composedReadyConfig();
      const transport = syntheticPushTransport();
      const hits: PreviewHit[] = [];
      const identities = { seeker: ids.seeker, referrerA: ids.referrerA, referrerB: ids.referrerB, referrerC: ids.referrerC };
      const app = composedApp({ db: database, config, now: () => COMPOSED_AT, identities, hits, seekerUserId: ids.seeker.userId });
      const server = createServer(app);
      await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const captureDir = join(process.cwd(), "e2e", ".results", "push-composed");
      mkdirSync(captureDir, { recursive: true });
      const receipt: Record<string, unknown> = { at: COMPOSED_AT.toISOString(), captures: [] as string[] };
      try {
        const call = async (cookie: string, method: string, path: string, body?: unknown) => {
          const response = await fetch(`${origin}${path}`, {
            method,
            headers: { "Content-Type": "application/json", Origin: origin, Cookie: `pushcomposed=${cookie}` },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          });
          return { status: response.status, json: await response.json().catch(() => null) as Record<string, unknown> | null };
        };
        const subscribe = async (cookie: string, endpoint: string, operationId: string) => {
          const res = await call(cookie, "POST", "/api/push/subscriptions", {
            version: 1, operationId, installationId: composedUuid(Number(operationId.slice(-4)) + 100),
            expectedGeneration: 0, endpoint, vapidKeyId: config.vapidKeyId, timeZone: "UTC",
          });
          expect(res.status).toBe(200);
          const body = res.json as { version: 1; subscriptionId: string; generation: number; state: "enabled" };
          expect(body.state).toBe("enabled");
          return body;
        };
        const setQuiet = async (cookie: string, subscriptionId: string, generation: number, start: number, end: number, operationId: string) => {
          const res = await call(cookie, "POST", "/api/push/preferences", {
            version: 1, operationId, expectedGeneration: generation, subscriptionId, timeZone: "UTC",
            quietStartMinute: start, quietEndMinute: end,
          });
          expect(res.status).toBe(200);
        };
        const eventsFor = (requestId: number) => database.select().from(webPushEvents).where(eq(webPushEvents.requestId, requestId));

        // 1. Real subscriptions through the real routes (referrer A, seeker, referrer B).
        const subA = await subscribe("referrerA", `https://fcm.googleapis.com/fcm/send/composed-a-${ids.suffix}`, composedUuid(1));
        const subSeeker = await subscribe("seeker", `https://fcm.googleapis.com/fcm/send/composed-seeker-${ids.suffix}`, composedUuid(2));
        const subB = await subscribe("referrerB", `https://fcm.googleapis.com/fcm/send/composed-b-${ids.suffix}`, composedUuid(3));
        const minute = COMPOSED_AT.getUTCHours() * 60 + COMPOSED_AT.getUTCMinutes();
        const awayStart = (minute + 600) % 1440;
        const awayEnd = (minute + 660) % 1440;
        await setQuiet("referrerA", subA.subscriptionId, subA.generation, awayStart, awayEnd, composedUuid(4));
        await setQuiet("seeker", subSeeker.subscriptionId, subSeeker.generation, awayStart, awayEnd, composedUuid(5));
        await setQuiet("referrerB", subB.subscriptionId, subB.generation, awayStart, awayEnd, composedUuid(6));

        // 2. Covered request creation: real producer writes one notification and one outbox event atomically.
        //    Referrer B is blocked with the seeker and referrer C works at another company, so neither is notified.
        await blockPair(database, ids.seeker.userId, ids.referrerB.userId);
        const created = await db.createCompanyReferralRequest(ids.seeker.userId, {
          openCompanyRequest: true,
          selectedCompany: { name: ids.companyName, domains: [ids.domain] },
          personalPitch: PITCH,
          attachmentIds: [ids.seeker.attachmentId],
          idempotencyKey: `composed-${ids.suffix}-1`,
        });
        expect(created.notifiedEmployees).toBe(1);
        const request1 = created.requestId;
        const createdEvents = await eventsFor(request1);
        expect(createdEvents).toHaveLength(1);
        expect(createdEvents[0]).toMatchObject({
          recipientUserId: ids.referrerA.userId, canonicalPersonId: ids.referrerA.personId,
          kind: "referrer_request", state: "pending", companyId: ids.companyId,
        });
        const askNotices = await database.select().from(notifications).where(and(eq(notifications.userId, ids.referrerA.userId), eq(notifications.kind, "ask_new")));
        expect(askNotices).toHaveLength(1);
        expect(createdEvents[0]?.notificationId).toBe(askNotices[0]?.id);
        expect(createdEvents.some(event => event.recipientUserId === ids.referrerB.userId)).toBe(false);
        expect(createdEvents.some(event => event.recipientUserId === ids.referrerC.userId)).toBe(false);
        // Idempotent replay emits no second event or notice.
        const replay = await db.createCompanyReferralRequest(ids.seeker.userId, {
          openCompanyRequest: true,
          selectedCompany: { name: ids.companyName, domains: [ids.domain] },
          personalPitch: PITCH,
          attachmentIds: [ids.seeker.attachmentId],
          idempotencyKey: `composed-${ids.suffix}-1`,
        });
        expect(replay.replayed).toBe(true);
        expect(await eventsFor(request1)).toHaveLength(1);
        expect(await database.select().from(notifications).where(and(eq(notifications.userId, ids.referrerA.userId), eq(notifications.kind, "ask_new")))).toHaveLength(1);

        // 3. Worker handoff: one admitted event, one zero-body VAPID POST through the synthetic transport.
        const drain1 = await drainPushNotifications({ database, config, now: COMPOSED_AT, fetchImpl: transport.fetchImpl });
        expect(drain1).toMatchObject({ admitted: 1, accepted: 1 });
        expect(transport.calls).toHaveLength(1);
        expect(transport.calls[0]).toMatchObject({
          url: `https://fcm.googleapis.com/fcm/send/composed-a-${ids.suffix}`,
          ttl: "60", urgency: "normal", body: null,
        });
        expect(transport.calls[0]?.authorization.startsWith("vapid t=")).toBe(true);
        expect(transport.calls[0]?.authorization).not.toContain(PITCH);
        const [event1] = await eventsFor(request1);
        expect(event1?.state).toBe("admitted");
        const delivery1 = await database.select().from(webPushDeliveries).where(eq(webPushDeliveries.eventId, event1!.id));
        expect(delivery1).toHaveLength(1);
        expect(delivery1[0]).toMatchObject({ state: "accepted", providerOutcome: "accepted" });

        // 4. Shipped sw.js in a real Chromium service worker: zero-body wake -> safe preview -> fixed click.
        const contextA = await browser.newContext({ serviceWorkers: "allow" });
        await contextA.addCookies([{ name: "pushcomposed", value: "referrerA", url: origin, httpOnly: true, sameSite: "Lax" }]);
        const pageA = await contextA.newPage();
        const workerPromiseA = contextA.waitForEvent("serviceworker");
        await pageA.goto(`${origin}/queue`);
        await pageA.waitForFunction(() => document.documentElement.dataset.swReady === "true");
        await workerPromiseA;
        await pageA.waitForFunction(() => navigator.serviceWorker.controller !== null);
        const workerA = contextA.serviceWorkers().at(-1);
        if (!workerA) throw new Error("No active service worker for referrer A");
        await seedBinding(workerA, subA.subscriptionId, subA.generation);
        const shownA = await deliverPush(workerA, PAYLOAD_CANARY);
        expect(shownA).toEqual([{ title: `New referral request at ${ids.companyName}`, body: COMPOSED_FALLBACK, destination: "/queue" }]);
        expect(hits).toHaveLength(1);
        expect(hits[0]).toMatchObject({ status: 200, cacheControl: "private, no-store", body: { version: 1, subscriptionId: subA.subscriptionId, generation: subA.generation } });
        expect(hits[0]?.contentType).toContain("application/json");
        const renderedA = JSON.stringify(shownA);
        for (const canary of [PITCH, PAYLOAD_CANARY, subA.subscriptionId, "requestId", "subscriptionId"]) expect(renderedA).not.toContain(canary);
        expect(JSON.stringify(hits[0]?.body)).not.toContain(PITCH);
        await clickPush(workerA, "/queue");
        await pageA.waitForURL(`${origin}/queue`, { timeout: 10_000 });
        await clickPush(workerA, "https://evil.example/queue");
        await pageA.waitForURL(`${origin}/alerts`, { timeout: 10_000 });
        expect(new URL(pageA.url()).origin).toBe(origin);

        // 5. Seeker status return: referrer claims and approves; the seeker gets one push and the click lands on /alerts.
        await db.claimCompanyReferralRequest(ids.referrerA.userId, request1);
        await db.reviewReferralRequest(ids.referrerA.userId, { requestId: request1, decision: "approved", vouchBasis: "profile_match" });
        const afterApprove = await eventsFor(request1);
        expect(afterApprove).toHaveLength(2);
        const seekerEvent = afterApprove.find(event => event.recipientUserId === ids.seeker.userId);
        expect(seekerEvent).toMatchObject({ kind: "seeker_accepted", state: "pending" });
        const drain2 = await drainPushNotifications({ database, config, now: COMPOSED_AT, fetchImpl: transport.fetchImpl });
        expect(drain2).toMatchObject({ admitted: 1, accepted: 1 });
        expect(transport.calls).toHaveLength(2);
        expect(transport.calls[1]?.url).toBe(`https://fcm.googleapis.com/fcm/send/composed-seeker-${ids.suffix}`);
        const contextSeeker = await browser.newContext({ serviceWorkers: "allow" });
        await contextSeeker.addCookies([{ name: "pushcomposed", value: "seeker", url: origin, httpOnly: true, sameSite: "Lax" }]);
        const pageSeeker = await contextSeeker.newPage();
        const workerPromiseSeeker = contextSeeker.waitForEvent("serviceworker");
        await pageSeeker.goto(`${origin}/alerts`);
        await pageSeeker.waitForFunction(() => document.documentElement.dataset.swReady === "true");
        await workerPromiseSeeker;
        await pageSeeker.waitForFunction(() => navigator.serviceWorker.controller !== null);
        const workerSeeker = contextSeeker.serviceWorkers().at(-1);
        if (!workerSeeker) throw new Error("No active service worker for the seeker");
        await seedBinding(workerSeeker, subSeeker.subscriptionId, subSeeker.generation);
        const shownSeeker = await deliverPush(workerSeeker, "");
        expect(shownSeeker).toEqual([{ title: "Update on your referral request", body: COMPOSED_FALLBACK, destination: "/alerts" }]);
        expect(hits.at(-1)?.body).toEqual({ version: 1, subscriptionId: subSeeker.subscriptionId, generation: subSeeker.generation });
        await clickPush(workerSeeker, "/alerts");
        await pageSeeker.waitForURL(`${origin}/alerts`, { timeout: 10_000 });
        expect(await pageSeeker.getByTestId("seeker-status").textContent()).toBe("approved");

        // 6. Release path + quiet hours: a declined claim releases the ask to colleagues; quiet hours defer B's handoff.
        const created2 = await db.createCompanyReferralRequest(ids.seeker.userId, {
          openCompanyRequest: true,
          selectedCompany: { name: ids.companyName, domains: [ids.domain] },
          personalPitch: PITCH,
          attachmentIds: [ids.seeker.attachmentId2],
          idempotencyKey: `composed-${ids.suffix}-2`,
        });
        const request2 = created2.requestId;
        expect(created2.notifiedEmployees).toBe(1);
        await unblockPair(database, ids.seeker.userId, ids.referrerB.userId);
        await db.claimCompanyReferralRequest(ids.referrerA.userId, request2);
        await db.oneClickReviewReferralRequest(ids.referrerA.userId, { requestId: request2, decision: "declined", declineReason: "cannot_support" });
        const released = await eventsFor(request2);
        const releasedToB = released.find(event => event.recipientUserId === ids.referrerB.userId);
        expect(releasedToB).toMatchObject({ kind: "referrer_released", state: "pending", companyId: ids.companyId });
        expect(released.some(event => event.recipientUserId === ids.referrerC.userId)).toBe(false);
        const quietStart = minute;
        const quietEndMinute = (minute + 1) % 1440;
        await setQuiet("referrerB", subB.subscriptionId, subB.generation, quietStart, quietEndMinute, composedUuid(7));
        const quietEnd = nextQuietEnd(COMPOSED_AT, "UTC", quietStart, quietEndMinute);
        expect(quietEnd).not.toBeNull();
        const drain3 = await drainPushNotifications({ database, config, now: COMPOSED_AT, fetchImpl: transport.fetchImpl });
        expect(drain3.admitted).toBe(1);
        expect(transport.calls).toHaveLength(2);
        const deferred = await database.select().from(webPushDeliveries).where(eq(webPushDeliveries.eventId, releasedToB!.id));
        expect(deferred).toHaveLength(1);
        expect(deferred[0]?.state).toBe("pending");
        expect(deferred[0]!.nextAttemptAt.getTime()).toBe(quietEnd!.getTime());
        const drain4 = await drainPushNotifications({ database, config, now: quietEnd!, fetchImpl: transport.fetchImpl });
        expect(drain4.accepted).toBe(1);
        expect(transport.calls).toHaveLength(3);
        expect(transport.calls[2]?.url).toBe(`https://fcm.googleapis.com/fcm/send/composed-b-${ids.suffix}`);
        const deliveredB = await database.select().from(webPushDeliveries).where(eq(webPushDeliveries.eventId, releasedToB!.id));
        expect(deliveredB[0]?.state).toBe("accepted");

        // 7. Blocked/cross-company denial and hidden-company fallback on the real preview route.
        const foreign = await call("referrerC", "POST", "/api/push/preview", { version: 1, subscriptionId: subA.subscriptionId, generation: subA.generation });
        expect(foreign.status).toBe(200);
        expect(foreign.json).toEqual({ version: 1, kind: "generic" });
        await database.update(companies).set({ status: "hidden" }).where(eq(companies.id, ids.companyId));
        const hidden = await call("referrerA", "POST", "/api/push/preview", { version: 1, subscriptionId: subA.subscriptionId, generation: subA.generation });
        expect(hidden.json).toEqual({ version: 1, kind: "generic" });
        await database.update(companies).set({ status: "listed" }).where(eq(companies.id, ids.companyId));
        const restored = await call("referrerA", "POST", "/api/push/preview", { version: 1, subscriptionId: subA.subscriptionId, generation: subA.generation });
        expect(restored.json).toEqual({ version: 1, kind: "referrer_request", companyLabel: ids.companyName });

        // 8. Offline wake falls back to the generic copy with no company name.
        await contextA.setOffline(true);
        const offlineShown = await deliverPush(workerA, "");
        expect(offlineShown).toEqual([{ title: "SkipWait", body: COMPOSED_FALLBACK, destination: "/alerts" }]);
        await contextA.setOffline(false);

        // 9. One-tap off through the real route and all-device revoke through the real store.
        const off = await call("referrerA", "DELETE", `/api/push/subscriptions/${subA.subscriptionId}`, { version: 1, operationId: composedUuid(8), expectedGeneration: subA.generation });
        expect(off.status).toBe(200);
        expect(off.json).toEqual({ version: 1, state: "off" });
        const [revokedA] = await database.select().from(webPushSubscriptions).where(eq(webPushSubscriptions.id, subA.subscriptionId));
        expect(revokedA).toMatchObject({ state: "revoked", encryptedEndpointEnvelope: null, encryptionKeyFingerprint: null });
        const afterOff = await deliverPush(workerA, "");
        expect(afterOff).toEqual([{ title: "SkipWait", body: COMPOSED_FALLBACK, destination: "/alerts" }]);
        await database.transaction(tx => revokePushBindingsTx(tx, { canonicalPersonId: ids.seeker.personId, now: COMPOSED_AT }));
        const [revokedSeeker] = await database.select().from(webPushSubscriptions).where(eq(webPushSubscriptions.id, subSeeker.subscriptionId));
        expect(revokedSeeker).toMatchObject({ state: "revoked", encryptedEndpointEnvelope: null, encryptionKeyFingerprint: null });
        const afterRevoke = await deliverPush(workerSeeker, "");
        expect(afterRevoke).toEqual([{ title: "SkipWait", body: COMPOSED_FALLBACK, destination: "/alerts" }]);
        const drain5 = await drainPushNotifications({ database, config, now: COMPOSED_AT, fetchImpl: transport.fetchImpl });
        expect(drain5.accepted).toBe(0);
        expect(transport.calls).toHaveLength(3);

        // 10. 1280/390/320 captures of the two fixed destinations; sanitized receipt only.
        for (const [label, width, height] of [["1280", 1280, 900], ["390", 390, 844], ["320", 320, 700]] as const) {
          await pageA.setViewportSize({ width, height });
          await pageA.goto(`${origin}/queue`);
          await pageA.screenshot({ path: join(captureDir, `queue-${label}.png`) });
          await pageSeeker.setViewportSize({ width, height });
          await pageSeeker.goto(`${origin}/alerts`);
          await pageSeeker.screenshot({ path: join(captureDir, `alerts-${label}.png`) });
          (receipt.captures as string[]).push(`queue-${label}.png`, `alerts-${label}.png`);
        }
        receipt.states = {
          referrerPreview: "referrer_request", seekerPreview: "seeker_update", foreignPreview: "generic",
          hiddenCompanyPreview: "generic", offlineFallback: "generic", offState: "off", revokedState: "revoked",
        };
        receipt.counts = { transportCalls: transport.calls.length, previewHits: hits.length, events: 4 };
        writeFileSync(join(captureDir, "receipt.json"), JSON.stringify(receipt, null, 2));
        await contextA.close();
        await contextSeeker.close();
      } finally {
        await new Promise<void>(resolve => server.close(() => resolve()));
      }
    });
  } finally {
    if (originalBanded === undefined) delete process.env.BANDED_SALES_ENABLED;
    else process.env.BANDED_SALES_ENABLED = originalBanded;
  }
});
