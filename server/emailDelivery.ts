import { sandboxEmailEnvelope, type SandboxEmailTransportConfig } from "./sandboxEmailTransport";

/** Optional provider-level headers (e.g. RFC 8058 `List-Unsubscribe`); never secrets or tokens in logs. */
export type TransactionalEmailInput = { to: string; subject: string; html?: string; text: string; headers?: Readonly<Record<string, string>> };

/**
 * `providerStatus` is the provider's HTTP status when it answered non-2xx
 * (REL-review-email-retry), so a retry can record why a send failed. It is
 * absent on success, when not configured, and on a network error or timeout.
 */
export type TransactionalEmailResult = { sent: boolean; reason: "sent" | "not_configured" | "delivery_failed" | "suppressed"; providerStatus?: number; requestId?: string };

/**
 * The provider's id for an accepted email (ZeptoMail `request_id`, Resend `id`), so a sign-in code's send line can
 * name it (P0-email-code-server, D-491 (6)). Only a plain token is kept; an unreadable body never fails the send.
 */
async function providerRequestId(response: Response, field: "request_id" | "id"): Promise<string | undefined> {
  try {
    const body: unknown = JSON.parse(await response.text());
    const value = body && typeof body === "object" ? (body as Record<string, unknown>)[field] : undefined;
    return typeof value === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value) ? value : undefined;
  } catch { return undefined; }
}
const sentWith = (requestId: string | undefined): TransactionalEmailResult => requestId ? { sent: true, reason: "sent", requestId } : { sent: true, reason: "sent" };

/**
 * Addresses that can never receive mail: the reviewer/demo accounts on reviewer.skipwait.me
 * (no mailbox), and the reserved test domains. Sending to them only produces hard bounces,
 * which hurt the sending domain's reputation for every real user.
 */
const UNDELIVERABLE_DOMAINS: readonly string[] = ["reviewer.skipwait.me", "localhost"];
const UNDELIVERABLE_SUFFIXES: readonly string[] = [".reviewer.skipwait.me", ".invalid", ".localhost"];

/** True when the address can never receive mail. Handles case, whitespace, a trailing dot and "Name <addr>" forms; lookalike domains such as notreviewer.skipwait.me stay sendable. */
export function isUndeliverableRecipient(address: string): boolean {
  const bracketed = /<([^<>]*)>\s*$/.exec(address);
  const bare = (bracketed ? bracketed[1] : address).trim().toLowerCase();
  const at = bare.lastIndexOf("@");
  if (at < 0) return true;
  const domain = bare.slice(at + 1).replace(/\.+$/, "");
  if (!domain) return true;
  return UNDELIVERABLE_DOMAINS.includes(domain) || UNDELIVERABLE_SUFFIXES.some(suffix => domain.endsWith(suffix));
}

/**
 * D-494 background work-email check: a provider refusal of the recipient (422) or a suppressed address is the
 * strongest signal that the person may have left, so it counts as stale at once. Transient failures do not.
 */
export function isHardBounceDelivery(result: Pick<TransactionalEmailResult, "sent" | "reason" | "providerStatus">): boolean {
  return !result.sent && (result.reason === "suppressed" || (result.reason === "delivery_failed" && result.providerStatus === 422));
}

export type EmailDeliveryDependencies = { fetchImpl?: typeof fetch; sandboxTransport?: SandboxEmailTransportConfig; env?: NodeJS.ProcessEnv };

const EMAIL_TIMEOUT_MS = 10_000;

/**
 * ZeptoMail transactional delivery (Zoho). Uses the v1.1 email endpoint with
 * the Zoho-enczapikey authorization scheme. Activated by ZEPTOMAIL_API_KEY.
 */
export function createZeptoMailSender(dependencies: EmailDeliveryDependencies = {}) {
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const env = dependencies.env ?? process.env;
  return async ({ to, subject, html, text, headers }: TransactionalEmailInput): Promise<TransactionalEmailResult> => {
    const apiKey = env.ZEPTOMAIL_API_KEY;
    const from = env.ZEPTOMAIL_FROM_EMAIL || env.ERROR_ALERT_FROM_EMAIL;
    if (!apiKey || !from) return { sent: false, reason: "not_configured" };
    try {
      const response = await fetchImpl("https://api.zeptomail.com/v1.1/email", {
        method: "POST",
        headers: { Authorization: `Zoho-enczapikey ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: { address: from, name: env.ZEPTOMAIL_FROM_NAME || "skipwait.me" },
          to: [{ email_address: { address: to } }],
          subject,
          ...(html ? { htmlbody: html } : {}),
          textbody: text,
          ...(headers ? { mime_headers: headers } : {}),
        }),
        signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
      });
      if (!response.ok) return { sent: false, reason: "delivery_failed", providerStatus: response.status };
      return sentWith(await providerRequestId(response, "request_id"));
    } catch { return { sent: false, reason: "delivery_failed" }; }
  };
}

/**
 * Legacy Resend delivery. Kept as an automatic fallback so an existing
 * deployment keeps delivering while ZeptoMail keys are being rotated in.
 */
export function createResendSender(dependencies: EmailDeliveryDependencies = {}) {
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const env = dependencies.env ?? process.env;
  return async ({ to, subject, html, text, headers }: TransactionalEmailInput): Promise<TransactionalEmailResult> => {
    const apiKey = env.RESEND_API_KEY;
    const from = env.ERROR_ALERT_FROM_EMAIL;
    if (!apiKey || !from) return { sent: false, reason: "not_configured" };
    try {
      const response = await fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [to], subject, ...(html ? { html } : {}), text, ...(headers ? { headers } : {}) }),
        signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
      });
      if (!response.ok) return { sent: false, reason: "delivery_failed", providerStatus: response.status };
      return sentWith(await providerRequestId(response, "id"));
    } catch { return { sent: false, reason: "delivery_failed" }; }
  };
}

/**
 * Transactional sender used by every skipwait.me email path: ZeptoMail first
 * when configured, otherwise the legacy Resend path, otherwise not configured.
 * Delivery failures are returned, never thrown, so email stays failure-isolated.
 */
export function createTransactionalEmailSender(dependencies: EmailDeliveryDependencies = {}) {
  const zepto = createZeptoMailSender(dependencies);
  const resend = createResendSender(dependencies);
  return async (input: TransactionalEmailInput): Promise<TransactionalEmailResult> => {
    // QA-sandbox-email-transport (D-516): only the provider envelope recipient changes for the two fixed
    // sandbox accounts while the switch and valid protected namespace admit them. Message content, links
    // and the canonical recipient stay the reviewer identity; everyone else keeps today's send or suppression.
    const envelope = sandboxEmailEnvelope(input.to, dependencies.sandboxTransport);
    if (!envelope && isUndeliverableRecipient(input.to)) return { sent: false, reason: "suppressed" };
    const delivered = envelope ? { ...input, to: envelope.to } : input;
    const primary = await zepto(delivered);
    if (primary.sent) return primary;
    if (primary.reason === "not_configured") return resend(delivered);
    return primary;
  };
}

export const sendTransactionalEmail = createTransactionalEmailSender();
