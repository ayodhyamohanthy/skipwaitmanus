/**
 * Assistant access (kit screens 22 / 23 / 24 / 26).
 * Assistants, API tokens, developer apps and assistant approvals.
 * D-178.gate (D-290 R2): agent access is the Skippy agent switch plus the
 * account allow-list, never a plan. The plan readout below still describes the
 * seeker's wallet; it no longer opens or closes agent access.
 * Timestamps and expiries are computed in JavaScript, never DB NOW().
 */
import { z } from "zod";
import { CATALOG_TIERS, ENTITLED_PLAN_IDS, type PlanEntitlements } from "./planEntitlements";

/**
 * Every server refusal of an assistant action without agent access (the session routes show it).
 * D-178.gate (D-290 R2): the gate is the switch and the allow-list, never a plan, so the copy names
 * no plan and no upgrade. The constant keeps its name so the existing error class and callers stay put.
 */
export const ASSISTANT_PLAN_REQUIRED_MESSAGE = "Agent access is not open for this account.";

/** The assistant gates' line while /plans sells no Land (D-067 removed Max; the passes are not on sale yet). */
export const LAND_NOT_ON_SALE_LINE = "Land is not on sale yet. It arrives with the 30 and 90-day passes.";

/** GET /api/assistants/access. */
export const assistantAccessSchema = z.object({
  plan: z.enum(ENTITLED_PLAN_IDS),
  planLabel: z.string().min(1),
  tier: z.enum(CATALOG_TIERS),
  hasAccess: z.boolean(),
});
export type AssistantAccess = z.infer<typeof assistantAccessSchema>;

export function assistantAccessFrom(entitlements: PlanEntitlements): AssistantAccess {
  return { plan: entitlements.plan, planLabel: entitlements.planLabel, tier: entitlements.tier, hasAccess: entitlements.assistants };
}

export const ASSISTANT_PROVIDERS = ["chatgpt", "claude", "custom"] as const;
export type AssistantProvider = (typeof ASSISTANT_PROVIDERS)[number];

export const ASSISTANT_SCOPES = ["read", "draft", "send", "credits"] as const;
export type AssistantScope = (typeof ASSISTANT_SCOPES)[number];

export const APP_KINDS = ["web_app", "agent_mcp", "server_integration"] as const;
export type AppKind = (typeof APP_KINDS)[number];

export const DEVELOPER_APP_SCOPES = [
  "companies:read",
  "requests:read",
  "asks:draft",
  "asks:send",
  "profile:read",
  "credits:spend",
  "webhooks",
] as const;
export type DeveloperAppScope = (typeof DEVELOPER_APP_SCOPES)[number];

/** Scopes that need a skipwait.me team review before an app can use them. */
export const DEVELOPER_APP_REVIEW_SCOPES: readonly string[] = ["asks:send", "profile:read", "credits:spend"];

export type AssistantConnectionStatus = "connected" | "declined" | "expired" | "revoked";
export type AssistantApprovalKind = "ask_send" | "credit_spend" | "checkout_prepare";
export type AssistantApprovalStatus = "pending" | "approved" | "declined" | "expired";
export type DeveloperAppStatus = "test" | "in_review" | "live" | "rejected" | "suspended";

export type AssistantConnection = {
  id: number;
  provider: AssistantProvider;
  appName: string;
  scopes: string[];
  status: AssistantConnectionStatus;
  lastUsedAt: string | null;
  connectedAt: string;
};

export type AssistantToken = {
  id: number;
  name: string;
  prefix: string;
  lastUsedAt: string | null;
  createdAt: string;
};

export type AssistantApproval = {
  id: number;
  kind: AssistantApprovalKind;
  status: AssistantApprovalStatus;
  provider: string;
  companyDomain: string | null;
  role: string | null;
  note: string | null;
  creditCount: number | null;
  slotCount: number | null;
  createdAt: string;
  expiresAt: string;
  /**
   * SKIPPY-6: the job link the ask would use, so the approval card can show it.
   * Optional so every existing reader keeps working.
   */
  targetRoleUrl?: string | null;
  /** SKIPPY-6: the resume ids the agent proposed; the seeker may choose another at approve. */
  attachmentIds?: number[];
  /** SKIPPY-6: set when a seeker's own agent requested the send; null for seeker-initiated approvals. */
  grantId?: number | null;
  /** SKIPPY-6: the agent's name, snapshotted for the card. */
  agentName?: string | null;
};

export type DeveloperApp = {
  id: number;
  name: string;
  kind: AppKind;
  description: string;
  website: string | null;
  redirectUrls: string[];
  scopes: string[];
  status: DeveloperAppStatus;
  rejectReasons: string[];
  webhookUrl: string | null;
  clientId: string;
  createdAt: string;
};

/** Unanswered assistant approvals expire after 24 hours (kit /approve). */
export const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

export function getApprovalExpiresAtMs(createdMs: number): number {
  return createdMs + APPROVAL_TTL_MS;
}

export function isApprovalExpired(expiresAtMs: number, nowMs: number = Date.now()): boolean {
  return nowMs >= expiresAtMs;
}

export function normalizeAssistantProvider(raw: unknown): AssistantProvider | null {
  return (ASSISTANT_PROVIDERS as readonly unknown[]).includes(raw) ? (raw as AssistantProvider) : null;
}

export function normalizeScopes(raw: unknown, allowed: readonly string[]): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const scopes = raw.filter((scope): scope is string => typeof scope === "string" && (allowed as readonly unknown[]).includes(scope));
  if (scopes.length === 0 || scopes.length !== raw.length) return null;
  return Array.from(new Set(scopes));
}

export function normalizeAppKind(raw: unknown): AppKind | null {
  return (APP_KINDS as readonly unknown[]).includes(raw) ? (raw as AppKind) : null;
}

export function normalizeDeveloperAppStatus(raw: unknown): DeveloperAppStatus | null {
  const statuses: readonly string[] = ["test", "in_review", "live", "rejected", "suspended"];
  return statuses.includes(raw as string) ? (raw as DeveloperAppStatus) : null;
}

export function validateAppName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80) return null;
  return name;
}

export function validateUrl(raw: unknown, maxLength = 512): string | null {
  if (typeof raw !== "string") return null;
  const url = raw.trim();
  if (!url || url.length > maxLength) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return url;
  } catch {
    return null;
  }
}

export function validateRedirectUrls(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 10) return null;
  const urls: string[] = [];
  for (const entry of raw) {
    const url = validateUrl(entry);
    if (!url) return null;
    urls.push(url);
  }
  return Array.from(new Set(urls));
}

export function validateDescription(raw: unknown, maxLength = 2000): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim().replace(/\s+/g, " ");
  if (!text || text.length > maxLength) return null;
  return text;
}

export function validateApprovalNote(raw: unknown, maxLength = 4000): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text || text.length > maxLength) return null;
  return text;
}
