// NO-SHOW-ban (D-1141): the identity keys a permanent ban is enforced on, kept out of
// shared/noShowPolicy.ts on purpose - that module is imported by the client for its copy and
// rules, and node:crypto cannot be bundled for a browser. Everything here is server-side only.

import { createHash } from "node:crypto";

// ---------------------------------------------------------------------------
// Identity keys: what a ban is enforced on.
//
// Email and mobile are the keys, because they are the two things a new sign-up has to
// present and the two the owner named. Both are normalised before hashing so a ban holds
// across "+91 72072 34883", "7207234883" and "+917207234883". Names are recorded for the
// reviewer, never used as a key on their own: people share names, and a ban that fires on
// a name alone punishes strangers. A person who returns with a brand-new email and a
// brand-new number is caught by the next report, by a work-email verification that links
// back to a banned canonical person, or by review - that limit is stated to the owner
// rather than papered over.
// ---------------------------------------------------------------------------

export function normalizeEmail(raw: string): string | null {
  const value = raw.trim().normalize("NFC").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) || value.length > 320) return null;
  return value;
}

/** Digits only, with a country code: "+91 72072 34883" and "7207234883" both become "917207234883". */
export function normalizePhone(raw: string, defaultCountryCode = "91"): string | null {
  const cleaned = raw.replace(/[^\d+]/g, "");
  if (!cleaned) return null;
  let digits = cleaned.startsWith("+") ? cleaned.slice(1) : cleaned;
  if (!/^\d+$/.test(digits)) return null;
  if (!cleaned.startsWith("+")) digits = digits.length === 10 ? `${defaultCountryCode}${digits}` : digits;
  if (digits.length < 8 || digits.length > 15) return null;
  return digits;
}

export function normalizeName(raw: string): string {
  return raw.trim().normalize("NFC").toLowerCase().replace(/\s+/g, " ").slice(0, 120);
}

/** Hashes a normalised identity so the database never holds the email or number of a banned person in the clear. */
export function identityHash(kind: "email" | "phone", normalizedValue: string, pepper: string): string {
  return createHash("sha256").update(`${kind}:${normalizedValue}:${pepper}`).digest("hex");
}

export type BanIdentityInput = { email?: string | null; phone?: string | null; name?: string | null };
export type BanIdentityKeys = { emailHash: string | null; phoneHash: string | null; nameKey: string | null };

export function banIdentityKeys(input: BanIdentityInput, pepper: string, defaultCountryCode = "91"): BanIdentityKeys {
  const email = input.email ? normalizeEmail(input.email) : null;
  const phone = input.phone ? normalizePhone(input.phone, defaultCountryCode) : null;
  return {
    emailHash: email ? identityHash("email", email, pepper) : null,
    phoneHash: phone ? identityHash("phone", phone, pepper) : null,
    nameKey: input.name && input.name.trim() ? normalizeName(input.name) : null,
  };
}

/** Whether a sign-up may proceed: a matching email or mobile is refused, a matching name alone is not. */
export function signUpBlocked(keys: BanIdentityKeys, banned: { emailHashes: string[]; phoneHashes: string[] }): boolean {
  if (keys.emailHash && banned.emailHashes.includes(keys.emailHash)) return true;
  if (keys.phoneHash && banned.phoneHashes.includes(keys.phoneHash)) return true;
  return false;
}

