/**
 * D-490 A5: the Microsoft Clarity project id built into this bundle, or null
 * when analytics is not configured. A blank or whitespace-only value counts as
 * absent.
 *
 * The Vite env is canonical in the browser bundle. The prerender step runs
 * under Node (tsx), where import.meta.env is absent, so it reads process.env:
 * the build passes VITE_CLARITY_PROJECT_ID to both.
 */
export function clarityProjectId(): string | null {
  const metaValue = import.meta.env?.VITE_CLARITY_PROJECT_ID;
  const nodeValue = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.VITE_CLARITY_PROJECT_ID;
  const value = typeof metaValue === "string" ? metaValue : nodeValue;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** True only when this build includes a Clarity project id, so the cookie notice can offer analytics. */
export function isClarityConfigured(): boolean {
  return clarityProjectId() !== null;
}
