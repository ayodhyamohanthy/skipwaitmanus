export const COOKIE_NAME = "app_session_id";
export const ONE_YEAR_MS = 1000 * 60 * 60 * 24 * 365;
export const AXIOS_TIMEOUT_MS = 30_000;
export const UNAUTHED_ERR_MSG = 'Please login (10001)';
export const NOT_ADMIN_ERR_MSG = 'You do not have required permission (10002)';

// Canonical email-plane rules shared by client and server. The referrer plane
// rejects these consumer domains; the seeker plane allows them. Keep the
// server (server/db.ts isWorkEmailDomain) and client use isCorporateEmailDomain below.
export const CONSUMER_EMAIL_DOMAINS = [
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.uk", "hotmail.com", "outlook.com", "live.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "mail.com", "zoho.com",
] as const;

/** Providers that sell mailboxes to anyone, under many country domains (yahoo.co.in, outlook.in, hotmail.co.uk). */
const CONSUMER_PROVIDER_FAMILY = /^(?:gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|icloud|aol|protonmail|gmx|zohomail|yandex|rediffmail|rediff|tutanota|fastmail|qq|163|126|naver|daum|seznam|mailinator|guerrillamail|yopmail)(?:\.[a-z]{2,3}){1,2}$/;
const CONSUMER_EXACT = new Set<string>([...CONSUMER_EMAIL_DOMAINS, "mail.ru", "bk.ru", "list.ru", "inbox.ru", "skiff.com", "mailfence.com", "duck.com", "pm.me"]);

/**
 * COMPANY-import-consumer-domain (owner, 21 Dec 2026): the company question and the work-email question are separate
 * and never share a list again.
 *
 * This is the company list: only hosts whose own site is never an employer's page. Everything else is allowed as a
 * company's domain, including zoho.com and yahoo.com, because those are companies with their own careers pages. There
 * is no per-company exception anywhere: a host is either a mailbox provider with no employer page, or it is a domain a
 * company may hold.
 *
 * The work-email list above is untouched, so a zoho.com address still fails work-email verification.
 */
export const DIRECTORY_MAILBOX_DOMAINS = [
  "gmail.com", "googlemail.com", "hotmail.com", "outlook.com", "live.com", "msn.com", "icloud.com", "me.com",
  "aol.com", "mail.com", "gmx.com", "mail.ru", "ymail.com", "protonmail.com", "proton.me",
  // Disposable hosts: never an employer's page, and never a work email either.
  "mailinator.com", "guerrillamail.com", "yopmail.com", "10minutemail.com", "tempmail.com", "trashmail.com",
] as const;

const DIRECTORY_MAILBOX_SET = new Set<string>(DIRECTORY_MAILBOX_DOMAINS);

/** Whether a domain can be a company's own domain. Wider than work-email verification, never narrower. */
export function isCompanyDomain(domain: string): boolean {
  const host = (domain ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (!host || !host.includes(".")) return false;
  if (DIRECTORY_MAILBOX_SET.has(host)) return false;
  for (const mailbox of DIRECTORY_MAILBOX_DOMAINS) {
    if (host.endsWith(`.${mailbox}`)) return false;
  }
  return true;
}

export function isCorporateEmailDomain(domain: string): boolean {
  const host = (domain ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (!host) return false;
  const parts = host.split(".");
  // Subdomains of a consumer provider (mail.google.com style, eu.yahoo.com) are consumer too.
  for (let start = 0; start < parts.length - 1; start += 1) {
    const tail = parts.slice(start).join(".");
    if (CONSUMER_EXACT.has(tail) || CONSUMER_PROVIDER_FAMILY.test(tail)) return false;
  }
  return true;
}
