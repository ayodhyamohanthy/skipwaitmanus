// ADMIN-funnel-sandbox-exclusion (D-712, D-393 (a)): the admin sign-in-code and activation funnels
// count real accounts only. Auth events written for the two fixed D-393 sandbox accounts are excluded
// by actor id, hashed email key or masked email, so an event written before the account row exists is
// still excluded. QA-FIXTURE-count-exclusion (2 Jan 2027) widened the roster from the two D-393 sandbox
// accounts to every fixed reviewer identity through `isQaFixtureAccount`; that predicate is exclusion only
// and grants no sandbox privilege (see shared/sandboxRequests.ts). Pure helpers: the caller reads the fixed user rows and passes the rows already
// loaded for the funnels.
import { authEmailKey, maskEmail } from "./authEvents";
import { isQaFixtureAccount, QA_FIXTURE_EMAILS } from "../shared/sandboxRequests";

export type SandboxFunnelFilter = {
  readonly userIds: readonly number[];
  readonly emailKeys: readonly string[];
  readonly maskedEmails: readonly string[];
};

export type SandboxFunnelUserRow = { readonly id: number; readonly email: string | null | undefined };

type SandboxFunnelAuthEvent = {
  readonly actorUserId?: number | null;
  readonly metadata?: string | null;
};

const FIXED_SANDBOX_EMAILS = QA_FIXTURE_EMAILS as readonly string[];

/** The fixed reviewer identity ids (when their rows exist) and the auth-event keys/masks naming them. */
export function buildSandboxFunnelFilter(rows: readonly SandboxFunnelUserRow[], secret: string | null | undefined): SandboxFunnelFilter {
  const userIds = Array.from(new Set(rows
    .filter(row => isQaFixtureAccount(row.email))
    .map(row => row.id)
    .filter(id => Number.isSafeInteger(id) && id > 0)));
  const emailKeys = secret
    ? Array.from(new Set(FIXED_SANDBOX_EMAILS.map(email => authEmailKey(email, secret))))
    : [];
  const maskedEmails = Array.from(new Set(FIXED_SANDBOX_EMAILS
    .map(email => maskEmail(email))
    .filter((value): value is string => Boolean(value))));
  return { userIds, emailKeys, maskedEmails };
}

function metadataOf(raw: string | null | undefined): { emailKey?: string; maskedEmail?: string } | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const record = value as Record<string, unknown>;
    const text = (field: string) => (typeof record[field] === "string" && (record[field] as string).trim() ? (record[field] as string) : undefined);
    return { emailKey: text("emailKey"), maskedEmail: text("maskedEmail") };
  } catch {
    return null;
  }
}

/** True when the auth event belongs to a sandbox account (by actor id, email key or masked email). */
export function isSandboxFunnelAuthEvent(row: SandboxFunnelAuthEvent, filter: SandboxFunnelFilter): boolean {
  if (row.actorUserId != null && filter.userIds.includes(row.actorUserId)) return true;
  const meta = metadataOf(row.metadata);
  if (!meta) return false;
  if (meta.emailKey && filter.emailKeys.includes(meta.emailKey)) return true;
  if (meta.maskedEmail && filter.maskedEmails.includes(meta.maskedEmail)) return true;
  return false;
}

/** The rows that are not sandbox auth events, in their original order. */
export function withoutSandboxAuthEvents<T extends SandboxFunnelAuthEvent>(rows: readonly T[], filter: SandboxFunnelFilter): T[] {
  return rows.filter(row => !isSandboxFunnelAuthEvent(row, filter));
}
