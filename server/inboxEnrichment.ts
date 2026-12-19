// Read-only enrichment for referrer inbox rows (task 17; FIRSTVISIT-fit-honest).
// Computed from fields the referrer already sees in the preview and the seeker's own
// profile fields (never identity text, never AI). The four checks measure request
// completeness only, so the label says "Request complete" and a deterministic
// different-field check never claims fit. No state, credit or send logic.
import { askChecks, countWords } from "../shared/askQuality";
import { classifyJobFunction } from "../shared/jobFunctionClassifier";
import { parseJobFunction, type JobFunction } from "../shared/jobFunctions";

/** Completeness only: "strong" means all four checks passed, never fit or quality. */
export type AskStrength = "strong" | "good" | "basic";

export type SeekerProfileFunctionSignals = {
  currentTitle?: string | null;
  headline?: string | null;
  openTo?: string | readonly string[] | null;
};

export type InboxEnrichment = {
  jobTitle: string | null;
  officialLinkIncluded: boolean;
  fitNoteIncluded: boolean;
  resumeAttached: boolean;
  askStrength: AskStrength;
  /** True only when the ask's function and the seeker's known profile function are known and differ. */
  differentField: boolean;
};

type InferredFunction = Exclude<JobFunction, "Other">;

function openToRoles(raw: SeekerProfileFunctionSignals["openTo"]): string[] {
  if (Array.isArray(raw)) return raw.filter((item): item is string => typeof item === "string");
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch { return []; }
}

/**
 * Deterministic profile function signals: the current title when it names a field,
 * otherwise the headline, otherwise the roles the seeker listed in openTo.
 * Empty when unknown (never guessed). Order is stable; duplicates removed.
 */
export function profileJobFunctions(profile: SeekerProfileFunctionSignals | null | undefined): InferredFunction[] {
  if (!profile) return [];
  const current = classifyJobFunction(profile.currentTitle);
  if (current) return [current];
  const headline = classifyJobFunction(profile.headline);
  if (headline) return [headline];
  const found: InferredFunction[] = [];
  for (const role of openToRoles(profile.openTo)) {
    const fn = classifyJobFunction(role);
    if (fn && !found.includes(fn)) found.push(fn);
  }
  return found;
}

export function enrichInboxRow(input: {
  title: string | null | undefined;
  pitch: string | null | undefined;
  targetRoleUrl: string | null | undefined;
  attachmentCount: number | null | undefined;
  requestJobFunction?: string | null;
  seekerProfile?: SeekerProfileFunctionSignals | null;
}): InboxEnrichment {
  const note = input.pitch ?? "";
  const checks = askChecks({ officialUrl: Boolean(input.targetRoleUrl?.trim()), note, hasResume: Number(input.attachmentCount ?? 0) > 0 });
  const passed = checks.filter(check => check.ok).length;
  const requestFunction = parseJobFunction(input.requestJobFunction);
  const profileFunctions = profileJobFunctions(input.seekerProfile);
  const differentField = requestFunction !== null && requestFunction !== "Other" && profileFunctions.length > 0 && !profileFunctions.includes(requestFunction);
  return {
    jobTitle: input.title?.trim() || null,
    officialLinkIncluded: checks[0].ok,
    fitNoteIncluded: countWords(note) >= 30,
    resumeAttached: checks[3].ok,
    askStrength: passed === 4 ? "strong" : passed >= 3 ? "good" : "basic",
    differentField,
  };
}

/**
 * FIRSTVISIT-inbox-alerts: latest anonymous pass time per request. The seeker's request page
 * says an employee passed without ever naming or identifying them; an unreadable time is skipped.
 */
export function latestPassTimes(rows: ReadonlyArray<{ referralRequestId: number; createdAt: Date | string }>): Map<number, Date> {
  const latest = new Map<number, Date>();
  for (const row of rows) {
    const at = row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt);
    if (Number.isNaN(at.getTime())) continue;
    const current = latest.get(row.referralRequestId);
    if (!current || at.getTime() > current.getTime()) latest.set(row.referralRequestId, at);
  }
  return latest;
}
