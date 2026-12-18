// D-414: the optional first-request offer and its durable, canonical-person dismissal.
// Enrollment remains exclusively on the existing in-portal work-email routes.
import type { Express, Request } from "express";
import {
  BOTH_ROLES_PROMPT,
  BOTH_ROLES_PROMPT_DISMISS_PATH,
  BOTH_ROLES_PROMPT_PATH,
  bothRolesPromptDismissRequestSchema,
  bothRolesPromptQuerySchema,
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

async function defaultStore(): Promise<BothRolesPromptStore | null> {
  const { getDb } = await import("./db");
  const db = await getDb();
  return db ? drizzleBothRolesPromptStore(db) : null;
}

export function registerBothRolesPromptRoutes(app: Express, deps: BothRolesPromptRouteDeps): void {
  const enabled = deps.enabled ?? (() => BOTH_ROLES_PROMPT);
  const loadStore = deps.store ?? defaultStore;
  app.get(BOTH_ROLES_PROMPT_PATH, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to continue" });
      const query = bothRolesPromptQuerySchema.safeParse(req.query);
      if (!query.success) return res.status(400).json({ error: "Send the request you just sent" });
      const store = await loadStore();
      if (!store) return res.status(503).json({ error: "This is unavailable right now" });
      return res.json({ show: await bothRolesPromptFor(store, { userId: identity.account.id, requestId: query.data.requestId }) });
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
      const store = await loadStore();
      if (!store) return res.status(503).json({ error: "We could not save your choice. Try again." });
      const result = await store.dismiss({ userId: identity.account.id, requestId: body.data.requestId });
      if (result === "not_eligible") return res.status(404).json({ error: "This offer is no longer available" });
      return res.json({ dismissed: true });
    } catch (error) {
      captureServerError(error, { area: "both_roles_prompt_dismiss" });
      return res.status(500).json({ error: "We could not save your choice. Try again." });
    }
  });
}
