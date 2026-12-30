// D-414: the optional first-request offer and its durable, canonical-person dismissal.
// Enrollment remains exclusively on the existing in-portal work-email routes.
import type { Express, Request } from "express";
import {
  BOTH_ROLES_PROMPT,
  BOTH_ROLES_PROMPT_DISMISS_PATH,
  BOTH_ROLES_PROMPT_PATH,
  bothRolesPromptDismissRequestSchema,
  bothRolesPromptDismissResponseSchema,
  bothRolesPromptQuerySchema,
  bothRolesPromptResponseSchema,
  shouldShowBothRolesPrompt,
} from "../shared/bothRolesPrompt";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { drizzleBothRolesPromptStore, type BothRolesPromptStore } from "./bothRolesPromptStore";
import { captureServerError } from "./sentry";

export { bothRolesPromptQueries, drizzleBothRolesPromptStore, type BothRolesPromptStore } from "./bothRolesPromptStore";

/** Only this person's sole first request can offer the sheet; dismissals survive reloads and linked logins. */
export async function bothRolesPromptFor(store: BothRolesPromptStore, input: { userId: number; requestId: number }): Promise<boolean> {
  const userIds = await store.personUserIds(input.userId);
  const firstRequestIds = await store.firstRequestIds(userIds);
  if (firstRequestIds.length !== 1 || firstRequestIds[0] !== input.requestId) return false;
  if (await store.dismissed(userIds, input.requestId)) return false;
  return shouldShowBothRolesPrompt({ requestId: input.requestId, firstRequestIds, hasVerifiedWorkEmail: await store.hasVerifiedWorkEmail(userIds) });
}

export type BothRolesPromptRouteDeps = {
  resolveIdentity(req: Request): Promise<{ account: { id: number } } | undefined>;
  enabled?: () => boolean;
  store?: () => Promise<BothRolesPromptStore | null>;
};

/** The switch, store and eligibility helpers shared by the person routes and the agent routes. */
export type BothRolesPromptAccessDeps = {
  enabled?: () => boolean;
  store?: () => Promise<BothRolesPromptStore | null>;
};

export type BothRolesPromptReadResult =
  | { outcome: "off" }
  | { outcome: "unavailable" }
  | { outcome: "ok"; show: boolean };

export type BothRolesPromptDismissResult = {
  outcome: "off" | "unavailable" | "recorded" | "replayed" | "not_eligible";
};

export async function loadBothRolesPromptStore(): Promise<BothRolesPromptStore | null> {
  const { getDb } = await import("./db");
  const db = await getDb();
  return db ? drizzleBothRolesPromptStore(db) : null;
}

/** One shared reader: the same switch, store lookup and eligibility for the person and agent routes. */
export async function readBothRolesPrompt(userId: number, requestId: number, deps: BothRolesPromptAccessDeps = {}): Promise<BothRolesPromptReadResult> {
  if (!(deps.enabled ?? (() => BOTH_ROLES_PROMPT))()) return { outcome: "off" };
  const store = await (deps.store ?? loadBothRolesPromptStore)();
  if (!store) return { outcome: "unavailable" };
  return { outcome: "ok", show: await bothRolesPromptFor(store, { userId, requestId }) };
}

/** One shared dismissal: a single `store.dismiss({ userId, requestId })` call with the same switch and store lookup. */
export async function dismissBothRolesPromptForUser(userId: number, requestId: number, deps: BothRolesPromptAccessDeps = {}): Promise<BothRolesPromptDismissResult> {
  if (!(deps.enabled ?? (() => BOTH_ROLES_PROMPT))()) return { outcome: "off" };
  const store = await (deps.store ?? loadBothRolesPromptStore)();
  if (!store) return { outcome: "unavailable" };
  return { outcome: await store.dismiss({ userId, requestId }) };
}

export function registerBothRolesPromptRoutes(app: Express, deps: BothRolesPromptRouteDeps): void {
  const enabled = deps.enabled ?? (() => BOTH_ROLES_PROMPT);
  const loadStore = deps.store ?? loadBothRolesPromptStore;
  app.get(BOTH_ROLES_PROMPT_PATH, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to continue" });
      const query = bothRolesPromptQuerySchema.safeParse(req.query);
      if (!query.success) return res.status(400).json({ error: "Send the request you just sent" });
      const result = await readBothRolesPrompt(identity.account.id, query.data.requestId, { enabled, store: loadStore });
      if (result.outcome === "off") return res.status(404).json({ error: "Not found" });
      if (result.outcome === "unavailable") return res.status(503).json({ error: "This is unavailable right now" });
      return res.json(bothRolesPromptResponseSchema.parse({ show: result.show }));
    } catch (error) {
      captureServerError(error, { area: "both_roles_prompt" });
      return res.status(500).json({ error: "This is unavailable right now" });
    }
  });

  app.post(BOTH_ROLES_PROMPT_DISMISS_PATH, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    if (!isTrustedAuthPost(req)) return res.status(403).json({ error: "Use this page to save your choice" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to continue" });
      const body = bothRolesPromptDismissRequestSchema.safeParse(req.body);
      if (!body.success) return res.status(400).json({ error: "Choose the request you just sent" });
      const result = await dismissBothRolesPromptForUser(identity.account.id, body.data.requestId, { enabled, store: loadStore });
      if (result.outcome === "off") return res.status(404).json({ error: "Not found" });
      if (result.outcome === "unavailable") return res.status(503).json({ error: "We could not save your choice. Try again." });
      if (result.outcome === "not_eligible") return res.status(404).json({ error: "This offer is no longer available" });
      return res.json(bothRolesPromptDismissResponseSchema.parse({ dismissed: true }));
    } catch (error) {
      captureServerError(error, { area: "both_roles_prompt_dismiss" });
      return res.status(500).json({ error: "We could not save your choice. Try again." });
    }
  });
}
