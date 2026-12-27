import { z } from "zod";
import { ASK_PREFILL_TTL_MS } from "@/lib/askPrefillTtl";
import { DEFAULT_SEEKER_SETUP, GOAL_NAMES, LEVELS, LINK_KINDS, MAX_ROLES, ROLES, VISA_OPTIONS, CITY_MAX, COUNTRIES_MAX, seekerSetupPatchSchema, type SeekerSetup } from "@shared/seekerSetup";

/**
 * Seeker setup answers for /onboarding. They live on the account (server
 * GET/PATCH /api/profile/setup); the shapes are shared with the server so both
 * sides validate the same way. Signed-out answers stay in memory and in a
 * short-lived validated device draft until sign-in saves them to the account.
 */
export { CITY_MAX, COUNTRIES_MAX, GOAL_NAMES, LEVELS, LINK_KINDS, MAX_ROLES, ROLES, VISA_OPTIONS };

export const STEPS = ["Goal", "Roles", "Resume", "Work", "Location", "Ready"] as const;
export const READY_STEP = STEPS.length - 1;

export type Goal = (typeof GOAL_NAMES)[number];
export const GOAL_HINTS: Readonly<Record<Goal, string>> = {
  "Actively looking": "Interviewing or applying this month",
  "Open to the right role": "Happy where I am, curious",
  "Changing careers": "Moving into a new function",
  "Just graduated": "Looking for a first role",
};
export type LinkKind = (typeof LINK_KINDS)[number];
export type OnboardingState = SeekerSetup;

export function emptyOnboarding(): OnboardingState {
  return { ...DEFAULT_SEEKER_SETUP, roles: [], links: [] };
}

/** The PATCH body for the current answers. */
export function toSetupPatch(state: OnboardingState) {
  return seekerSetupPatchSchema.parse({
    goal: state.goal, roles: state.roles, level: state.level, links: state.links, city: state.city.trim(),
    countries: state.countries.trim(), remote: state.remote, visa: state.visa, resumeAttachmentId: state.resume?.id ?? null,
  });
}

export type ReadinessItem = { readonly label: string; readonly done: boolean; readonly step: number };

/** The ready-step checklist. Completion is computed from these same items. */
export function readiness(state: OnboardingState): readonly ReadinessItem[] {
  return [
    { label: "Search goal", done: true, step: 0 },
    { label: "Target roles", done: state.roles.length > 0, step: 1 },
    { label: "Resume", done: state.resume !== null, step: 2 },
    { label: "Work links", done: state.links.length > 0, step: 3 },
    { label: "Location & authorization", done: state.city.trim() !== "" || state.countries.trim() !== "", step: 4 },
  ];
}

export function completionPercent(items: readonly ReadinessItem[]): number {
  return Math.round((items.filter(item => item.done).length / items.length) * 100);
}

/** ONBOARDING-signin-answers-lost: signed-out answers survive the full-page sign-in trip in this device draft. */
export const ONBOARDING_DRAFT_KEY = "skipwait-onboarding-draft";
export const ONBOARDING_DRAFT_TTL_MS = ASK_PREFILL_TTL_MS;

/** The same PATCH fields the account receives, never a resume (upload requires sign-in), plus its save time. */
export const onboardingDraftSchema = seekerSetupPatchSchema
  .pick({ goal: true, roles: true, level: true, links: true, city: true, countries: true, remote: true, visa: true })
  .required()
  .extend({ savedAt: z.number().int().nonnegative() })
  .strict();
export type OnboardingDraft = z.output<typeof onboardingDraftSchema>;

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function deviceDraftStore(): DraftStorage | null {
  if (typeof window === "undefined") return null;
  // Privacy modes can block storage entirely and throw on mere access.
  try { return window.localStorage; } catch { return null; }
}

export function saveOnboardingDraft(state: OnboardingState, storage: DraftStorage | null = deviceDraftStore(), now: number = Date.now()): boolean {
  const patch = toSetupPatch(state);
  const parsed = onboardingDraftSchema.safeParse({
    goal: patch.goal, roles: patch.roles, level: patch.level, links: patch.links,
    city: patch.city, countries: patch.countries, remote: patch.remote, visa: patch.visa, savedAt: now,
  });
  if (!parsed.success || !storage) return false;
  try { storage.setItem(ONBOARDING_DRAFT_KEY, JSON.stringify(parsed.data)); return true; } catch { return false; }
}

/** A validated draft inside its one-hour window; blocked storage, corrupt data or expiry returns null and clears it. */
export function readOnboardingDraft(storage: DraftStorage | null = deviceDraftStore(), now: number = Date.now()): OnboardingDraft | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(ONBOARDING_DRAFT_KEY);
    if (!raw) return null;
    const parsed = onboardingDraftSchema.safeParse(JSON.parse(raw));
    if (parsed.success && now - parsed.data.savedAt <= ONBOARDING_DRAFT_TTL_MS) return parsed.data;
    storage.removeItem(ONBOARDING_DRAFT_KEY);
    return null;
  } catch { return null; }
}

export function clearOnboardingDraft(storage: DraftStorage | null = deviceDraftStore()): void {
  try { storage?.removeItem(ONBOARDING_DRAFT_KEY); } catch { /* persistence is best-effort */ }
}

function sameSetupAnswers(a: OnboardingState, b: OnboardingState): boolean {
  return a.goal === b.goal && a.level === b.level && a.city === b.city && a.countries === b.countries
    && a.remote === b.remote && a.visa === b.visa
    && a.roles.length === b.roles.length && a.roles.every((role, index) => role === b.roles[index])
    && a.links.length === b.links.length && a.links.every((link, index) => link === b.links[index]);
}

/**
 * Fills only the fields the saved setup leaves at their DEFAULT_SEEKER_SETUP values from a valid
 * draft, so a signed-in account's own answers always win; null when the draft changes nothing.
 */
export function applyOnboardingDraft(saved: OnboardingState, draft: OnboardingDraft): OnboardingState | null {
  const merged: OnboardingState = {
    ...saved,
    goal: saved.goal === DEFAULT_SEEKER_SETUP.goal ? draft.goal : saved.goal,
    roles: saved.roles.length === 0 ? draft.roles : saved.roles,
    level: saved.level === DEFAULT_SEEKER_SETUP.level ? draft.level : saved.level,
    links: saved.links.length === 0 ? draft.links : saved.links,
    city: saved.city.trim() === "" ? draft.city : saved.city,
    countries: saved.countries.trim() === "" ? draft.countries : saved.countries,
    remote: saved.remote === DEFAULT_SEEKER_SETUP.remote ? draft.remote : saved.remote,
    visa: saved.visa === DEFAULT_SEEKER_SETUP.visa ? draft.visa : saved.visa,
    resume: saved.resume,
  };
  return sameSetupAnswers(saved, merged) ? null : merged;
}
