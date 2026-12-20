// ALERTS-channels (D-571): encrypted one-destination-per-person store for non-email alert
// channels. Webhook URLs and WhatsApp phone numbers are stored only as AES-256-GCM ciphertext
// (key derived from JWT_SECRET with domain skipwait:alert-channel:) plus a keyed lookup hash and
// a masked hint. Routes return only the hint; decryption happens only in the send path.
import {
  createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual,
} from "node:crypto";
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import {
  alertChannelDeliveries, alertChannelDestinations, canonicalPeople, operationalActivityLogs, users,
} from "../drizzle/schema";
import {
  WHATSAPP_VERIFY_CODE_LENGTH, WHATSAPP_VERIFY_CODE_TTL_MS, WHATSAPP_VERIFY_MAX_ATTEMPTS,
  WHATSAPP_VERIFY_MAX_SENDS_PER_DAY, WHATSAPP_VERIFY_RESEND_INTERVAL_MS,
  isValidSlackAlertWebhookUrl, isValidTeamsAlertWebhookUrl, maskAlertChannelDestination,
  normalizeWhatsAppPhone, slackChannelPutInputSchema, teamsChannelPutInputSchema,
  whatsappStartInputSchema, whatsappVerifyInputSchema,
  type AlertChannel, type AlertChannelDestination, type AlertChannelStatusResponse,
} from "../shared/alertChannels";
import { isDuplicateKeyError } from "./dbErrors";
import { sendWhatsAppVerificationCode } from "./whatsappAlertDelivery";

export type AlertChannelsDb = NonNullable<Awaited<ReturnType<typeof import("./db").getDb>>>;
type Queryable = Pick<AlertChannelsDb, "select" | "update" | "delete" | "insert">;
type Transactional = Queryable & Pick<AlertChannelsDb, "transaction">;

const DEV_SECRET = "skipwait-local-development-secret";
const CODE_DOMAIN = "skipwait:alert-channel:";
const LOOKUP_DOMAIN = "skipwait:alert-channel-lookup:";
const CODE_HASH_DOMAIN = "skipwait:alert-channel-code:";

/** Activity actions written for channel changes and deliveries; metadata never holds a URL, phone or code. */
export const ALERT_CHANNEL_ACTIVITIES = {
  slackConnected: "alert_channel.slack_connected",
  teamsConnected: "alert_channel.teams_connected",
  whatsappStarted: "alert_channel.whatsapp_started",
  whatsappVerified: "alert_channel.whatsapp_verified",
  disconnected: "alert_channel.disconnected",
  whatsappStopped: "alert_channel.whatsapp_stopped",
  whatsappCodeSent: "alert_channel.whatsapp_code_sent",
  deliverySent: "alert_channel.delivery_sent",
  deliveryFailed: "alert_channel.delivery_failed",
} as const;

/** Every persisted action this feature writes; erasure removes these rows for the person's accounts. */
export const ALERT_CHANNEL_ACTIVITY_ACTIONS: readonly string[] = Object.values(ALERT_CHANNEL_ACTIVITIES);

export type AlertChannelActivity = {
  actorUserId?: number;
  action: string;
  outcome: "success" | "failure" | "denied";
  resourceType?: string;
  resourceId?: string | number;
  metadata?: Record<string, string | number | boolean | null | undefined>;
};

export type AlertChannelsErrorCode =
  | "invalid_input" | "sign_in_required" | "account_not_ready" | "destination_taken"
  | "no_pending_verification" | "invalid_code" | "too_many_attempts"
  | "resend_too_soon" | "daily_send_limit" | "provider_failed" | "unavailable";

const ERROR_STATUS: Readonly<Record<AlertChannelsErrorCode, number>> = {
  invalid_input: 400,
  sign_in_required: 401,
  account_not_ready: 403,
  destination_taken: 409,
  no_pending_verification: 400,
  invalid_code: 400,
  too_many_attempts: 400,
  resend_too_soon: 429,
  daily_send_limit: 429,
  provider_failed: 503,
  unavailable: 503,
};

export class AlertChannelsStoreError extends Error {
  readonly code: AlertChannelsErrorCode;
  readonly status: number;
  constructor(code: AlertChannelsErrorCode, message: string) {
    super(message);
    this.name = "AlertChannelsStoreError";
    this.code = code;
    this.status = ERROR_STATUS[code];
  }
}

function secretOf(secret?: string): string {
  const candidate = secret ?? process.env.JWT_SECRET ?? "";
  return candidate.trim() ? candidate : DEV_SECRET;
}

export function alertChannelEncryptionKey(secret?: string): Buffer {
  return createHash("sha256").update(`${CODE_DOMAIN}${secretOf(secret)}`).digest();
}
function alertChannelLookupKey(secret?: string): Buffer {
  return createHash("sha256").update(`${LOOKUP_DOMAIN}${secretOf(secret)}`).digest();
}
function alertChannelCodeHashKey(secret?: string): Buffer {
  return createHash("sha256").update(`${CODE_HASH_DOMAIN}${secretOf(secret)}`).digest();
}

/** AES-256-GCM `iv:data` base64, matching the existing Slack webhook encryption shape. */
export function encryptAlertChannelDestination(destination: string, secret?: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", alertChannelEncryptionKey(secret), iv);
  const encrypted = Buffer.concat([cipher.update(destination, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `${iv.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptAlertChannelDestination(stored: string, secret?: string): string | undefined {
  try {
    const [ivPart, dataPart] = stored.split(":");
    if (!ivPart || !dataPart) return undefined;
    const decipher = createDecipheriv("aes-256-gcm", alertChannelEncryptionKey(secret), Buffer.from(ivPart, "base64"));
    const payload = Buffer.from(dataPart, "base64");
    if (payload.length < 16) return undefined;
    decipher.setAuthTag(payload.subarray(-16));
    return Buffer.concat([decipher.update(payload.subarray(0, -16)), decipher.final()]).toString("utf8");
  } catch {
    return undefined;
  }
}

export function normalizeAlertChannelDestination(channel: AlertChannel, destination: string): string | null {
  if (channel === "whatsapp") return normalizeWhatsAppPhone(destination);
  const trimmed = destination.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Keyed HMAC-SHA-256 of the normalised destination; never a plaintext copy. */
export function alertChannelDestinationLookup(channel: AlertChannel, destination: string, secret?: string): string {
  const normalized = normalizeAlertChannelDestination(channel, destination) ?? destination.trim();
  return createHmac("sha256", alertChannelLookupKey(secret)).update(`${channel}:${normalized}`).digest("hex");
}

export function hashWhatsAppVerificationCode(canonicalPersonId: number, code: string, secret?: string): string {
  return createHmac("sha256", alertChannelCodeHashKey(secret)).update(`${canonicalPersonId}:${code}`).digest("hex");
}

function safeEqualHex(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function generateVerificationCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(WHATSAPP_VERIFY_CODE_LENGTH, "0");
}

function utcDayBounds(nowMs: number): { start: Date; end: Date } {
  const startMs = Math.floor(nowMs / 86_400_000) * 86_400_000;
  return { start: new Date(startMs), end: new Date(startMs + 86_400_000) };
}

/** The caller's canonical person; every destination is owned by the person, never by another account. */
export async function canonicalPersonIdOf(db: Queryable, userId: number): Promise<number> {
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new AlertChannelsStoreError("sign_in_required", "Sign in to manage your alerts.");
  }
  const rows = await db.select({ canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.id, userId)).limit(1);
  const personId = rows[0]?.canonicalPersonId;
  if (personId === null || personId === undefined || !Number.isSafeInteger(personId) || personId <= 0) {
    throw new AlertChannelsStoreError("account_not_ready", "Sign in again to manage your alerts.");
  }
  return personId;
}

export type AlertChannelsStoreDeps = {
  now?: () => number;
  secret?: () => string;
  /** Test seam for the verification-code send; production calls the WhatsApp transport. */
  sendVerificationCode?: (input: { phone: string; code: string }) => Promise<{ sent: boolean; reason: string }>;
};

export type AlertChannelMutation = { destination: AlertChannelDestination; destinationId: number };
export type ActiveAlertChannelDestination = {
  id: number;
  channel: AlertChannel;
  destination: string;
  hint: string;
};

export type AlertChannelsStore = {
  getStatus(userId: number): Promise<AlertChannelStatusResponse>;
  connectWebhook(userId: number, channel: "slack" | "teams", rawInput: unknown): Promise<AlertChannelMutation>;
  disconnect(userId: number): Promise<AlertChannelStatusResponse>;
  startWhatsApp(userId: number, rawInput: unknown): Promise<AlertChannelMutation>;
  verifyWhatsApp(userId: number, rawInput: unknown): Promise<AlertChannelMutation>;
  deactivateByWhatsAppPhone(phone: string, nowMs?: number): Promise<{ deactivated: boolean; destinationId?: number; canonicalPersonId?: number }>;
  getActiveDestinationForPerson(canonicalPersonId: number): Promise<ActiveAlertChannelDestination | null>;
  countWhatsAppSentThisMonth(monthStart: Date, monthEndExclusive: Date): Promise<number>;
};

type DestinationRow = {
  id: number;
  canonicalPersonId: number;
  channel: AlertChannel;
  destinationCiphertext: string;
  destinationHint: string;
  isActive: boolean;
  verifiedAt: Date | string | null;
  verificationCodeHash: string | null;
  verificationExpiresAt: Date | string | null;
  verificationAttempts: number;
  verificationSentAt: Date | string | null;
};

const destinationColumns = {
  id: alertChannelDestinations.id,
  canonicalPersonId: alertChannelDestinations.canonicalPersonId,
  channel: alertChannelDestinations.channel,
  destinationCiphertext: alertChannelDestinations.destinationCiphertext,
  destinationHint: alertChannelDestinations.destinationHint,
  isActive: alertChannelDestinations.isActive,
  verifiedAt: alertChannelDestinations.verifiedAt,
  verificationCodeHash: alertChannelDestinations.verificationCodeHash,
  verificationExpiresAt: alertChannelDestinations.verificationExpiresAt,
  verificationAttempts: alertChannelDestinations.verificationAttempts,
  verificationSentAt: alertChannelDestinations.verificationSentAt,
};

function destinationStatus(row: DestinationRow): AlertChannelDestination["status"] {
  return row.channel === "whatsapp" && row.verifiedAt === null ? "pending_verification" : "active";
}

async function withConflictGuard(tx: Queryable, channel: AlertChannel, lookup: string, personId: number): Promise<void> {
  const conflicts = await tx.select({
    id: alertChannelDestinations.id,
    canonicalPersonId: alertChannelDestinations.canonicalPersonId,
    isActive: alertChannelDestinations.isActive,
  }).from(alertChannelDestinations)
    .where(and(eq(alertChannelDestinations.channel, channel), eq(alertChannelDestinations.destinationLookup, lookup)))
    .limit(1);
  const conflict = conflicts[0];
  if (!conflict || conflict.canonicalPersonId === personId) return;
  if (conflict.isActive) {
    throw new AlertChannelsStoreError(
      "destination_taken",
      "This destination is already connected to another SkipWait account. Disconnect it there first.",
    );
  }
  // An inactive row has no recipient left to protect; freeing it lets the same destination connect here.
  await tx.delete(alertChannelDestinations).where(eq(alertChannelDestinations.id, conflict.id));
}

async function lockPerson(tx: Queryable, personId: number): Promise<void> {
  const locked = await tx.select({ id: canonicalPeople.id }).from(canonicalPeople)
    .where(eq(canonicalPeople.id, personId)).limit(1).for("update");
  if (!locked[0]) throw new AlertChannelsStoreError("account_not_ready", "Sign in again to manage your alerts.");
}

export function createAlertChannelsStore(db: Transactional, deps: AlertChannelsStoreDeps = {}): AlertChannelsStore {
  const nowMsFn = deps.now ?? Date.now;
  const secretFn = deps.secret ?? (() => secretOf());
  const sendCode = deps.sendVerificationCode ?? (async ({ phone, code }) => {
    const result = await sendWhatsAppVerificationCode(phone, code);
    return { sent: result.sent, reason: result.reason };
  });

  return {
    async getStatus(userId) {
      const personId = await canonicalPersonIdOf(db, userId);
      const rows = await db.select(destinationColumns).from(alertChannelDestinations)
        .where(eq(alertChannelDestinations.canonicalPersonId, personId)).limit(1);
      const row = rows[0] as DestinationRow | undefined;
      if (!row || !row.isActive) return { destination: null };
      return {
        destination: { channel: row.channel, status: destinationStatus(row), hint: row.destinationHint },
      };
    },

    async connectWebhook(userId, channel, rawInput) {
      const parsed = channel === "slack"
        ? slackChannelPutInputSchema.safeParse(rawInput)
        : teamsChannelPutInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        throw new AlertChannelsStoreError(
          "invalid_input",
          parsed.error.issues[0]?.message ?? "Check the webhook URL and try again.",
        );
      }
      const destination = parsed.data.webhookUrl;
      const secret = secretFn();
      const lookup = alertChannelDestinationLookup(channel, destination, secret);
      const hint = maskAlertChannelDestination(channel, destination);
      const ciphertext = encryptAlertChannelDestination(destination, secret);
      try {
        return await db.transaction(async tx => {
          const personId = await canonicalPersonIdOf(tx, userId);
          await lockPerson(tx, personId);
          await withConflictGuard(tx, channel, lookup, personId);
          const existing = (await tx.select(destinationColumns).from(alertChannelDestinations)
            .where(eq(alertChannelDestinations.canonicalPersonId, personId)).limit(1).for("update"))[0] as DestinationRow | undefined;
          const now = new Date(nowMsFn());
          if (existing) {
            await tx.update(alertChannelDestinations).set({
              userId,
              channel,
              destinationCiphertext: ciphertext,
              destinationLookup: lookup,
              destinationHint: hint,
              isActive: true,
              verifiedAt: now,
              verificationCodeHash: null,
              verificationExpiresAt: null,
              verificationAttempts: 0,
              verificationSentAt: null,
              updatedAt: now,
            }).where(eq(alertChannelDestinations.id, existing.id));
            return { destination: { channel, status: "active" as const, hint }, destinationId: existing.id };
          }
          const inserted = await tx.insert(alertChannelDestinations).values({
            canonicalPersonId: personId,
            userId,
            channel,
            destinationCiphertext: ciphertext,
            destinationLookup: lookup,
            destinationHint: hint,
            isActive: true,
            verifiedAt: now,
            verificationCodeHash: null,
            verificationExpiresAt: null,
            verificationAttempts: 0,
            verificationSentAt: null,
            createdAt: now,
            updatedAt: now,
          });
          const id = insertId(inserted);
          return { destination: { channel, status: "active" as const, hint }, destinationId: id };
        });
      } catch (error) {
        if (error instanceof AlertChannelsStoreError) throw error;
        if (isDuplicateKeyError(error)) {
          throw new AlertChannelsStoreError(
            "destination_taken",
            "This destination is already connected to another SkipWait account. Disconnect it there first.",
          );
        }
        throw error;
      }
    },

    async disconnect(userId) {
      const personId = await canonicalPersonIdOf(db, userId);
      const now = new Date(nowMsFn());
      await db.update(alertChannelDestinations).set({
        isActive: false,
        verificationCodeHash: null,
        verificationExpiresAt: null,
        verificationAttempts: 0,
        verificationSentAt: null,
        updatedAt: now,
      }).where(eq(alertChannelDestinations.canonicalPersonId, personId));
      return { destination: null };
    },

    async startWhatsApp(userId, rawInput) {
      const parsed = whatsappStartInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        throw new AlertChannelsStoreError(
          "invalid_input",
          parsed.error.issues[0]?.message ?? "Enter a phone number in international format, like +14155550123.",
        );
      }
      const phone = parsed.data.phone;
      const secret = secretFn();
      const lookup = alertChannelDestinationLookup("whatsapp", phone, secret);
      const hint = maskAlertChannelDestination("whatsapp", phone);
      const ciphertext = encryptAlertChannelDestination(phone, secret);
      const nowMs = nowMsFn();
      const now = new Date(nowMs);
      const code = generateVerificationCode();
      const { start, end } = utcDayBounds(nowMs);
      let destinationId = 0;
      try {
        destinationId = await db.transaction(async tx => {
          const personId = await canonicalPersonIdOf(tx, userId);
          await lockPerson(tx, personId);
          const existing = (await tx.select(destinationColumns).from(alertChannelDestinations)
            .where(eq(alertChannelDestinations.canonicalPersonId, personId)).limit(1).for("update"))[0] as DestinationRow | undefined;
          if (existing && existing.channel === "whatsapp" && existing.verificationCodeHash && existing.verificationSentAt) {
            const sentAtMs = new Date(existing.verificationSentAt).getTime();
            if (Number.isFinite(sentAtMs) && nowMs - sentAtMs < WHATSAPP_VERIFY_RESEND_INTERVAL_MS) {
              throw new AlertChannelsStoreError("resend_too_soon", "Wait a minute before requesting another code.");
            }
          }
          const accounts = await tx.select({ id: users.id }).from(users).where(eq(users.canonicalPersonId, personId));
          const accountIds = accounts.map(row => row.id).filter(id => Number.isSafeInteger(id) && id > 0);
          if (accountIds.length > 0) {
            const sentToday = await tx.select({ id: operationalActivityLogs.id }).from(operationalActivityLogs).where(and(
              eq(operationalActivityLogs.action, ALERT_CHANNEL_ACTIVITIES.whatsappCodeSent),
              inArray(operationalActivityLogs.actorUserId, accountIds),
              gte(operationalActivityLogs.createdAt, start),
              lt(operationalActivityLogs.createdAt, end),
            ));
            if (sentToday.length >= WHATSAPP_VERIFY_MAX_SENDS_PER_DAY) {
              throw new AlertChannelsStoreError("daily_send_limit", "You have requested too many codes today. Try again tomorrow.");
            }
          }
          await withConflictGuard(tx, "whatsapp", lookup, personId);
          const codeHash = hashWhatsAppVerificationCode(personId, code, secret);
          const expiresAt = new Date(nowMs + WHATSAPP_VERIFY_CODE_TTL_MS);
          let rowId: number;
          if (existing) {
            await tx.update(alertChannelDestinations).set({
              userId,
              channel: "whatsapp",
              destinationCiphertext: ciphertext,
              destinationLookup: lookup,
              destinationHint: hint,
              isActive: true,
              verifiedAt: null,
              verificationCodeHash: codeHash,
              verificationExpiresAt: expiresAt,
              verificationAttempts: 0,
              verificationSentAt: now,
              updatedAt: now,
            }).where(eq(alertChannelDestinations.id, existing.id));
            rowId = existing.id;
          } else {
            const inserted = await tx.insert(alertChannelDestinations).values({
              canonicalPersonId: personId,
              userId,
              channel: "whatsapp",
              destinationCiphertext: ciphertext,
              destinationLookup: lookup,
              destinationHint: hint,
              isActive: true,
              verifiedAt: null,
              verificationCodeHash: codeHash,
              verificationExpiresAt: expiresAt,
              verificationAttempts: 0,
              verificationSentAt: now,
              createdAt: now,
              updatedAt: now,
            });
            rowId = insertId(inserted);
          }
          await tx.insert(operationalActivityLogs).values({
            actorUserId: userId,
            action: ALERT_CHANNEL_ACTIVITIES.whatsappCodeSent,
            outcome: "success",
            resourceType: "alert_channel_destination",
            resourceId: String(rowId),
            metadata: JSON.stringify({ channel: "whatsapp" }),
            createdAt: now,
          });
          return rowId;
        });
      } catch (error) {
        if (error instanceof AlertChannelsStoreError) throw error;
        if (isDuplicateKeyError(error)) {
          throw new AlertChannelsStoreError(
            "destination_taken",
            "This destination is already connected to another SkipWait account. Disconnect it there first.",
          );
        }
        throw error;
      }
      let result: { sent: boolean; reason: string };
      try {
        result = await sendCode({ phone, code });
      } catch {
        result = { sent: false, reason: "uncertain" };
      }
      if (!result.sent) {
        throw new AlertChannelsStoreError("provider_failed", "We could not send the code right now. Try again in a moment.");
      }
      return { destination: { channel: "whatsapp", status: "pending_verification", hint }, destinationId };
    },

    async verifyWhatsApp(userId, rawInput) {
      const parsed = whatsappVerifyInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        throw new AlertChannelsStoreError("invalid_input", parsed.error.issues[0]?.message ?? "Enter the 6-digit code we sent you.");
      }
      const code = parsed.data.code;
      const secret = secretFn();
      const nowMs = nowMsFn();
      const now = new Date(nowMs);
      type Outcome =
        | { ok: true; destination: AlertChannelDestination; destinationId: number }
        | { ok: false; code: "no_pending_verification" | "invalid_code" | "too_many_attempts" };
      const outcome = await db.transaction(async tx => {
        const personId = await canonicalPersonIdOf(tx, userId);
        await lockPerson(tx, personId);
        const row = (await tx.select(destinationColumns).from(alertChannelDestinations)
          .where(eq(alertChannelDestinations.canonicalPersonId, personId)).limit(1).for("update"))[0] as DestinationRow | undefined;
        if (!row || row.channel !== "whatsapp" || !row.isActive || !row.verificationCodeHash || !row.verificationExpiresAt) {
          return { ok: false as const, code: "no_pending_verification" as const };
        }
        if (row.verificationAttempts >= WHATSAPP_VERIFY_MAX_ATTEMPTS) {
          return { ok: false as const, code: "too_many_attempts" as const };
        }
        const expiresAtMs = new Date(row.verificationExpiresAt).getTime();
        if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) {
          return { ok: false as const, code: "invalid_code" as const };
        }
        const expected = hashWhatsAppVerificationCode(personId, code, secret);
        if (!safeEqualHex(expected, row.verificationCodeHash)) {
          await tx.update(alertChannelDestinations).set({
            verificationAttempts: row.verificationAttempts + 1,
            updatedAt: now,
          }).where(eq(alertChannelDestinations.id, row.id));
          return { ok: false as const, code: "invalid_code" as const };
        }
        await tx.update(alertChannelDestinations).set({
          verifiedAt: now,
          verificationCodeHash: null,
          verificationExpiresAt: null,
          verificationAttempts: 0,
          verificationSentAt: null,
          updatedAt: now,
        }).where(eq(alertChannelDestinations.id, row.id));
        return {
          ok: true as const,
          destination: { channel: "whatsapp" as const, status: "active" as const, hint: row.destinationHint },
          destinationId: row.id,
        };
      });
      if (!outcome.ok) {
        if (outcome.code === "no_pending_verification") {
          throw new AlertChannelsStoreError("no_pending_verification", "Start WhatsApp verification first.");
        }
        if (outcome.code === "too_many_attempts") {
          throw new AlertChannelsStoreError("too_many_attempts", "Too many incorrect codes. Send a new code.");
        }
        throw new AlertChannelsStoreError("invalid_code", "That code is incorrect or has expired. Try again or send a new code.");
      }
      return { destination: outcome.destination, destinationId: outcome.destinationId };
    },

    async deactivateByWhatsAppPhone(phone, nowMsArg) {
      const normalized = normalizeWhatsAppPhone(phone);
      if (normalized === null) return { deactivated: false };
      const secret = secretFn();
      const lookup = alertChannelDestinationLookup("whatsapp", normalized, secret);
      const rows = await db.select({
        id: alertChannelDestinations.id,
        canonicalPersonId: alertChannelDestinations.canonicalPersonId,
        isActive: alertChannelDestinations.isActive,
      }).from(alertChannelDestinations).where(and(
        eq(alertChannelDestinations.channel, "whatsapp"),
        eq(alertChannelDestinations.destinationLookup, lookup),
      )).limit(1);
      const row = rows[0];
      if (!row || !row.isActive) return { deactivated: false };
      const now = new Date(nowMsArg ?? nowMsFn());
      await db.update(alertChannelDestinations).set({
        isActive: false,
        verificationCodeHash: null,
        verificationExpiresAt: null,
        verificationAttempts: 0,
        verificationSentAt: null,
        updatedAt: now,
      }).where(eq(alertChannelDestinations.id, row.id));
      return { deactivated: true, destinationId: row.id, canonicalPersonId: row.canonicalPersonId };
    },

    async getActiveDestinationForPerson(canonicalPersonId) {
      if (!Number.isSafeInteger(canonicalPersonId) || canonicalPersonId <= 0) return null;
      const rows = await db.select(destinationColumns).from(alertChannelDestinations).where(and(
        eq(alertChannelDestinations.canonicalPersonId, canonicalPersonId),
        eq(alertChannelDestinations.isActive, true),
      )).limit(1);
      const row = rows[0] as DestinationRow | undefined;
      if (!row) return null;
      if (row.channel === "whatsapp" && row.verifiedAt === null) return null;
      const destination = decryptAlertChannelDestination(row.destinationCiphertext, secretFn());
      if (destination === undefined) return null;
      const valid = row.channel === "slack"
        ? isValidSlackAlertWebhookUrl(destination)
        : row.channel === "teams"
          ? isValidTeamsAlertWebhookUrl(destination)
          : normalizeWhatsAppPhone(destination) === destination;
      if (!valid) return null;
      return { id: row.id, channel: row.channel, destination, hint: row.destinationHint };
    },

    async countWhatsAppSentThisMonth(monthStart, monthEndExclusive) {
      const rows = await db.select({ id: alertChannelDeliveries.id }).from(alertChannelDeliveries).where(and(
        eq(alertChannelDeliveries.channel, "whatsapp"),
        eq(alertChannelDeliveries.status, "sent"),
        gte(alertChannelDeliveries.sentAt, monthStart),
        lt(alertChannelDeliveries.sentAt, monthEndExclusive),
      ));
      return rows.length;
    },
  };
}

function insertId(result: unknown): number {
  const header = Array.isArray(result) ? result[0] : result;
  if (header && typeof header === "object" && "insertId" in header) {
    const id = Number((header as { insertId?: number }).insertId);
    if (Number.isSafeInteger(id) && id > 0) return id;
  }
  throw new AlertChannelsStoreError("unavailable", "We could not save this alert channel.");
}

export async function getAlertChannelsStore(deps: AlertChannelsStoreDeps = {}): Promise<AlertChannelsStore> {
  const { getDb } = await import("./db");
  const db = await getDb();
  if (!db) throw new AlertChannelsStoreError("unavailable", "Alert channels are unavailable right now.");
  return createAlertChannelsStore(db as unknown as Transactional, deps);
}
