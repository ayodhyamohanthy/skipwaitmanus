// PITCH-card (D-556): plain form <-> contract helpers for the pitch card editor.
// The form holds raw input text; converting to a draft never invents a value:
// blank optional fields become null, lists split on commas/semicolons/newlines,
// and an unparseable notice period becomes NaN so the strict schema refuses it.
import { PITCH_CARD_LIMITS, pitchCardDraftSchema, type PitchCard, type PitchCardDraft, type PitchCardPrefill } from "@shared/pitchCard";

export type PitchCardForm = {
  targetRole: string;
  skills: string;
  currentCompany: string;
  targetRoles: string;
  location: string;
  noticePeriod: string;
  shippedWork: string;
  measurableImpact: string;
  whyThisTeam: string;
};

export const EMPTY_PITCH_CARD_FORM: PitchCardForm = {
  targetRole: "", skills: "", currentCompany: "", targetRoles: "", location: "", noticePeriod: "",
  shippedWork: "", measurableImpact: "", whyThisTeam: "",
};

const FIELD_LABELS: Readonly<Record<string, string>> = {
  targetRole: "Target role",
  skills: "Skills",
  currentCompany: "Current company",
  targetRoles: "Target roles",
  location: "Location",
  noticePeriodDays: "Notice period",
  "brief.shippedWork": "Relevant shipped work",
  "brief.measurableImpact": "Measurable scope or scale",
  "brief.whyThisTeam": "Why this exact team or role",
};

export function splitPitchCardList(value: string): string[] {
  return value.split(/[,;\n]/).map(part => part.trim()).filter(Boolean);
}

export function pitchCardFormFromCard(card: PitchCard): PitchCardForm {
  return {
    targetRole: card.targetRole,
    skills: card.skills.join(", "),
    currentCompany: card.currentCompany ?? "",
    targetRoles: card.targetRoles.join(", "),
    location: card.location ?? "",
    noticePeriod: card.noticePeriodDays === null ? "" : String(card.noticePeriodDays),
    shippedWork: card.brief.shippedWork,
    measurableImpact: card.brief.measurableImpact,
    whyThisTeam: card.brief.whyThisTeam,
  };
}

/** Form text to the strict draft shape. Blank optional text becomes null; a bad number stays NaN so it is refused. */
export function pitchCardFormToDraft(form: PitchCardForm): PitchCardDraft {
  const notice = form.noticePeriod.trim();
  const noticePeriodDays = notice === "" ? null : Number(notice);
  return {
    targetRole: form.targetRole.trim(),
    skills: splitPitchCardList(form.skills),
    currentCompany: form.currentCompany.trim() || null,
    targetRoles: splitPitchCardList(form.targetRoles),
    location: form.location.trim() || null,
    noticePeriodDays,
    brief: {
      shippedWork: form.shippedWork.trim(),
      measurableImpact: form.measurableImpact.trim(),
      whyThisTeam: form.whyThisTeam.trim(),
    },
  };
}

/** Fills only the facts the seeker has not typed yet from their real profile; never overwrites an edit. */
export function applyPitchCardPrefill(form: PitchCardForm, prefill: PitchCardPrefill): PitchCardForm {
  return {
    ...form,
    skills: form.skills.trim() === "" && prefill.skills.length > 0 ? prefill.skills.join(", ") : form.skills,
    currentCompany: form.currentCompany.trim() === "" && prefill.currentCompany !== null ? prefill.currentCompany : form.currentCompany,
    targetRoles: form.targetRoles.trim() === "" && prefill.targetRoles.length > 0 ? prefill.targetRoles.join(", ") : form.targetRoles,
    location: form.location.trim() === "" && prefill.location !== null ? prefill.location : form.location,
  };
}

/** The first strict validation message for the form, or "" when the card is valid. */
export function pitchCardFormError(form: PitchCardForm): string {
  const parsed = pitchCardDraftSchema.safeParse(pitchCardFormToDraft(form));
  if (parsed.success) return "";
  const issue = parsed.error.issues[0];
  const path = issue?.path.join(".") ?? "";
  const label = FIELD_LABELS[path];
  const message = issue?.message || "Check this card and try again";
  return label ? `${label}: ${message}` : message;
}

export const PITCH_CARD_SLOTS = [
  { key: "shippedWork", label: "Relevant shipped work", help: "What have you built or shipped that maps to this role?" },
  { key: "measurableImpact", label: "Measurable scope or scale", help: "A number, size or outcome makes it concrete." },
  { key: "whyThisTeam", label: "Why this exact team or role", help: "One calm, specific sentence about the team or problem." },
] as const satisfies ReadonlyArray<{ key: "shippedWork" | "measurableImpact" | "whyThisTeam"; label: string; help: string }>;

export { PITCH_CARD_LIMITS };
