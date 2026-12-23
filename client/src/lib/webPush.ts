// PUSH-web (D-427/D-435/D-489): browser device-consent engine for optional
// updates. Permission is never requested on mount; an explicit gesture requests
// it, subscribes through the existing service worker and saves a fenced
// registration. Only opaque subscription id/generation bookkeeping reaches
// worker storage; no endpoint, session credential or identity is stored here.
import { z } from "zod";
import {
  pushPreferencesInputSchema, pushStateSchema, pushSubscriptionDeleteInputSchema,
  pushSubscriptionInputSchema, pushSubscriptionResponseSchema,
  type PushState,
} from "@shared/pushNotifications";
import { trackClarityEvent } from "./clarity";

export const WEB_PUSH_STATE_PATH = "/api/push/state";
export const WEB_PUSH_SUBSCRIPTIONS_PATH = "/api/push/subscriptions";
export const WEB_PUSH_PREFERENCES_PATH = "/api/push/preferences";
export const WEB_PUSH_PREVIEW_PATH = "/api/push/preview";
export const PUSH_DEVICE_KEY = "skipwait-push-device-v1";
export const PUSH_OFFER_KEY = "skipwait-push-offer-v1";
export const PUSH_OFFER_QUIET_DAYS = 14;
export const DEFAULT_QUIET_START_MINUTE = 1320;
export const DEFAULT_QUIET_END_MINUTE = 480;
export const PUSH_OFFER_QUIET_MS = PUSH_OFFER_QUIET_DAYS * 24 * 60 * 60 * 1000;
export const PUSH_WORKER_DB = "skipwait-push";
export const PUSH_WORKER_STORE = "binding";
export const PUSH_WORKER_KEY = "current";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const timeZonePattern = /^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/;

export type PushStorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export type PushBrowserSubscription = { endpoint: string; unsubscribe(): Promise<boolean> };
export type PushRegistrationLike = {
  pushManager: {
    getSubscription(): Promise<PushBrowserSubscription | null>;
    subscribe(options: { userVisibleOnly: true; applicationServerKey: Uint8Array }): Promise<PushBrowserSubscription>;
  };
};
export type PushServiceWorkerLike = {
  ready(): Promise<PushRegistrationLike>;
  getRegistration(): Promise<PushRegistrationLike | undefined>;
  register?(url: string): Promise<PushRegistrationLike>;
};
export type PushNotificationLike = {
  permission: NotificationPermission;
  requestPermission?(): Promise<NotificationPermission>;
};
export type PushBindingStore = {
  save(record: { subscriptionId: string; generation: number }): Promise<boolean>;
  clear(): Promise<void>;
};
export type PushFetchReply = { ok: boolean; status: number; json(): Promise<unknown> };
export type PushFetch = (input: string, init?: RequestInit) => Promise<PushFetchReply>;

export type WebPushEnvironment = {
  fetch: PushFetch;
  storage: PushStorageLike | null;
  notification: PushNotificationLike | null;
  serviceWorker: PushServiceWorkerLike | null;
  bindingStore: PushBindingStore;
  secureContext: boolean;
  pushManagerSupported: boolean;
  userAgent: string;
  standalone: boolean;
  online: boolean;
  timeZone: string;
  now: () => number;
  uuid: () => string;
  getToken: () => Promise<string | null | undefined>;
};

export type DevicePushBinding = {
  installationId: string;
  subscriptionId: string | null;
  generation: number;
  state: "enabled" | "off";
  timeZone: string;
  quietStartMinute: number;
  quietEndMinute: number;
};

export type PushOfferRecord = {
  dismissals: number;
  quietUntil: number;
  blocked?: boolean;
  firstOpenSeen?: boolean;
};

export type PushCapability = { ok: true } | { ok: false; reason: "unsupported" | "insecure_context" | "ios_not_installed" };
export type EnablePushResult =
  | { ok: true; binding: DevicePushBinding; previewReady: boolean }
  | {
      ok: false;
      reason:
        | "permission_denied" | "permission_not_granted" | "unsupported" | "unsupported_endpoint"
        | "insecure_context" | "ios_not_installed" | "offline" | "disabled"
        | "configuration_unavailable" | "server_rejected" | "browser_failed";
      message: string;
    };
export type TurnOffPushResult =
  | { ok: true; browserCleared: boolean; message?: string }
  | { ok: false; message: string };
export type SavePreferencesResult = { ok: true; binding: DevicePushBinding } | { ok: false; message: string };

const preferencesResponseSchema = z.strictObject({
  version: z.literal(1),
  subscriptionId: z.string().regex(uuidPattern),
  generation: z.number().int().min(1),
  state: z.literal("enabled"),
  timeZone: z.string().min(1).max(100),
  quietStartMinute: z.number().int().min(0).max(1439),
  quietEndMinute: z.number().int().min(0).max(1439),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultStorage(): PushStorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function defaultTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone && timeZonePattern.test(zone)) return zone;
  } catch {
    /* fall through to UTC */
  }
  return "UTC";
}

export function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.matchMedia?.("(display-mode: standalone)").matches) return true;
    return "standalone" in navigator && (navigator as Navigator & { standalone?: boolean }).standalone === true;
  } catch {
    return false;
  }
}

function defaultServiceWorker(): PushServiceWorkerLike | null {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  const container = navigator.serviceWorker;
  return {
    ready: () => container.ready as unknown as Promise<PushRegistrationLike>,
    getRegistration: async () => (await container.getRegistration()) as unknown as PushRegistrationLike | undefined,
    register: async (url: string) => (await container.register(url)) as unknown as PushRegistrationLike,
  };
}

function defaultBindingStore(): PushBindingStore {
  const idb = typeof indexedDB !== "undefined" ? indexedDB : null;
  if (!idb) return { save: async () => false, clear: async () => undefined };
  const open = () => new Promise<IDBDatabase>((resolve, reject) => {
    const request = idb.open(PUSH_WORKER_DB, 1);
    request.onupgradeneeded = () => {
      try { request.result.createObjectStore(PUSH_WORKER_STORE); } catch { /* store exists */ }
    };
    request.onerror = () => reject(request.error ?? new Error("push storage unavailable"));
    request.onsuccess = () => resolve(request.result);
  });
  return {
    save: async record => {
      try {
        const db = await open();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(PUSH_WORKER_STORE, "readwrite");
          tx.objectStore(PUSH_WORKER_STORE).put({ subscriptionId: record.subscriptionId, generation: record.generation }, PUSH_WORKER_KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error("push storage write failed"));
          tx.onabort = () => reject(tx.error ?? new Error("push storage write aborted"));
        });
        db.close();
        return true;
      } catch {
        return false;
      }
    },
    clear: async () => {
      try {
        const db = await open();
        await new Promise<void>(resolve => {
          const tx = db.transaction(PUSH_WORKER_STORE, "readwrite");
          tx.objectStore(PUSH_WORKER_STORE).delete(PUSH_WORKER_KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        });
        db.close();
      } catch {
        /* best effort: server revocation is authoritative */
      }
    },
  };
}

function defaultEnvironment(): WebPushEnvironment {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  let online = true;
  try { if (typeof navigator !== "undefined" && typeof navigator.onLine === "boolean") online = navigator.onLine; } catch { /* default online */ }
  return {
    fetch: (input, init) => Promise.resolve(fetch(input, init)),
    storage: defaultStorage(),
    notification: typeof Notification !== "undefined"
      ? { permission: Notification.permission, requestPermission: typeof Notification.requestPermission === "function" ? () => Notification.requestPermission() : undefined }
      : null,
    serviceWorker: defaultServiceWorker(),
    bindingStore: defaultBindingStore(),
    secureContext: typeof window === "undefined" ? false : window.isSecureContext !== false,
    pushManagerSupported: typeof window !== "undefined" && "PushManager" in window,
    userAgent: nav?.userAgent ?? "",
    standalone: isStandaloneDisplay(),
    online,
    timeZone: defaultTimeZone(),
    now: () => Date.now(),
    uuid: () => (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${"00000000-0000-4000-8000-000000000000".slice(0, 24)}${Math.floor(Math.random() * 1e12).toString(16).padStart(12, "0").slice(0, 12)}`),
    getToken: async () => null,
  };
}

function resolveEnvironment(overrides: Partial<WebPushEnvironment> = {}): WebPushEnvironment {
  const base = defaultEnvironment();
  return {
    fetch: overrides.fetch ?? base.fetch,
    storage: overrides.storage !== undefined ? overrides.storage : base.storage,
    notification: overrides.notification !== undefined ? overrides.notification : base.notification,
    serviceWorker: overrides.serviceWorker !== undefined ? overrides.serviceWorker : base.serviceWorker,
    bindingStore: overrides.bindingStore ?? base.bindingStore,
    secureContext: overrides.secureContext ?? base.secureContext,
    pushManagerSupported: overrides.pushManagerSupported ?? base.pushManagerSupported,
    userAgent: overrides.userAgent ?? base.userAgent,
    standalone: overrides.standalone ?? base.standalone,
    online: overrides.online ?? base.online,
    timeZone: overrides.timeZone ?? base.timeZone,
    now: overrides.now ?? base.now,
    uuid: overrides.uuid ?? base.uuid,
    getToken: overrides.getToken ?? base.getToken,
  };
}

/** Capability only; never proves support from a user-agent string, and never requests permission. */
export function detectPushCapability(overrides: Partial<WebPushEnvironment> = {}): PushCapability {
  const env = resolveEnvironment(overrides);
  if (!env.secureContext) return { ok: false, reason: "insecure_context" };
  if (!env.pushManagerSupported || !env.notification || !env.serviceWorker) return { ok: false, reason: "unsupported" };
  const appleMobile = /iPad|iPhone|iPod/.test(env.userAgent) || (/Macintosh/.test(env.userAgent) && env.standalone === false && /Mobile/.test(env.userAgent));
  if (appleMobile && !env.standalone) return { ok: false, reason: "ios_not_installed" };
  return { ok: true };
}

export function applicationServerKeyBytes(publicKey: string): Uint8Array {
  const padding = "=".repeat((4 - (publicKey.length % 4)) % 4);
  const base64 = (publicKey + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

export function readDevicePushBinding(storage: PushStorageLike | null = defaultStorage()): DevicePushBinding | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PUSH_DEVICE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const { installationId, subscriptionId, generation, state, timeZone, quietStartMinute, quietEndMinute } = parsed;
    if (typeof installationId !== "string" || !uuidPattern.test(installationId)) return null;
    if (subscriptionId !== null && (typeof subscriptionId !== "string" || !uuidPattern.test(subscriptionId))) return null;
    if (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 0) return null;
    if (state !== "enabled" && state !== "off") return null;
    if (typeof timeZone !== "string" || !timeZonePattern.test(timeZone)) return null;
    if (typeof quietStartMinute !== "number" || !Number.isInteger(quietStartMinute) || quietStartMinute < 0 || quietStartMinute > 1439) return null;
    if (typeof quietEndMinute !== "number" || !Number.isInteger(quietEndMinute) || quietEndMinute < 0 || quietEndMinute > 1439) return null;
    if (state === "enabled" && subscriptionId === null) return null;
    return { installationId, subscriptionId, generation, state, timeZone, quietStartMinute, quietEndMinute };
  } catch {
    return null;
  }
}

export function writeDevicePushBinding(binding: DevicePushBinding, storage: PushStorageLike | null = defaultStorage()): boolean {
  try {
    if (!storage) return false;
    storage.setItem(PUSH_DEVICE_KEY, JSON.stringify(binding));
    return true;
  } catch {
    return false;
  }
}

export function readPushOfferRecord(storage: PushStorageLike | null = defaultStorage()): PushOfferRecord {
  const empty: PushOfferRecord = { dismissals: 0, quietUntil: 0 };
  if (!storage) return empty;
  try {
    const raw = storage.getItem(PUSH_OFFER_KEY);
    if (!raw) return empty;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return empty;
    const dismissals = typeof parsed.dismissals === "number" && Number.isInteger(parsed.dismissals) && parsed.dismissals >= 0 ? Math.min(parsed.dismissals, 2) : 0;
    const quietUntil = typeof parsed.quietUntil === "number" && Number.isFinite(parsed.quietUntil) ? parsed.quietUntil : 0;
    return {
      dismissals, quietUntil,
      ...(parsed.blocked === true ? { blocked: true } : {}),
      ...(parsed.firstOpenSeen === true ? { firstOpenSeen: true } : {}),
    };
  } catch {
    return empty;
  }
}

function writeOfferRecord(record: PushOfferRecord, storage: PushStorageLike | null = defaultStorage()): PushOfferRecord {
  try { storage?.setItem(PUSH_OFFER_KEY, JSON.stringify(record)); } catch { /* storage unavailable: keep in-memory UI state */ }
  return record;
}

export function offerDecision(
  record: PushOfferRecord,
  options: { now: number; permission: NotificationPermission; enabled: boolean; online: boolean },
): "offer" | "quiet" | "never" | "enabled" | "offline" {
  if (options.enabled) return "enabled";
  if (options.permission === "denied" || record.blocked) return "never";
  if (!options.online) return "offline";
  if (record.dismissals >= 2) return "never";
  if (record.dismissals === 1 && options.now < record.quietUntil) return "quiet";
  return "offer";
}

export function recordOfferDismissal(storage: PushStorageLike | null = defaultStorage(), now: number = Date.now()): PushOfferRecord {
  const current = readPushOfferRecord(storage);
  const dismissals = Math.min(current.dismissals + 1, 2);
  return writeOfferRecord({
    ...current,
    dismissals,
    quietUntil: dismissals === 1 ? now + PUSH_OFFER_QUIET_MS : current.quietUntil,
  }, storage);
}

export function recordOfferBlocked(storage: PushStorageLike | null = defaultStorage()): PushOfferRecord {
  return writeOfferRecord({ ...readPushOfferRecord(storage), blocked: true }, storage);
}

export function markFirstOpenSeen(storage: PushStorageLike | null = defaultStorage()): PushOfferRecord {
  return writeOfferRecord({ ...readPushOfferRecord(storage), firstOpenSeen: true }, storage);
}

async function authHeaders(env: WebPushEnvironment, method: string): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (method !== "GET") headers["Content-Type"] = "application/json";
  try {
    const token = await env.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch { /* cookie session remains authoritative */ }
  return headers;
}

async function errorMessageOf(reply: PushFetchReply, fallback: string): Promise<string> {
  try {
    const body: unknown = await reply.json();
    if (isRecord(body) && typeof body.error === "string" && body.error.trim()) return body.error;
  } catch { /* no JSON body */ }
  return fallback;
}

export async function loadPushState(
  overrides: Partial<WebPushEnvironment> = {},
): Promise<{ ok: true; state: PushState } | { ok: false; message: string }> {
  const env = resolveEnvironment(overrides);
  try {
    const reply = await env.fetch(WEB_PUSH_STATE_PATH, { method: "GET", credentials: "include", headers: await authHeaders(env, "GET") });
    if (!reply.ok) return { ok: false, message: "We couldn't check notifications on this device. Try again." };
    const parsed = pushStateSchema.safeParse(await reply.json());
    if (!parsed.success) return { ok: false, message: "We couldn't check notifications on this device. Try again." };
    return { ok: true, state: parsed.data };
  } catch {
    return { ok: false, message: "We couldn't check notifications on this device. Check your connection and try again." };
  }
}

async function readyRegistration(env: WebPushEnvironment): Promise<PushRegistrationLike | null> {
  if (!env.serviceWorker) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const ready = await Promise.race([
      env.serviceWorker.ready(),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 8000); }),
    ]);
    if (timer !== undefined) clearTimeout(timer);
    if (ready) return ready;
  } catch {
    if (timer !== undefined) clearTimeout(timer);
  }
  if (!env.serviceWorker.register) return null;
  try { return await env.serviceWorker.register("/sw.js"); } catch { return null; }
}

async function browserSubscriptionOf(env: WebPushEnvironment): Promise<PushBrowserSubscription | null> {
  if (!env.serviceWorker) return null;
  try {
    const registration = await env.serviceWorker.getRegistration();
    return registration ? await registration.pushManager.getSubscription() : null;
  } catch {
    return null;
  }
}

export async function enableDevicePush(overrides: Partial<WebPushEnvironment> = {}): Promise<EnablePushResult> {
  const env = resolveEnvironment(overrides);
  if (env.notification?.permission === "denied") {
    return { ok: false, reason: "permission_denied", message: "Notifications are blocked in this browser. Allow them in your browser settings first." };
  }
  const capability = detectPushCapability(overrides);
  if (!capability.ok) {
    const message = capability.reason === "insecure_context"
      ? "Notifications need a secure connection to skipwait.me."
      : capability.reason === "ios_not_installed"
        ? "On iPhone and iPad, notifications work only in the SkipWait app added to your Home Screen."
        : "This browser doesn't support device notifications.";
    return { ok: false, reason: capability.reason, message };
  }
  if (!env.online) return { ok: false, reason: "offline", message: "You're offline. Reconnect to turn on notifications on this device." };
  const stateResult = await loadPushState(overrides);
  if (!stateResult.ok) return { ok: false, reason: "configuration_unavailable", message: stateResult.message };
  if (stateResult.state.state === "unavailable") {
    if (stateResult.state.reason === "disabled") return { ok: false, reason: "disabled", message: "Device updates aren't available yet." };
    if (stateResult.state.reason === "configuration_unavailable") return { ok: false, reason: "configuration_unavailable", message: "Notifications aren't ready right now. Try again later." };
    if (stateResult.state.reason === "permission_denied") return { ok: false, reason: "permission_denied", message: "Notifications are blocked in this browser. Allow them in your browser settings first." };
    return { ok: false, reason: stateResult.state.reason, message: "This browser doesn't support device notifications." };
  }
  const notification = env.notification;
  if (!notification) return { ok: false, reason: "unsupported", message: "This browser doesn't support device notifications." };
  let permission = notification.permission;
  if (permission === "default") {
    if (!notification.requestPermission) return { ok: false, reason: "permission_not_granted", message: "Notifications stay off until you allow them." };
    try { permission = await notification.requestPermission(); } catch { permission = "default"; }
    if (permission !== "granted") {
      return permission === "denied"
        ? { ok: false, reason: "permission_denied", message: "Notifications are blocked in this browser. Allow them in your browser settings first." }
        : { ok: false, reason: "permission_not_granted", message: "Notifications stay off until you allow them." };
    }
  }
  const registration = await readyRegistration(env);
  if (!registration) return { ok: false, reason: "unsupported", message: "The SkipWait worker isn't ready on this browser. Reload and try again." };
  let subscription: PushBrowserSubscription | null = null;
  try {
    subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKeyBytes(stateResult.state.publicKey) });
    }
  } catch {
    return { ok: false, reason: "browser_failed", message: "The browser didn't create a notification subscription. Try again from Settings." };
  }
  if (!subscription || typeof subscription.endpoint !== "string") {
    return { ok: false, reason: "browser_failed", message: "The browser didn't create a notification subscription. Try again from Settings." };
  }
  const existing = readDevicePushBinding(env.storage);
  const installationId = existing?.installationId ?? env.uuid();
  const expectedGeneration = existing ? existing.generation : 0;
  const timeZone = timeZonePattern.test(env.timeZone) ? env.timeZone : "UTC";
  const parsedInput = pushSubscriptionInputSchema.safeParse({
    version: 1, operationId: env.uuid(), installationId, expectedGeneration,
    endpoint: subscription.endpoint, vapidKeyId: stateResult.state.vapidKeyId, timeZone,
  });
  if (!parsedInput.success) {
    return { ok: false, reason: "unsupported_endpoint", message: "This browser's notification service isn't supported yet." };
  }
  let reply: PushFetchReply;
  try {
    reply = await env.fetch(WEB_PUSH_SUBSCRIPTIONS_PATH, {
      method: "POST", credentials: "include", headers: await authHeaders(env, "POST"),
      body: JSON.stringify(parsedInput.data),
    });
  } catch {
    return { ok: false, reason: "server_rejected", message: "We couldn't save notifications for this device. Check your connection and try again." };
  }
  if (!reply.ok) {
    const message = await errorMessageOf(reply, reply.status === 401 || reply.status === 403
      ? "Sign in again to turn on notifications on this device."
      : "We couldn't save notifications for this device. Try again.");
    return { ok: false, reason: "server_rejected", message };
  }
  let response: z.infer<typeof pushSubscriptionResponseSchema>;
  try {
    const parsed = pushSubscriptionResponseSchema.safeParse(await reply.json());
    if (!parsed.success) return { ok: false, reason: "server_rejected", message: "We couldn't save notifications for this device. Try again." };
    response = parsed.data;
  } catch {
    return { ok: false, reason: "server_rejected", message: "We couldn't save notifications for this device. Try again." };
  }
  const binding: DevicePushBinding = {
    installationId, subscriptionId: response.subscriptionId, generation: response.generation, state: "enabled",
    timeZone,
    quietStartMinute: existing?.quietStartMinute ?? DEFAULT_QUIET_START_MINUTE,
    quietEndMinute: existing?.quietEndMinute ?? DEFAULT_QUIET_END_MINUTE,
  };
  writeDevicePushBinding(binding, env.storage);
  const previewReady = await env.bindingStore.save({ subscriptionId: response.subscriptionId, generation: response.generation }).catch(() => false);
  trackClarityEvent("push_saved");
  return { ok: true, binding, previewReady };
}

export async function turnOffDevicePush(overrides: Partial<WebPushEnvironment> = {}): Promise<TurnOffPushResult> {
  const env = resolveEnvironment(overrides);
  const binding = readDevicePushBinding(env.storage);
  if (!binding || binding.state !== "enabled" || binding.subscriptionId === null) {
    await env.bindingStore.clear();
    const browserCleared = await unsubscribeBrowser(env);
    if (binding) writeDevicePushBinding({ ...binding, subscriptionId: null, state: "off" }, env.storage);
    return browserCleared ? { ok: true, browserCleared: true } : { ok: true, browserCleared: false, message: "Updates are off for this account. Remove the browser subscription in your browser's site settings." };
  }
  if (!env.online) {
    return { ok: false, message: "You're offline. Notifications are still on for this device until the change reaches SkipWait." };
  }
  const parsed = pushSubscriptionDeleteInputSchema.safeParse({ version: 1, operationId: env.uuid(), expectedGeneration: binding.generation });
  if (!parsed.success) return { ok: false, message: "Refresh the page and try again." };
  let reply: PushFetchReply;
  try {
    reply = await env.fetch(`${WEB_PUSH_SUBSCRIPTIONS_PATH}/${encodeURIComponent(binding.subscriptionId)}`, {
      method: "DELETE", credentials: "include", headers: await authHeaders(env, "DELETE"),
      body: JSON.stringify(parsed.data),
    });
  } catch {
    return { ok: false, message: "We couldn't turn off notifications on this device. Check your connection and try again." };
  }
  if (!reply.ok) {
    const message = await errorMessageOf(reply, reply.status === 401 || reply.status === 403
      ? "Sign in again to turn off notifications on this device."
      : "We couldn't turn off notifications on this device. Try again.");
    return { ok: false, message };
  }
  await env.bindingStore.clear();
  writeDevicePushBinding({ ...binding, subscriptionId: null, generation: binding.generation + 1, state: "off" }, env.storage);
  trackClarityEvent("push_off");
  const browserCleared = await unsubscribeBrowser(env);
  if (!browserCleared) {
    return { ok: true, browserCleared: false, message: "Updates are off for this account. This browser still has a notification subscription; remove it in your browser's site settings." };
  }
  return { ok: true, browserCleared: true };
}

async function unsubscribeBrowser(env: WebPushEnvironment): Promise<boolean> {
  try {
    const subscription = await browserSubscriptionOf(env);
    if (!subscription) return true;
    const result = await subscription.unsubscribe();
    return result !== false;
  } catch {
    return false;
  }
}

export async function savePushPreferences(
  input: { timeZone: string; quietStartMinute: number; quietEndMinute: number },
  overrides: Partial<WebPushEnvironment> = {},
): Promise<SavePreferencesResult> {
  const env = resolveEnvironment(overrides);
  const binding = readDevicePushBinding(env.storage);
  if (!binding || binding.state !== "enabled" || binding.subscriptionId === null) {
    return { ok: false, message: "Turn on notifications on this device first." };
  }
  const parsed = pushPreferencesInputSchema.safeParse({
    version: 1, operationId: env.uuid(), expectedGeneration: binding.generation, subscriptionId: binding.subscriptionId,
    timeZone: input.timeZone, quietStartMinute: input.quietStartMinute, quietEndMinute: input.quietEndMinute,
  });
  if (!parsed.success) return { ok: false, message: "Choose different quiet-hour start and end times in a supported time zone." };
  let reply: PushFetchReply;
  try {
    reply = await env.fetch(WEB_PUSH_PREFERENCES_PATH, {
      method: "POST", credentials: "include", headers: await authHeaders(env, "POST"),
      body: JSON.stringify(parsed.data),
    });
  } catch {
    return { ok: false, message: "We couldn't save your quiet hours. Check your connection and try again." };
  }
  if (!reply.ok) return { ok: false, message: await errorMessageOf(reply, "We couldn't save your quiet hours. Try again.") };
  try {
    const response = preferencesResponseSchema.safeParse(await reply.json());
    if (!response.success) return { ok: false, message: "We couldn't save your quiet hours. Try again." };
    const updated: DevicePushBinding = {
      ...binding, timeZone: response.data.timeZone, quietStartMinute: response.data.quietStartMinute, quietEndMinute: response.data.quietEndMinute,
    };
    writeDevicePushBinding(updated, env.storage);
    return { ok: true, binding: updated };
  } catch {
    return { ok: false, message: "We couldn't save your quiet hours. Try again." };
  }
}

/**
 * Central sign-out/switch-account detach: the server's logout transaction
 * already revokes this session chain's bindings; here we clear this browser's
 * bookkeeping and browser subscription so a shared browser cannot attach the
 * previous account to the next person. Best effort; never blocks sign-out.
 */
export async function detachDevicePushOnSignOut(overrides: Partial<WebPushEnvironment> = {}): Promise<void> {
  const env = resolveEnvironment(overrides);
  try { env.storage?.removeItem(PUSH_DEVICE_KEY); } catch { /* storage unavailable */ }
  try { await env.bindingStore.clear(); } catch { /* best effort */ }
  await unsubscribeBrowser(env);
}

export type InstalledOpenEligibility = { eligible: boolean; role: "referrer" | "seeker" | null; companyName: string | null };

/** First open of the installed app: offer only to someone with a verified work email or a pending request. */
export async function installedOpenEligibility(overrides: Partial<WebPushEnvironment> = {}): Promise<InstalledOpenEligibility> {
  const env = resolveEnvironment(overrides);
  try {
    const headers = await authHeaders(env, "GET");
    const accessReply = await env.fetch("/api/company-referrals/access", { method: "GET", credentials: "include", headers });
    if (accessReply.ok) {
      const access: unknown = await accessReply.json();
      if (isRecord(access) && access.verifiedCompanyAccess === true) {
        const companyName = typeof access.companyName === "string" && access.companyName.trim() ? access.companyName.trim().slice(0, 160) : null;
        return { eligible: true, role: "referrer", companyName };
      }
    }
    const mineReply = await env.fetch("/api/company-referrals/mine", { method: "GET", credentials: "include", headers });
    if (!mineReply.ok) return { eligible: false, role: null, companyName: null };
    const body: unknown = await mineReply.json();
    if (!isRecord(body) || !Array.isArray(body.requests)) return { eligible: false, role: null, companyName: null };
    const pending = body.requests.some(row => isRecord(row)
      && typeof row.status === "string"
      && !["referred", "withdrawn", "closed", "declined", "expired"].includes(row.status));
    return pending ? { eligible: true, role: "seeker", companyName: null } : { eligible: false, role: null, companyName: null };
  } catch {
    return { eligible: false, role: null, companyName: null };
  }
}

export type OfferRole = "referrer" | "seeker" | "unknown";
export async function offerRoleFor(overrides: Partial<WebPushEnvironment> = {}): Promise<{ role: OfferRole; companyName: string | null }> {
  const env = resolveEnvironment(overrides);
  try {
    const reply = await env.fetch("/api/company-referrals/access", { method: "GET", credentials: "include", headers: await authHeaders(env, "GET") });
    if (!reply.ok) return { role: "unknown", companyName: null };
    const body: unknown = await reply.json();
    if (!isRecord(body)) return { role: "unknown", companyName: null };
    if (body.verifiedCompanyAccess === true) {
      const name = typeof body.companyName === "string" && body.companyName.trim() ? body.companyName.trim().slice(0, 160) : null;
      return { role: "referrer", companyName: name };
    }
    return { role: "seeker", companyName: null };
  } catch {
    return { role: "unknown", companyName: null };
  }
}

export { timeZonePattern };
