// Data boundary for the referrer workspace "Setup & capacity" tab. Reads the
// verified company (GET /api/company-referrals/access) and the live referrer
// preferences (GET/PUT /api/referrer-preferences), validating both with Zod.
import { z } from "zod";
import { REFERRER_ACCESS_PATH, isVerifiedReferrer, referrerAccessResponseSchema } from "@shared/referrerAccess";
import { REFERRER_AREAS } from "@shared/jobFunctions";
import { readApiJson } from "@/lib/apiResponse";
import { isWorkEmailCodeRequired, notifyWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";

export type TokenSource = () => Promise<string | null | undefined>;

/** The shared referrer job areas (shared/jobFunctions.ts); PUT /api/referrer-preferences rejects anything else. */
export const WORK_FUNCTIONS = REFERRER_AREAS;
export const CAPACITY_MIN = 1;
export const CAPACITY_MAX = 15;
export const capacitySettingsKey = ["referrer-workspace", "capacity-settings"] as const;

const preferencesSchema = z.object({
  preferences: z.object({
    // The profile form (tRPC) accepts 0-20; this control's real range is the PUT contract's 1-15.
    referralCapacity: z.number().int().transform(value => Math.min(CAPACITY_MAX, Math.max(CAPACITY_MIN, value))),
    preferAreas: z.array(z.string()),
    paused: z.boolean(),
  }),
});

/** companyName is the server company directory name for companyDomain (null outside the directory). */
export type CapacitySettings = { companyDomain: string | null; companyName: string | null; capacity: number; areas: string[]; paused: boolean };
export type CapacitySettingsInput = { referralCapacity: number; preferAreas: string[]; paused: boolean };

const knownFunction = (value: string) => (WORK_FUNCTIONS as readonly string[]).includes(value);

const OFFLINE_MESSAGE = "You are currently offline. Check your connection and try again.";
const UNREACHABLE_MESSAGE = "Unable to reach the server. Please check your connection and try again.";

/**
 * REFER-capacity-net (D-1345): a rejected fetch is the browser's own TypeError ("Failed to fetch" in Chrome, "Load
 * failed" in Safari), never the server's words. Map it to the plain sentence the rest of the referrer journey shows,
 * and an offline device to the offline sentence; anything else keeps propagating unchanged.
 */
function networkFailureMessage(reason: unknown): string | null {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return OFFLINE_MESSAGE;
  if (reason instanceof Error && (reason.name === "TypeError" || /failed to fetch|load failed|networkerror/i.test(reason.message))) return UNREACHABLE_MESSAGE;
  return null;
}

async function authedJson(path: string, getToken: TokenSource, fallback: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const token = await getToken();
  let response: Response;
  try {
    response = await fetch(path, { ...init, credentials: "include", headers: { ...(init?.headers ?? {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  } catch (reason) {
    const message = networkFailureMessage(reason);
    if (message) throw new Error(message);
    throw reason;
  }
  const payload = await readApiJson<Record<string, unknown>>(response, fallback);
  // D-057: a referrer action refused for this session re-checks the verdict, so the page shows the step-up.
  if (isWorkEmailCodeRequired(response.status, payload)) notifyWorkEmailCodeRequired();
  if (!response.ok) throw new Error(typeof payload.error === "string" && payload.error ? payload.error : fallback);
  return payload;
}

function parsePreferences(payload: Record<string, unknown>) {
  const parsed = preferencesSchema.safeParse(payload);
  if (!parsed.success) throw new Error("We could not read your referrer settings");
  return parsed.data.preferences;
}

export async function fetchCapacitySettings(getToken: TokenSource): Promise<CapacitySettings> {
  const [accessPayload, preferencesPayload] = await Promise.all([
    authedJson(REFERRER_ACCESS_PATH, getToken, "We could not check your work-email access"),
    authedJson("/api/referrer-preferences", getToken, "We could not load your referrer settings"),
  ]);
  const access = referrerAccessResponseSchema.safeParse(accessPayload);
  if (!access.success) throw new Error("We could not check your work-email access");
  const preferences = parsePreferences(preferencesPayload);
  const verified = isVerifiedReferrer(access.data);
  return {
    companyDomain: verified ? access.data.workEmailDomain : null,
    companyName: verified ? access.data.companyName : null,
    capacity: preferences.referralCapacity,
    areas: preferences.preferAreas.filter(knownFunction),
    paused: preferences.paused,
  };
}

/**
 * The chosen function moves to the front as the primary lane and every other saved area is kept. Choosing none
 * ("Choose a function") clears them all: the form loads only known functions, so an empty choice is the person's own
 * (FIRSTVISIT-referrer-settings-truth: it used to resend the old list and still answer "SETTINGS SAVED").
 */
export function orderAreas(primary: string, saved: readonly string[]): string[] {
  if (!primary) return [];
  if (!knownFunction(primary)) return saved.filter(knownFunction);
  return [primary, ...saved.filter(area => area !== primary && knownFunction(area))];
}

export async function saveCapacitySettings(getToken: TokenSource, input: CapacitySettingsInput): Promise<Omit<CapacitySettings, "companyDomain" | "companyName">> {
  const payload = await authedJson("/api/referrer-preferences", getToken, "We could not save your referrer settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const preferences = parsePreferences(payload);
  return { capacity: preferences.referralCapacity, areas: preferences.preferAreas.filter(knownFunction), paused: preferences.paused };
}
