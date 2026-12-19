// QA-sandbox-email-transport (D-516 within D-393/D-482/D-491): the delivery boundary for the two fixed D-393
// sandbox accounts. Only the provider envelope recipient changes: the canonical email, code hashes and storage
// keys, sign-in link identity, verified aliases, canonical person, sessions and sandbox classification all stay
// the fixed reviewer identity. Nothing client- or request-supplied selects or changes the route.
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";

/**
 * Source-controlled switch. On since QA-test-inbox-signin (D-516): true is the shipped state; false is the
 * rollback (reviewer mail returns to suppression and the seeker standing exception ends). Admission still needs
 * the protected TESTMAIL_NAMESPACE, which fails closed when missing or invalid.
 */
export const SANDBOX_EMAIL_TRANSPORT_ENABLED = true;

/** Testmail's documented address form is `{namespace}.{tag}@inbox.testmail.app` with a lowercase alphanumeric namespace. */
export const TESTMAIL_INBOX_DOMAIN = "inbox.testmail.app";
export const TESTMAIL_NAMESPACE_PATTERN = /^[a-z0-9]{3,48}$/;

/** Deterministic role tags: the two fixed accounts can never share one Testmail mailbox. */
export const SANDBOX_EMAIL_TAGS = Object.freeze({ seeker: "qa-seeker", referrer: "qa-referrer" } as const);
export type SandboxEmailRole = keyof typeof SANDBOX_EMAIL_TAGS;
export type SandboxEmailTransportConfig = { enabled?: boolean; env?: NodeJS.ProcessEnv };
export type SandboxEmailEnvelope = { to: string; role: SandboxEmailRole; tag: string; namespace: string };

const transportEnabled = (config: SandboxEmailTransportConfig) => config.enabled ?? SANDBOX_EMAIL_TRANSPORT_ENABLED;
const transportEnv = (config: SandboxEmailTransportConfig) => config.env ?? process.env;

/** True only for the normalized exact fixed sandbox account; display names, aliases and lookalikes never match. */
export function sandboxEmailRole(to: string): SandboxEmailRole | null {
  if (typeof to !== "string") return null;
  const normalized = to.trim().toLowerCase();
  if (normalized === SANDBOX_SEEKER_EMAIL) return "seeker";
  if (normalized === SANDBOX_REFERRER_EMAIL) return "referrer";
  return null;
}

/** The protected routing namespace when it is exactly Testmail's lowercase alphanumeric form; otherwise null. */
export function sandboxEmailNamespace(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env.TESTMAIL_NAMESPACE;
  return typeof value === "string" && TESTMAIL_NAMESPACE_PATTERN.test(value) ? value : null;
}

/**
 * The only route to the sink. Switch off, missing or invalid namespace, or any other recipient returns null so
 * the caller keeps its ordinary behavior: reviewer mail stays suppressed, everyone else gets their normal send.
 */
export function sandboxEmailEnvelope(to: string, config: SandboxEmailTransportConfig = {}): SandboxEmailEnvelope | null {
  if (!transportEnabled(config)) return null;
  const role = sandboxEmailRole(to);
  if (!role) return null;
  const namespace = sandboxEmailNamespace(transportEnv(config));
  if (!namespace) return null;
  const tag = SANDBOX_EMAIL_TAGS[role];
  return { to: `${namespace}.${tag}@${TESTMAIL_INBOX_DOMAIN}`, role, tag, namespace };
}

/** The sink domain for the OTP deliverability check; null keeps the recipient's own domain. */
export function sandboxEmailRecipientDomain(to: string, config: SandboxEmailTransportConfig = {}): string | null {
  return sandboxEmailEnvelope(to, config) ? TESTMAIL_INBOX_DOMAIN : null;
}

/** True only when the exact sandbox seeker is admitted; the shared reviewer domain earns no other exception. */
export function sandboxSeekerAdmitted(to: string, config: SandboxEmailTransportConfig = {}): boolean {
  return sandboxEmailEnvelope(to, config)?.role === "seeker";
}
