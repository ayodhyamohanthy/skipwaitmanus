import { and, desc, eq, inArray, or } from "drizzle-orm";
import express, { type Express, type Request } from "express";
import { referralRequests, userBlocks, users } from "../drizzle/schema";
import { getDb } from "./db";
import { isDuplicateKeyError } from "./dbErrors";
import { withPushRecipientGate } from "./pushNotificationStore";

type Account = { id: number; openId: string; role?: "user" | "admin" };
type Identity = { account: Account };

export type BlockEntry = { id: number; blockedUserId: number; reason: string | null; createdAt: Date };
export type BlockResult = { id: number; blockedUserId: number; created: boolean };

/**
 * Authorization unavailability: the block/authorization decision cannot be
 * established (the database or the block lookup failed). Callers must answer
 * a truthful unavailable response, never an unsupported authorization result.
 */
export class BlockCheckUnavailableError extends Error {
  constructor(message = "Block checks are temporarily unavailable") {
    super(message);
    this.name = "BlockCheckUnavailableError";
  }
}

export type BlocksRouteDeps = {
  resolveIdentity: (req: Request) => Promise<Identity | undefined>;
  recordActivity?: (input: { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number }) => void | Promise<void>;
  blockUser?: (blockerUserId: number, blockedUserId: number, reason: string | null) => Promise<BlockResult>;
  unblockUser?: (blockerUserId: number, blockId: number) => Promise<{ unblocked: true }>;
  listBlocks?: (blockerUserId: number) => Promise<BlockEntry[]>;
  findCounterpart?: (userId: number, referralRequestId: number) => Promise<{ counterpartUserId: number }>;
};

// The cause-walking duplicate check (FND-3): drizzle wraps the mysql2 error.

export async function defaultBlockUser(blockerUserId: number, blockedUserId: number, reason: string | null): Promise<BlockResult> {
  const db = await getDb();
  if (!db) throw new BlockCheckUnavailableError();
  if (blockedUserId === blockerUserId) throw new Error("You cannot block yourself");
  const targets = await db.select({ id: users.id, canonicalPersonId: users.canonicalPersonId }).from(users).where(inArray(users.id, [blockerUserId, blockedUserId]));
  if (!targets.some(row => row.id === blockedUserId)) throw new Error("This member is not available");
  // PUSH-integration: acquire both recipient gates in ascending person order
  // before the block row is written, serializing the block against dispatch.
  const personIds = targets.map(row => row.canonicalPersonId).filter((id): id is number => typeof id === "number" && Number.isInteger(id) && id > 0);
  try {
    return await db.transaction(async tx => withPushRecipientGate(tx as never, personIds, async () => {
      const prior = (await tx.select({ id: userBlocks.id }).from(userBlocks).where(and(eq(userBlocks.blockerUserId, blockerUserId), eq(userBlocks.blockedUserId, blockedUserId))).limit(1))[0];
      if (prior) return { id: prior.id, blockedUserId, created: false };
      const inserted = await tx.insert(userBlocks).values({ blockerUserId, blockedUserId, reason });
      return { id: Number(inserted[0].insertId), blockedUserId, created: true };
    }, new Date()));
  } catch (error) {
    // A concurrent first block can win the unique pair race; re-read so the
    // second writer still reports an idempotent re-block instead of a 500.
    if (!isDuplicateKeyError(error)) throw error;
    const winner = (await db.select({ id: userBlocks.id }).from(userBlocks).where(and(eq(userBlocks.blockerUserId, blockerUserId), eq(userBlocks.blockedUserId, blockedUserId))).limit(1))[0];
    if (!winner) throw error;
    return { id: winner.id, blockedUserId, created: false };
  }
}

export async function defaultUnblockUser(blockerUserId: number, blockId: number): Promise<{ unblocked: true }> {
  const db = await getDb();
  if (!db) throw new BlockCheckUnavailableError();
  const result = await db.delete(userBlocks).where(and(eq(userBlocks.id, blockId), eq(userBlocks.blockerUserId, blockerUserId)));
  if (Number(result[0]?.affectedRows ?? 0) === 0) throw new Error("This block could not be found");
  return { unblocked: true };
}

export async function defaultListBlocks(blockerUserId: number): Promise<BlockEntry[]> {
  const db = await getDb();
  if (!db) throw new BlockCheckUnavailableError();
  return db.select({ id: userBlocks.id, blockedUserId: userBlocks.blockedUserId, reason: userBlocks.reason, createdAt: userBlocks.createdAt }).from(userBlocks).where(eq(userBlocks.blockerUserId, blockerUserId)).orderBy(desc(userBlocks.createdAt)).limit(100);
}

export async function defaultFindCounterpart(userId: number, referralRequestId: number): Promise<{ counterpartUserId: number }> {
  const db = await getDb();
  if (!db) throw new BlockCheckUnavailableError();
  const row = (await db.select({ jobSeekerId: referralRequests.jobSeekerId, referrerId: referralRequests.referrerId }).from(referralRequests).where(eq(referralRequests.id, referralRequestId)).limit(1))[0];
  if (!row || (row.jobSeekerId !== userId && row.referrerId !== userId)) throw new Error("This conversation is not available");
  const counterpart = userId === row.jobSeekerId ? row.referrerId : row.jobSeekerId;
  if (!counterpart) throw new Error("This conversation does not have another participant yet");
  return { counterpartUserId: counterpart };
}

/** Either direction counts: exported for later thread/inbox enforcement (not wired here). */
export async function isBlockedBetween(userA: number, userB: number): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new BlockCheckUnavailableError();
  const rows = await db.select({ id: userBlocks.id }).from(userBlocks).where(or(and(eq(userBlocks.blockerUserId, userA), eq(userBlocks.blockedUserId, userB)), and(eq(userBlocks.blockerUserId, userB), eq(userBlocks.blockedUserId, userA)))).limit(1);
  return rows.length > 0;
}

/**
 * Batched block check for referral lists and thread guards. Returns the subset
 * of request ids where the other participant is blocked with the viewer, in
 * either direction. Queries are bounded per chunk without truncating coverage.
 */
export async function getBlockedRequestIds(userId: number, requestIds: number[]): Promise<Set<number>> {
  const blocked = new Set<number>();
  const db = await getDb();
  if (!db) throw new BlockCheckUnavailableError();
  const ids = Array.from(new Set(requestIds.filter(id => Number.isInteger(id) && id > 0)));
  const chunkSize = 200;
  for (let offset = 0; offset < ids.length; offset += chunkSize) {
    const rows = await db.select({ requestId: referralRequests.id, jobSeekerId: referralRequests.jobSeekerId, referrerId: referralRequests.referrerId })
      .from(referralRequests).where(inArray(referralRequests.id, ids.slice(offset, offset + chunkSize)));
    const counterparts = Array.from(new Set(rows.map(row => row.jobSeekerId === userId ? row.referrerId : row.jobSeekerId)
      .filter((id): id is number => id !== null && id !== undefined)));
    if (counterparts.length === 0) continue;
    // Scope both directions to this chunk's participants. A global row cap can
    // otherwise hide the relevant pair behind unrelated blocks.
    const blocks = await db.select({ blockerUserId: userBlocks.blockerUserId, blockedUserId: userBlocks.blockedUserId })
      .from(userBlocks).where(or(
        and(eq(userBlocks.blockerUserId, userId), inArray(userBlocks.blockedUserId, counterparts)),
        and(eq(userBlocks.blockedUserId, userId), inArray(userBlocks.blockerUserId, counterparts)),
      ));
    const blockedWith = new Set<number>();
    for (const block of blocks) blockedWith.add(block.blockerUserId === userId ? block.blockedUserId : block.blockerUserId);
    for (const row of rows) {
      const other = row.jobSeekerId === userId ? row.referrerId : row.jobSeekerId;
      if (other !== null && other !== undefined && blockedWith.has(other)) blocked.add(row.requestId);
    }
  }
  return blocked;
}

export async function getThreadBlockStatus(userId: number, requestId: number): Promise<{ blocked: boolean }> {
  if (!Number.isInteger(requestId) || requestId <= 0) return { blocked: false };
  return { blocked: (await getBlockedRequestIds(userId, [requestId])).has(requestId) };
}

function toPositiveInt(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isInteger(raw) && raw > 0) return raw;
  if (typeof raw === "string" && raw.trim() !== "") {
    const parsed = Number(raw.trim());
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function parseReason(raw: unknown): { valid: true; value: string | null } | { valid: false } {
  if (raw === undefined || raw === null) return { valid: true, value: null };
  if (typeof raw !== "string") return { valid: false };
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { valid: true, value: null };
  if (trimmed.length > 255) return { valid: false };
  return { valid: true, value: trimmed };
}

export function registerBlocksRoutes(app: Express, deps: BlocksRouteDeps) {
  const record = (input: Parameters<NonNullable<BlocksRouteDeps["recordActivity"]>>[0]) => {
    try {
      const result = deps.recordActivity?.(input);
      if (result instanceof Promise) result.catch(() => undefined);
    } catch { /* activity logging never breaks the request */ }
  };
  const doBlock = deps.blockUser ?? defaultBlockUser;
  const doUnblock = deps.unblockUser ?? defaultUnblockUser;
  const listMine = deps.listBlocks ?? defaultListBlocks;
  const findCounterpart = deps.findCounterpart ?? defaultFindCounterpart;
  const blockingUnavailable = (res: express.Response) => {
    res.set("Cache-Control", "private, no-store");
    return res.status(503).json({ error: "Blocking is temporarily unavailable" });
  };

  app.post("/api/blocks", express.json(), async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to block members" });
      const body = (req.body ?? {}) as Record<string, unknown>;
      const hasBlockedKey = body.blockedUserId !== undefined && body.blockedUserId !== null;
      const hasReferralKey = body.referralRequestId !== undefined && body.referralRequestId !== null;
      if (!hasBlockedKey && !hasReferralKey) return res.status(400).json({ error: "Choose who to block" });
      if (hasBlockedKey && hasReferralKey) return res.status(400).json({ error: "Block by member or by conversation, not both" });
      const parsedReason = parseReason(body.reason);
      if (!parsedReason.valid) return res.status(400).json({ error: "Keep the reason under 255 characters" });
      let targetUserId: number | undefined;
      if (hasBlockedKey) {
        targetUserId = toPositiveInt(body.blockedUserId);
        if (targetUserId === undefined) return res.status(400).json({ error: "Invalid member" });
        if (targetUserId === identity.account.id) return res.status(400).json({ error: "You cannot block yourself" });
      } else {
        const referralRequestId = toPositiveInt(body.referralRequestId);
        if (referralRequestId === undefined) return res.status(400).json({ error: "Invalid conversation reference" });
        targetUserId = (await findCounterpart(identity.account.id, referralRequestId)).counterpartUserId;
      }
      const result = await doBlock(identity.account.id, targetUserId, parsedReason.value);
      record({ actorUserId: identity.account.id, action: "block.created", outcome: "success", resourceType: "user_block", resourceId: result.id });
      res.status(result.created ? 201 : 200).json({ blocked: true, created: result.created, id: result.id, blockedUserId: result.blockedUserId });
    } catch (error) {
      if (error instanceof BlockCheckUnavailableError) return blockingUnavailable(res);
      const message = error instanceof Error ? error.message : "We could not save this block";
      if (/cannot block yourself/i.test(message)) return res.status(400).json({ error: message });
      if (/another participant/i.test(message)) return res.status(400).json({ error: message });
      if (/not available|could not be found/i.test(message)) return res.status(404).json({ error: message });
      res.status(500).json({ error: "We could not save this block" });
    }
  });

  app.get("/api/blocks/mine", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to view your blocks" });
      res.set("Cache-Control", "private, no-store");
      res.json({ blocks: await listMine(identity.account.id) });
    } catch (error) {
      if (error instanceof BlockCheckUnavailableError) return blockingUnavailable(res);
      res.status(500).json({ error: "We could not load your blocks" });
    }
  });

  app.delete("/api/blocks/:id", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to manage blocks" });
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid block reference" });
      await doUnblock(identity.account.id, id);
      record({ actorUserId: identity.account.id, action: "block.removed", outcome: "success", resourceType: "user_block", resourceId: id });
      res.json({ unblocked: true });
    } catch (error) {
      if (error instanceof BlockCheckUnavailableError) return blockingUnavailable(res);
      const message = error instanceof Error ? error.message : "We could not remove this block";
      if (/could not be found/i.test(message)) return res.status(404).json({ error: message });
      res.status(500).json({ error: "We could not remove this block" });
    }
  });
}
