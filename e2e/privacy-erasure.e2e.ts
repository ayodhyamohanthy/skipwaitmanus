// D-436: actual Express routes + default erasure database adapter on isolated local MySQL.
// Identity is a synthetic x-e2e-user fixture, email is captured, storage is documentBlobs.
// No browser, production authentication, external provider deletion or live-release proof.
import { eq } from "drizzle-orm";
import { expect, test } from "playwright/test";
import { z } from "zod";
import { verifiedLoginAliases } from "../drizzle/schema";
import { FOUNDER_SUPER_ADMIN_EMAIL } from "../server/_core/adminIdentity";
import {
  ERASURE_COMPLETION_ENABLED, ERASURE_COMPLETE_EMAIL, ERASURE_STEPS, erasureCompletionResponseSchema,
  isErasureComplete, parseErasureResolution, stepStateOf,
} from "../shared/privacyErasure";
import { createErasureSandbox } from "./privacyErasureSandbox";

const requestResponse = z.object({ request: z.object({ id: z.number().int().positive(), status: z.enum(["requested", "in_review", "completed"]) }) });
type Sandbox = Awaited<ReturnType<typeof createErasureSandbox>>;
const review = (fixture: Sandbox, id: number, status: "in_review" | "completed", actor = fixture.admin.id) => fixture.http
  .post(`/api/admin/privacy-requests/${id}/review`).set("x-e2e-user", String(actor)).send({ status });

async function requestReview(fixture: Sandbox): Promise<number> {
  const created = await fixture.http.post("/api/privacy/requests/erasure").set("x-e2e-user", String(fixture.seeker.id));
  expect(created.status).toBe(201);
  const request = requestResponse.parse(created.body).request;
  expect(request.status).toBe("requested");
  const started = await review(fixture, request.id, "in_review");
  expect(started.status).toBe(200);
  expect(requestResponse.parse(started.body).request.status).toBe("in_review");
  return request.id;
}

test("real database completion removes both linked accounts' personal data, preserves money and counterparts, and replays once", async () => {
  // RELEASE-nine-switches (owner, 22 Dec 2026): completion is on in the served config, so the premise is the served value.
  // The body still exercises completion through the fixture's explicit opt-in, not through the ambient flag.
  expect(ERASURE_COMPLETION_ENABLED, "Completion is on in the served config (wrangler.jsonc ERASURE_COMPLETION_ENABLED true since 22 Dec 2026); the fixture still opts in explicitly").toBe(true);
  const fixture = await createErasureSandbox();
  try {
    expect((await fixture.http.post("/api/privacy/requests/erasure")).status).toBe(401);
    const moneyBefore = await fixture.readbacks.money();
    const counterpartBefore = await fixture.readbacks.counterpart();
    expect(moneyBefore.ledger).toHaveLength(2);
    expect(moneyBefore.payments).toHaveLength(2);
    expect(await fixture.readbacks.blobs()).toHaveLength(2);
    const requestId = await requestReview(fixture);
    const beforeDenials = await fixture.readbacks.requests();
    expect((await review(fixture, requestId, "completed", fixture.counterpart.id)).status).toBe(403);
    expect((await fixture.http.post(`/api/admin/privacy-requests/${requestId}/review`).send({ status: "completed" })).status).toBe(403);
    expect(await fixture.readbacks.requests()).toEqual(beforeDenials);
    expect(fixture.sent).toEqual([]);

    const response = await review(fixture, requestId, "completed");
    expect(response.status).toBe(200);
    const completed = erasureCompletionResponseSchema.parse(response.body);
    expect(completed.erasure).toEqual({ outcome: "completed", failedStep: null, reason: null });
    expect(completed.request.status).toBe("completed");
    const [persisted] = await fixture.readbacks.requests();
    expect(persisted).toMatchObject({ id: requestId, status: "completed", activeKey: null, reviewedByUserId: fixture.admin.id });
    const { log } = parseErasureResolution(persisted?.resolution);
    if (!log) throw new Error("Completion did not persist a readable erasure step log");
    expect(isErasureComplete(log)).toBe(true);
    expect(log.n).toBe(1);
    expect(ERASURE_STEPS.map(step => stepStateOf(log, step))).toEqual([
      "done", "not_needed", "done", "done", "done", "not_needed", "done", "done",
    ]);
    // In particular, no WorkOS account existed. not_needed is not provider-deletion proof.
    expect(stepStateOf(log, "provider_account_deleted")).toBe("not_needed");
    const accounts = await fixture.readbacks.accounts();
    expect(accounts).toHaveLength(2);
    for (const account of accounts) {
      expect(account).toMatchObject({ name: null, email: null, loginMethod: null, suspended: true, openId: `erased_${requestId}_${account.id}` });
    }
    expect(await fixture.readbacks.people()).toMatchObject([{ normalizedVerifiedEmail: null, suspended: true }]);
    for (const read of [fixture.readbacks.aliases, fixture.readbacks.profiles, fixture.readbacks.preferences,
      fixture.readbacks.attachments, fixture.readbacks.exports, fixture.readbacks.blobs]) expect(await read()).toEqual([]);
    const written = await fixture.readbacks.written();
    expect(written).toHaveLength(2);
    expect(written.every(message => message.body === "Deleted message")).toBe(true);
    expect(await fixture.readbacks.money()).toEqual(moneyBefore);
    expect(await fixture.readbacks.counterpart()).toEqual(counterpartBefore);
    expect(fixture.sent).toHaveLength(1);
    expect(fixture.sent[0]).toMatchObject({ to: fixture.alias.email, subject: ERASURE_COMPLETE_EMAIL.subject });
    await fixture.settle();
    const activity = await fixture.readbacks.activity();
    expect(activity.filter(row => row.action === "privacy.erasure_step")).toHaveLength(ERASURE_STEPS.length);
    expect(activity.filter(row => row.action === "admin.privacy_request_completed")).toHaveLength(1);

    const again = await review(fixture, requestId, "completed");
    expect(again.status).toBe(200);
    expect(erasureCompletionResponseSchema.parse(again.body)).toEqual(completed);
    expect(await fixture.readbacks.requests()).toEqual([persisted]);
    expect(await fixture.readbacks.money()).toEqual(moneyBefore);
    expect(await fixture.readbacks.counterpart()).toEqual(counterpartBefore);
    expect(fixture.sent).toHaveLength(1);
    await fixture.settle();
    const replayActivity = await fixture.readbacks.activity();
    expect(replayActivity.filter(row => row.action === "privacy.erasure_step")).toHaveLength(ERASURE_STEPS.length);
    expect(replayActivity.filter(row => row.action === "admin.privacy_request_completed")).toHaveLength(1);
    test.info().annotations.push({ type: "unverified release gates", description: "Header identity only; no SDK/session or future-login proof. DB blobs only; R2/Forge, WorkOS, real email, Clarity/Sentry/Chargebee, continuity-intent retention, open-work transitions, multi-worker recovery, UI and live release remain unverified." });
  } finally { await fixture.cleanup(); }
});

test("the locked founder address on a fictional linked alias refuses before any erasure resource write", async () => {
  const fixture = await createErasureSandbox();
  try {
    // Only this unique fictional alias is changed; no standing founder account is selected or contacted.
    await fixture.db.update(verifiedLoginAliases).set({ normalizedVerifiedEmail: FOUNDER_SUPER_ADMIN_EMAIL }).where(eq(verifiedLoginAliases.openId, fixture.alias.openId));
    const requestId = await requestReview(fixture);
    const before = {
      accounts: await fixture.readbacks.accounts(), aliases: await fixture.readbacks.aliases(),
      people: await fixture.readbacks.people(), requests: await fixture.readbacks.requests(),
      profiles: await fixture.readbacks.profiles(), preferences: await fixture.readbacks.preferences(),
      blobs: await fixture.readbacks.blobs(), attachments: await fixture.readbacks.attachments(),
      exports: await fixture.readbacks.exports(), written: await fixture.readbacks.written(), money: await fixture.readbacks.money(),
    };
    const response = await review(fixture, requestId, "completed");
    expect(response.status).toBe(403);
    expect(z.object({ error: z.string() }).parse(response.body).error).toBe("The founder's account cannot be erased");
    for (const key of ["accounts", "aliases", "people", "requests", "profiles", "preferences", "blobs", "attachments", "exports", "written", "money"] as const) {
      expect(await fixture.readbacks[key]()).toEqual(before[key]);
    }
    expect(fixture.sent).toEqual([]);
    await fixture.settle();
    expect((await fixture.readbacks.activity()).filter(row => row.action === "privacy.erasure_step")).toEqual([]);
  } finally { await fixture.cleanup(); }
});

test("a fictional WorkOS alias without a provider stays incomplete on retry, never falsely completed", async () => {
  const fixture = await createErasureSandbox();
  try {
    await fixture.db.update(verifiedLoginAliases).set({ provider: "workos", subject: `user_e2e_${fixture.suffix}` }).where(eq(verifiedLoginAliases.openId, fixture.seeker.openId));
    const requestId = await requestReview(fixture);
    const moneyBefore = await fixture.readbacks.money();
    for (const attempt of [1, 2]) {
      const response = await review(fixture, requestId, "completed");
      expect(response.status).toBe(200);
      const result = erasureCompletionResponseSchema.parse(response.body);
      expect(result.request.status).toBe("in_review");
      expect(result.erasure).toEqual({ outcome: "incomplete", failedStep: "provider_account_deleted", reason: "provider_unavailable" });
      const [persisted] = await fixture.readbacks.requests();
      expect(persisted?.status).toBe("in_review");
      expect(parseErasureResolution(persisted?.resolution).log).toMatchObject({ s: "dndddfpp", n: attempt });
      expect(await fixture.readbacks.accounts()).toMatchObject([{ name: fixture.seeker.name, email: fixture.seeker.email, suspended: true }, { name: fixture.alias.name, email: fixture.alias.email, suspended: true }]);
      expect(await fixture.readbacks.aliases()).toHaveLength(2);
      expect(await fixture.readbacks.money()).toEqual(moneyBefore);
      expect(fixture.sent).toEqual([]);
    }
  } finally { await fixture.cleanup(); }
});
