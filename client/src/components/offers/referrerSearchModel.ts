// RSEARCH-seeker-ui: pure form model for the seeker's approved profile snapshot.
// No JSX or styles; every value still passes the shared contract before it is sent.
import { referrerSearchProfileSchema, referrerSearchVisibilityInputSchema, REFERRER_SEARCH_POLICY_VERSION, type ReferrerSearchProfile, type ReferrerSearchVisibilityInput } from "@shared/referrerSearch";
import { LEVEL_DISPLAY_NAME, REFERRAL_LEVELS, type ReferralLevel } from "@shared/planFamily";
import { JOB_FUNCTIONS, type JobFunction } from "@shared/jobFunctions";

export type ProfileDraft = {
  role: string;
  jobFunction: string;
  levelBand: string;
  yearsExperience: string;
  skills: string;
  locationKind: "none" | "remote" | "place";
  locationLabel: string;
  openTo: string;
  pitch: string;
  noticePeriodDays: string;
};

export const EMPTY_PROFILE_DRAFT: ProfileDraft = {
  role: "", jobFunction: "", levelBand: "", yearsExperience: "", skills: "",
  locationKind: "none", locationLabel: "", openTo: "", pitch: "", noticePeriodDays: "",
};

export function splitFacts(value: string): string[] {
  return value.split(",").map(item => item.trim()).filter(Boolean);
}

export function draftFromProfile(profile: ReferrerSearchProfile | null): ProfileDraft {
  if (!profile) return { ...EMPTY_PROFILE_DRAFT };
  return {
    role: profile.role,
    jobFunction: profile.jobFunction ?? "",
    levelBand: profile.levelBand ?? "",
    yearsExperience: profile.yearsExperience === null ? "" : String(profile.yearsExperience),
    skills: profile.skills.join(", "),
    locationKind: profile.location === null ? "none" : profile.location.kind,
    locationLabel: profile.location?.kind === "place" ? profile.location.label : "",
    openTo: profile.openTo.join(", "),
    pitch: profile.pitch ?? "",
    noticePeriodDays: profile.noticePeriodDays === null ? "" : String(profile.noticePeriodDays),
  };
}

type BuildResult = { ok: true; input: ReferrerSearchVisibilityInput } | { ok: false; error: string };

export function buildVisibilityInput(
  draft: ProfileDraft, chosenCompanySlugs: readonly string[], excludedCompanySlugs: readonly string[],
  idempotencyKey: string, consent: boolean,
): BuildResult {
  if (!consent) {
    const input = referrerSearchVisibilityInputSchema.safeParse({ consent: false, policyVersion: REFERRER_SEARCH_POLICY_VERSION, idempotencyKey });
    return input.success ? { ok: true, input: input.data } : { ok: false, error: input.error.issues[0]?.message ?? "Check your choices and try again." };
  }
  const years = draft.yearsExperience.trim() === "" ? null : Number(draft.yearsExperience);
  const notice = draft.noticePeriodDays.trim() === "" ? null : Number(draft.noticePeriodDays);
  const profile = referrerSearchProfileSchema.safeParse({
    role: draft.role.trim(),
    jobFunction: (JOB_FUNCTIONS as readonly string[]).includes(draft.jobFunction) ? draft.jobFunction as JobFunction : null,
    levelBand: (REFERRAL_LEVELS as readonly string[]).includes(draft.levelBand) ? draft.levelBand as ReferralLevel : null,
    yearsExperience: years,
    skills: splitFacts(draft.skills),
    location: draft.locationKind === "remote" ? { kind: "remote" as const } : draft.locationKind === "place" ? { kind: "place" as const, label: draft.locationLabel.trim() } : null,
    openTo: splitFacts(draft.openTo),
    pitch: draft.pitch.trim() === "" ? null : draft.pitch.trim(),
    noticePeriodDays: notice,
  });
  if (!profile.success) {
    const issue = profile.error.issues[0];
    return { ok: false, error: issue?.path[0] === "role" && issue.message.includes("Too small") ? "Add the role you want first." : (issue?.message ?? "Check your profile and try again.") };
  }
  const input = referrerSearchVisibilityInputSchema.safeParse({
    consent: true, policyVersion: REFERRER_SEARCH_POLICY_VERSION, idempotencyKey,
    profile: profile.data,
    chosenCompanySlugs: Array.from(new Set(chosenCompanySlugs)),
    excludedCompanySlugs: Array.from(new Set(excludedCompanySlugs)),
  });
  return input.success ? { ok: true, input: input.data } : { ok: false, error: input.error.issues[0]?.message ?? "Check your profile and try again." };
}

export type SnapshotLine = { label: string; value: string };

/** The exact card fields a verified employee can see; matching-only facts are named separately. */
export function snapshotLines(draft: ProfileDraft): SnapshotLine[] {
  const level = (REFERRAL_LEVELS as readonly string[]).includes(draft.levelBand) ? LEVEL_DISPLAY_NAME[draft.levelBand as ReferralLevel] : "";
  const place = draft.locationKind === "remote" ? "Remote" : draft.locationKind === "place" ? draft.locationLabel.trim() : "";
  return [
    { label: "Role", value: draft.role.trim() || "Not added yet" },
    { label: "Level", value: level || "Not added yet" },
    { label: "Years of experience", value: draft.yearsExperience.trim() ? draft.yearsExperience.trim() : "Not added yet" },
    { label: "Skills", value: splitFacts(draft.skills).join(", ") || "Not added yet" },
    { label: "Location", value: place || "Not added yet" },
    { label: "Open to roles", value: splitFacts(draft.openTo).join(", ") || "Not added yet" },
    { label: "Short pitch", value: draft.pitch.trim() || "Not added yet" },
  ];
}
