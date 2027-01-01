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
  bothRolesSessionPromptDismissRequestSchema,
  bothRolesSessionPromptQuerySchema,
  shouldShowBothRolesPrompt,
  shouldShowSessionPrompt,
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

/**
 * BOTH-ROLES-SESSION (owner, 31 Dec 2026): the same sheet at a first signed-in session for a
 * person who has not sent a request yet, so the offer reaches the seekers the request trigger
 * can never reach. Same store, same dismissal receipt, same sheet and same three work-email
 * calls. The offered receipt written here is the cohort anchor for the owner's test.
 */
export async function bothRolesSessionPromptFor(store: BothRolesPromptStore, input: { userId: number }): Promise<boolean> {
  const userIds = await store.personUserIds(input.userId);
  if (userIds.length === 0) return false;
  const firstRequestIds = await store.firstRequestIds(userIds);
  const show = shouldShowSessionPrompt({
    hasVerifiedWorkEmail: await store.hasVerifiedWorkEmail(userIds),
    hasAnyRequest: firstRequestIds.length > 0,
    dismissed: await store.dismissedAny(userIds),
  });
  // BOTH-ROLES-OFFERED-NOT-ON-READ (owner, 1 Jan 2027): the cohort receipt is a side effect on a page-load read, so its
  // failure must not become the answer. A receipt that cannot be written is logged and the sheet is still offered: a
  // missing denominator is a reporting problem, while a suppressed sheet or a 500 on page load is a person losing the
  // offer and a read failing for a reason that has nothing to do with what it was asked.
  if (show) {
    try {
      await store.recordOffered({ userId: input.userId, trigger: "first_session" });
    } catch (error) {
      console.error("both-roles: the first-session offered receipt was not written; the sheet is still offered", error);
    }
  }
  return show;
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

/** The first-session reader: same switch, same store lookup, the session eligibility above. */
export async function readBothRolesSessionPrompt(userId: number, deps: BothRolesPromptAccessDeps = {}): Promise<BothRolesPromptReadResult> {
  if (!(deps.enabled ?? (() => BOTH_ROLES_PROMPT))()) return { outcome: "off" };
  const store = await (deps.store ?? loadBothRolesPromptStore)();
  if (!store) return { outcome: "unavailable" };
  return { outcome: "ok", show: await bothRolesSessionPromptFor(store, { userId }) };
}

/** The first-session dismissal: one person-level receipt, no request id to name. */
export async function dismissBothRolesSessionPromptForUser(userId: number, deps: BothRolesPromptAccessDeps = {}): Promise<BothRolesPromptDismissResult> {
  if (!(deps.enabled ?? (() => BOTH_ROLES_PROMPT))()) return { outcome: "off" };
  const store = await (deps.store ?? loadBothRolesPromptStore)();
  if (!store) return { outcome: "unavailable" };
  return { outcome: await store.dismissSession({ userId }) };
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
      if (req.query.trigger === "first_session") {
        const session = bothRolesSessionPromptQuerySchema.safeParse(req.query);
        if (!session.success) return res.status(400).json({ error: "Send the request you just sent" });
        const sessionResult = await readBothRolesSessionPrompt(identity.account.id, { enabled, store: loadStore });
        if (sessionResult.outcome === "off") return res.status(404).json({ error: "Not found" });
        if (sessionResult.outcome === "unavailable") return res.status(503).json({ error: "This is unavailable right now" });
        return res.json(bothRolesPromptResponseSchema.parse({ show: sessionResult.show }));
      }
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
      if (req.body?.trigger === "first_session") {
        const sessionBody = bothRolesSessionPromptDismissRequestSchema.safeParse(req.body);
        if (!sessionBody.success) return res.status(400).json({ error: "Choose the request you just sent" });
        const sessionDismissal = await dismissBothRolesSessionPromptForUser(identity.account.id, { enabled, store: loadStore });
        if (sessionDismissal.outcome === "off") return res.status(404).json({ error: "Not found" });
        if (sessionDismissal.outcome === "unavailable") return res.status(503).json({ error: "We could not save your choice. Try again." });
        if (sessionDismissal.outcome === "not_eligible") return res.status(404).json({ error: "This offer is no longer available" });
        return res.json(bothRolesPromptDismissResponseSchema.parse({ dismissed: true }));
      }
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
