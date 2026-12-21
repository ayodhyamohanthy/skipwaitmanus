/** Normalize an email used as verified login identity; do not apply provider-specific aliases. */
export function normalizeVerifiedEmail(email: string): string {
  return email.trim().normalize("NFKC").toLowerCase();
}
