// A worldwide company pick carries only its displayed name and official-domain
// candidate to /ask. The request switch decides whether it can start a linkless
// waiting request; the server alone verifies and admits it on Send. This local
// handoff is short-lived, consumed only on /ask, and cleared on sign-out.
import { z } from "zod";
import { ASK_PREFILL_TTL_MS } from "@/lib/askPrefillTtl";
import { discoveredCompanyRequestSchema, type DiscoveredCompanyRequest } from "@shared/companies";

export const DISCOVERY_HANDOFF_KEY = "skipwait:discovery-handoff";

const discoveryHandoffSchema = discoveredCompanyRequestSchema.extend({
  at: z.number().int().nonnegative(),
}).strict();

export type DiscoveryHandoff = z.infer<typeof discoveryHandoffSchema>;

/** The confirmation card calls this as it navigates to /ask. */
export function saveDiscoveryHandoff(pick: DiscoveredCompanyRequest, now: number = Date.now()): void {
  if (typeof window === "undefined") return;
  const parsed = discoveryHandoffSchema.safeParse({ name: pick.name, domain: pick.domain, at: now });
  if (!parsed.success) return;
  try {
    window.localStorage.setItem(DISCOVERY_HANDOFF_KEY, JSON.stringify(parsed.data));
  } catch {
    // A private-mode storage refusal must not break the navigation itself.
  }
}

/** A fresh pick, or null when absent, malformed, or older than the shared prefill TTL. */
export function readDiscoveryHandoff(now: number = Date.now()): DiscoveryHandoff | null {
  if (typeof window === "undefined") return null;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(DISCOVERY_HANDOFF_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = discoveryHandoffSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    return parsed.data.at <= now && now - parsed.data.at <= ASK_PREFILL_TTL_MS ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Consumed-on-use and sign-out clearing both go through here. */
export function clearDiscoveryHandoff(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(DISCOVERY_HANDOFF_KEY);
  } catch {
    // Best-effort, like the rest of the privacy cleanup.
  }
}
