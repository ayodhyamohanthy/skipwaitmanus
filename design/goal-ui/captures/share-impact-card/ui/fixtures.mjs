// Fictional HTTP responses only; no database, provider, session issuance or real transport.
import assert from "node:assert/strict";
import { apiFixture, company } from "../../mobile-device-native-release/fixtures.mjs";
import { impactCardPayloadSchema } from "../../../../../shared/shareImpactCard.ts";

export const CANARY = "PRIVATE_SEEKER_RESUME_REQUEST_CANARY";
export const ready = {
  state: "ready", screenName: "Quiet Finch", companyName: company.name, companySlug: company.slug,
  linkPath: `/refer/${company.slug}/proof-insider`,
  stats: { referredThisMonth: 4, medianFirstReplyHours: 6, acceptRatePct: 75 },
};
export const fresh = { ...ready, stats: { referredThisMonth: 9, medianFirstReplyHours: 2, acceptRatePct: 60 } };
export const withCanaries = card => ({ ...card, seekerName: CANARY, requestId: CANARY, resume: CANARY,
  stats: { ...card.stats, seekerName: CANARY, requestId: CANARY, resume: CANARY } });
assert.deepEqual(impactCardPayloadSchema.parse(withCanaries(ready)), ready);
assert.deepEqual(impactCardPayloadSchema.parse(withCanaries(fresh)), fresh);

export async function installFixture(context, origin) {
  const base = apiFixture("referrer");
  const bundle = base.routes.get("/api/referrer/home-bundle").body;
  bundle.preferences.referralCapacity = 5;
  bundle.profile.profile = { workEmailVerifiedAt: "2026-12-07T00:00:00.000Z", referralCapacity: 5 };
  bundle.inboxNew = { hasEverReviewed: true, requests: [{ id: 601, status: "pending", companyDomain: company.domains[0],
    jobTitle: "Platform Engineer", jobFunction: "engineering", attachmentCount: 0, createdAt: "2026-12-07T12:00:00.000Z" }] };
  bundle.inboxCompleted = { hasEverReviewed: true, requests: [] };
  bundle.impact = { reviewed: 20, approved: 15, introductions: 12, interviews: 0, offers: 0, repliedWithin3DaysPct: 80 };
  bundle.thankYous = { total: 1, thankYous: [{ id: 1, message: "Thank you for helping me take the next step.",
    seekerName: null, roleTitle: null, createdAt: "2026-12-07T12:00:00.000Z" }] };
  const state = { kind: "ready", card: ready, reads: [], writes: [], unexpected: [], blockedExternal: [], blockedSockets: 0,
    errors: [], console: {}, apiReads: {}, pending: [], watchers: [] };
  state.nextRead = () => new Promise(resolve => state.watchers.push(resolve));
  state.release = () => { for (const resolve of state.pending.splice(0)) resolve(); };
  await context.addInitScript(() => {
    localStorage.setItem("skipwait:cookie-consent", "necessary");
    localStorage.setItem("sw:language-consent", "1");
    window.__impactProof = { copies: [], attempts: 0, denied: false };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => {
      window.__impactProof.attempts++;
      if (window.__impactProof.denied) throw new DOMException("Fictional clipboard refusal", "NotAllowedError");
      window.__impactProof.copies.push(text);
    } } });
  });
  await context.routeWebSocket("**/*", socket => { state.blockedSockets++; socket.close(); });
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    if (url.origin !== origin) {
      state.blockedExternal.push({ origin: url.origin, path: url.pathname, method });
      return route.abort("blockedbyclient");
    }
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json",
      headers: { "Cache-Control": "private, no-store" }, body: JSON.stringify(body) });
    if (!url.pathname.startsWith("/api/")) {
      if (method === "GET" || method === "HEAD") return route.continue();
      state.unexpected.push({ method, path: url.pathname });
      return route.abort("blockedbyclient");
    }
    if (method !== "GET") {
      state.writes.push({ method, path: url.pathname });
      if (method === "POST" && url.pathname === "/api/account/signup-language") return route.fulfill({ status: 204, body: "" });
      state.unexpected.push({ method, path: url.pathname });
      return route.abort("blockedbyclient");
    }
    state.apiReads[url.pathname] = (state.apiReads[url.pathname] ?? 0) + 1;
    if (url.pathname === "/api/referrer/impact-card") {
      const read = { sequence: state.reads.length + 1, kind: state.kind, status: null };
      state.reads.push(read);
      // Install the gate before notifying the runner: loading is deterministic, not a timeout.
      const gate = state.kind === "loading" ? new Promise(resolve => state.pending.push(resolve)) : Promise.resolve();
      for (const resolve of state.watchers.splice(0)) resolve(read);
      await gate;
      read.status = state.kind === "error" ? 503 : 200;
      const payload = state.kind === "error" ? { error: CANARY } : state.kind === "insufficient" ? { state: "insufficient", seekerName: CANARY } : withCanaries(state.card);
      return json(payload, read.status);
    }
    if (url.pathname.startsWith("/api/trpc/")) {
      const procedures = url.pathname.slice("/api/trpc/".length).split(",");
      if (procedures.every(name => name === "auth.me")) return json(procedures.map(() => ({ result: { data: { json: base.signedIn } } })));
    }
    const ancillary = new Map([
      ["/api/notifications/unread-count", { count: 0 }], ["/api/notifications", { notifications: [], unreadCount: 0 }],
      ["/api/account/preferences", { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } }],
    ]);
    if (ancillary.has(url.pathname)) return json(ancillary.get(url.pathname));
    const hit = base.routes.get(url.pathname);
    if (hit) return json(hit.body, hit.status);
    state.unexpected.push({ method, path: url.pathname });
    return json({ error: "Not provided by local browser fixture" }, 501);
  });
  return state;
}
