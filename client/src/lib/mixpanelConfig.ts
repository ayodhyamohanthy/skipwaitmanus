/**
 * D-715: the Mixpanel project token built into this bundle, or null when the project is not
 * configured. A blank or whitespace-only value counts as absent, so an unset key never loads a
 * third-party script.
 *
 * The token is a public project token (it ships in every browser snippet); the Mixpanel secret
 * and any service account stay out of the repo. Mirrors `clarityConfig.ts`.
 */
export function mixpanelToken(): string | null {
  const metaValue = import.meta.env?.VITE_MIXPANEL_TOKEN;
  const nodeValue = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.VITE_MIXPANEL_TOKEN;
  const value = typeof metaValue === "string" ? metaValue : nodeValue;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** True only when this build carries a project token, so the cookie notice can offer analytics. */
export function isMixpanelConfigured(): boolean {
  return mixpanelToken() !== null;
}
