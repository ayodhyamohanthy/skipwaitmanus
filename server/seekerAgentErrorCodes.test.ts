// D-443 (2), AGENT-CODE: every /api/agent/v1/* error answer carries a stable machine-readable
// `code` beside its existing plain `error` sentence (statuses, sentences, headers and limits
// unchanged), with `Retry-After` on the 429 limiter answer. One shared vocabulary lives beside
// AGENT_ERROR in shared/seekerAgents.ts.
import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as shared from "../shared/seekerAgents";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } = shared;
// Read through a loose view so this red-first test loads on origin/main (before the new exports)
// and fails on the missing `code` in response bodies rather than on a missing export.
const contract = shared as unknown as {
  AGENT_ERROR_CODE?: Record<string, string>;
  AGENT_ROUTE_ERROR_CODES?: readonly string[];
  agentErrorBody?: (code: string, error: string) => unknown;
  agentErrorCodeOf?: (error: string) => string | undefined;
};

const NOW = new Date("2027-01-02T10:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const SNAKE = /^[a-z][a-z0-9_]*$/;

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "error-code-check", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: true,
  autoSend: false, maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  allowed?: boolean;
  listRequestsError?: boolean;
} = {}) {
  const store = {
    findGrantByKeyHash: vi.fn(async () => ("grant" in options ? options.grant : grantFor())),
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async () => undefined,
    listEvents: async () => [],
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => (options.allowed ?? true) && userId === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => {
      if (options.listRequestsError) throw new Error("store unavailable");
      return [];
    },
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
  });
  return { app, store };
}

const withKey = (req: request.Test, key = KEY) => req.set("Authorization", `Bearer ${key}`);
const getMe = (app: express.Express, key = KEY) => withKey(request(app).get("/api/agent/v1/me"), key);
const withdraw = (app: express.Express, id: string) => withKey(request(app).post(`/api/agent/v1/requests/${id}/withdraw`));

afterEach(() => resetAgentCallWindowsForTest());

describe("agent error code envelope (D-443 (2), AGENT-CODE)", () => {
  it("answers missing and unknown keys with distinct stable codes and the existing 401 sentence", async () => {
    const missing = await request(makeApp().app).get("/api/agent/v1/me");
    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({ code: "bad_key", error: AGENT_ERROR.badKey });

    const unknown = await getMe(makeApp({ grant: undefined }).app);
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual({ code: "unknown_key", error: AGENT_ERROR.badKey });
    expect(unknown.body.code).not.toBe(missing.body.code);
  });

  it("keeps revoked, expired and paused statuses and sentences with their matching codes", async () => {
    const revoked = await getMe(makeApp({ grant: grantFor({ revokedAt: new Date(NOW.getTime() - 1000) }) }).app);
    expect(revoked.status).toBe(401);
    expect(revoked.body).toEqual({ code: "revoked", error: AGENT_ERROR.revoked });

    const expired = await getMe(makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1000) }) }).app);
    expect(expired.status).toBe(401);
    expect(expired.body).toEqual({ code: "expired", error: AGENT_ERROR.expired });

    const paused = await getMe(makeApp({ paused: true }).app);
    expect(paused.status).toBe(403);
    expect(paused.body).toEqual({ code: "paused", error: AGENT_ERROR.paused });
  });

  it("adds the matching code to a missing-scope refusal without changing its status or sentence", async () => {
    const write = await withdraw(makeApp({ grant: grantFor({ canSend: false }) }).app, "1");
    expect(write.status).toBe(403);
    expect(write.body).toEqual({ code: "withdraw_scope", error: AGENT_ERROR.withdrawScope });

    const draft = await withKey(request(makeApp({ grant: grantFor({ canDraft: false }) }).app).post("/api/agent/v1/drafts")).send({});
    expect(draft.status).toBe(403);
    expect(draft.body).toEqual({ code: "scope", error: AGENT_ERROR.scope });
  });

  it("answers the disabled entrance 404 with its code", async () => {
    const res = await request(makeApp({ enabled: false }).app).get("/api/agent/v1/me");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ code: "not_found", error: "Not found" });
  });

  it("keeps representative route errors' statuses and sentences and adds their codes", async () => {
    const invalidId = await withdraw(makeApp().app, "not-a-number");
    expect(invalidId.status).toBe(400);
    expect(invalidId.body).toEqual({ code: "invalid_referral_reference", error: "Invalid referral reference" });

    const unavailable = await withKey(request(makeApp({ listRequestsError: true }).app).get("/api/agent/v1/requests"));
    expect(unavailable.status).toBe(503);
    expect(unavailable.body).toEqual({
      code: "referral_requests_unavailable",
      error: "Your referral requests are unavailable right now. Try again in a moment.",
    });
  });

  it("answers the 429 limiter body with code rate_limited and Retry-After", async () => {
    const { app } = makeApp();
    const events = () => withKey(request(app).get("/api/agent/v1/events"));
    for (let call = 0; call < 30; call += 1) {
      resetAgentCallWindowsForTest();
      expect((await events()).status, `call ${call + 1}`).toBe(200);
    }
    resetAgentCallWindowsForTest();
    const over = await events();
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ code: "rate_limited", error: AGENT_ERROR.rateLimited });
    expect(String(over.headers["retry-after"] ?? "")).toMatch(/^\d+$/);
  });

  it("answers the per-grant call cap 429 with the same rate_limited code and sentence", async () => {
    const { app } = makeApp();
    for (let call = 0; call < AGENT_HOURLY_CALL_CAP; call += 1) expect((await getMe(app)).status, `call ${call + 1}`).toBe(200);
    const over = await getMe(app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ code: "rate_limited", error: AGENT_ERROR.rateLimited });
  });
});

describe("the shared agent error code vocabulary is one closed table", () => {
  it("maps every AGENT_ERROR key to a unique lower-snake code with the agreed entrance codes", () => {
    const table = contract.AGENT_ERROR_CODE;
    expect(table, "AGENT_ERROR_CODE export exists").toBeDefined();
    if (!table) return;
    expect(Object.keys(table).sort()).toEqual(Object.keys(AGENT_ERROR).sort());
    const codes = Object.values(table);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code, code).toMatch(SNAKE);
    expect(table.badKey).toBe("bad_key");
    expect(table.revoked).toBe("revoked");
    expect(table.expired).toBe("expired");
    expect(table.paused).toBe("paused");
    expect(table.scope).toBe("scope");
    expect(table.rateLimited).toBe("rate_limited");
    expect(table.askLimit).toBe("agent_request_limit");
    expect(table.skippieSendScope).toBe("skippie_send_scope");
    expect(table.skippieAutoSend).toBe("auto_send_required");
    expect(contract.agentErrorCodeOf?.(AGENT_ERROR.revoked)).toBe("revoked");
    expect(contract.agentErrorCodeOf?.("A sentence no AGENT_ERROR key owns")).toBeUndefined();
  });

  it("folds the existing ad-hoc code families into the same vocabulary at their current values", () => {
    const table = contract.AGENT_ERROR_CODE;
    const routeCodes = contract.AGENT_ROUTE_ERROR_CODES ?? [];
    expect(table, "AGENT_ERROR_CODE export exists").toBeDefined();
    expect(contract.AGENT_ROUTE_ERROR_CODES, "AGENT_ROUTE_ERROR_CODES export exists").toBeDefined();
    if (!table) return;
    const vocabulary = new Set<string>([...Object.values(table), ...routeCodes]);
    expect(new Set(routeCodes).size).toBe(routeCodes.length);
    for (const code of routeCodes) expect(code, code).toMatch(SNAKE);
    for (const code of [
      "not_available_yet", "invalid_input", "not_found", "claim_changed", "claim_ended",
      "question_already_sent", "reply_already_sent", "idempotency_conflict", "temporarily_unavailable",
      "colleague_not_found", "colleague_unavailable", "colleague_at_capacity", "already_handed",
      "unavailable", "interest_closed", "insufficient_credits", "own_employer", "storage_unavailable",
      "auth_expired", "duplicate_application", "provider_unavailable", "validation_failed",
      "grant", "needs_referrals", "cost_changed", "band_not_allowed", "budget_exhausted",
      "grant_unavailable", "payment_scope", "spend_conflict", "idempotency_conflict",
      "auto_send_required", "not_available", "invalid_request", "invalid_settings",
    ]) expect(vocabulary.has(code), code).toBe(true);
    expect(contract.agentErrorBody?.("bad_key", AGENT_ERROR.badKey)).toEqual({ code: "bad_key", error: AGENT_ERROR.badKey });
  });

  it("emits no bare json({ error }) body in server/seekerAgentRoutes.ts and every static code is in the vocabulary", () => {
    const source = readFileSync(new URL("./seekerAgentRoutes.ts", import.meta.url), "utf8");
    const table = contract.AGENT_ERROR_CODE;
    expect(table, "AGENT_ERROR_CODE export exists").toBeDefined();
    if (!table) return;
    const vocabulary = new Set<string>([...Object.values(table), ...(contract.AGENT_ROUTE_ERROR_CODES ?? [])]);
    let checked = 0;
    for (const match of source.matchAll(/\.json\(/g)) {
      const start = match.index + match[0].length;
      let depth = 1;
      let i = start;
      let quote: string | null = null;
      let template = false;
      let escaped = false;
      for (; i < source.length && depth > 0; i++) {
        const c = source[i];
        if (quote) { if (escaped) escaped = false; else if (c === "\\") escaped = true; else if (c === quote) quote = null; continue; }
        if (template) { if (escaped) escaped = false; else if (c === "\\") escaped = true; else if (c === "`") template = false; continue; }
        if (c === '"' || c === "'") { quote = c; continue; }
        if (c === "`") { template = true; continue; }
        if (c === "(") depth++;
        else if (c === ")") depth--;
      }
      const arg = source.slice(start, i - 1).trim();
      if (!arg.startsWith("{") || !arg.endsWith("}")) continue;
      const keys = topLevelKeys(arg);
      if (!keys.includes("error")) continue;
      checked++;
      expect(keys.includes("code"), `line ${source.slice(0, match.index).split("\n").length}: ${arg.slice(0, 120)}`).toBe(true);
    }
    expect(checked).toBeGreaterThan(0);
    for (const match of source.matchAll(/agentErrorBody\(\s*"([a-z][a-z0-9_]*)"/g)) {
      expect(vocabulary.has(match[1]), match[1]).toBe(true);
    }
  });
});

/** Top-level property keys of an object-literal body; spreads and nested values are skipped. */
function topLevelKeys(objectText: string): string[] {
  const keys: string[] = [];
  let depth = 0;
  let paren = 0;
  let bracket = 0;
  let quote: string | null = null;
  let template = false;
  let escaped = false;
  let current = "";
  for (let i = 1; i < objectText.length - 1; i++) {
    const c = objectText[i];
    if (quote) { current += c; if (escaped) escaped = false; else if (c === "\\") escaped = true; else if (c === quote) quote = null; continue; }
    if (template) { current += c; if (escaped) escaped = false; else if (c === "\\") escaped = true; else if (c === "`") template = false; continue; }
    if (c === '"' || c === "'") { quote = c; current += c; continue; }
    if (c === "`") { template = true; current += c; continue; }
    if (c === "(") paren++;
    if (c === ")") paren--;
    if (c === "[") bracket++;
    if (c === "]") bracket--;
    if (c === "{") depth++;
    if (c === "}") depth--;
    if (c === "," && depth === 0 && paren === 0 && bracket === 0) { keys.push(keyOf(current)); current = ""; continue; }
    current += c;
  }
  if (current.trim()) keys.push(keyOf(current));
  return keys;
}

function keyOf(property: string): string {
  const text = property.trim();
  if (text.startsWith("...")) return "...";
  const match = text.match(/^([A-Za-z0-9_$]+|"[^"]*"|'[^']*')\s*(?::|$)/);
  return match ? match[1].replace(/^["']|["']$/g, "") : "?";
}
