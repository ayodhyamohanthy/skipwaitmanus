import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { agentFeedbackActorDigest, ensureFeedbackSession, type FeedbackSessionOptions } from "./feedbackSession";
import { agentFeedbackActor, feedbackActorFor, isFeedbackAdmin, type ResolvedIdentityLike } from "./feedbackIdentity";

const secret = "feedback-identity-test-secret";
const now = Date.parse("2026-12-16T10:00:00.000Z");
const options: FeedbackSessionOptions = { secret, now: () => now };
const requestId = "f8f790fe-3cb5-4e53-9b8a-35a2f1529490";

function harness(identity: ResolvedIdentityLike | undefined) {
  const app = express();
  app.use(express.json());
  app.get("/api/feedback/session", (req, res) => res.json(ensureFeedbackSession(req, res, options)));
  app.post("/api/feedback", (req, res) => {
    const actor = feedbackActorFor(req, String(req.body?.clientRequestId ?? ""), identity, options);
    res.json({ actor });
  });
  return app;
}

async function cookie(app: express.Express): Promise<string> {
  const res = await request(app).get("/api/feedback/session").expect(200);
  return String(res.headers["set-cookie"]).split(";")[0] ?? "";
}

describe("feedbackActorFor (D-472 §6.1)", () => {
  it("binds a signed-in account with its verified email and no body identity", async () => {
    const app = harness({
      account: { id: 7, canonicalPersonId: 17, role: "user" },
      primaryEmail: { emailAddress: "member@example.test", verification: { status: "verified" } },
      emailAddresses: [{ emailAddress: "member@example.test", verification: { status: "verified" } }],
    });
    const c = await cookie(app);
    const res = await request(app).post("/api/feedback").set("Cookie", c).send({ clientRequestId: requestId }).expect(200);
    expect(res.body.actor.account).toEqual({ userId: 7, canonicalPersonId: 17, verifiedEmail: "member@example.test" });
    expect(res.body.actor.actorDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("treats a signed-out visitor as an anonymous actor", async () => {
    const app = harness(undefined);
    const c = await cookie(app);
    const res = await request(app).post("/api/feedback").set("Cookie", c).send({ clientRequestId: requestId }).expect(200);
    expect(res.body.actor.account).toBeNull();
    expect(res.body.actor.actorDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("keeps no email for an unverified primary address", async () => {
    const app = harness({
      account: { id: 7, canonicalPersonId: 17 },
      primaryEmail: { emailAddress: "unverified@example.test", verification: { status: "unverified" } },
      emailAddresses: [{ emailAddress: "unverified@example.test", verification: { status: "unverified" } }],
    });
    const c = await cookie(app);
    const res = await request(app).post("/api/feedback").set("Cookie", c).send({ clientRequestId: requestId }).expect(200);
    expect(res.body.actor.account).toEqual({ userId: 7, canonicalPersonId: 17, verifiedEmail: null });
  });

  it("requires the acknowledged feedback session before deriving an actor", async () => {
    const app = harness({ account: { id: 7 } });
    await request(app).post("/api/feedback").send({ clientRequestId: requestId }).expect(428);
  });

  it("recognizes only the admin role for admin feedback surfaces", () => {
    expect(isFeedbackAdmin({ account: { id: 1, role: "admin" } })).toBe(true);
    expect(isFeedbackAdmin({ account: { id: 1, role: "user" } })).toBe(false);
    expect(isFeedbackAdmin(undefined)).toBe(false);
  });
});

describe("agentFeedbackActor (D-443 (2), D-981)", () => {
  it("binds the grant id and request id to the digest and carries the supplied account", () => {
    const account = { userId: 7, canonicalPersonId: 17, verifiedEmail: "member@example.test" };
    const actor = agentFeedbackActor(3, requestId, account, options);
    expect(actor.actorDigest).toBe(agentFeedbackActorDigest(3, requestId, options));
    expect(actor.actorDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(actor.account).toEqual(account);
  });

  it("keeps an anonymous actor when the account is null", () => {
    const actor = agentFeedbackActor(3, requestId, null, options);
    expect(actor.actorDigest).toBe(agentFeedbackActorDigest(3, requestId, options));
    expect(actor.account).toBeNull();
  });

  it("never derives identity from a body: only the supplied account is carried", () => {
    const actor = agentFeedbackActor(3, requestId, { userId: 7, canonicalPersonId: null, verifiedEmail: null }, options);
    expect(actor.account).toEqual({ userId: 7, canonicalPersonId: null, verifiedEmail: null });
    expect(JSON.stringify(actor)).not.toContain("contactEmail");
  });

  it("refuses an invalid grant id or request id", () => {
    expect(() => agentFeedbackActor(0, requestId, null, options)).toThrow();
    expect(() => agentFeedbackActor(3, "not-a-uuid", null, options)).toThrow();
  });
});
