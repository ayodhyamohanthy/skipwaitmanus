// AUTOFILL-ui (D-475 (6)(b)): one-tap editable suggestions from an uploaded PDF
// resume, on /onboarding and /ask. Suggestions never save themselves: the
// seeker applies them into normal form fields and can edit every field after.
import { useCallback, useEffect, useRef, useState } from "react";
import { RESUME_AUTOFILL_ENABLED, resumeAutofillResponseSchema, type ResumeAutofillSuggestions } from "@shared/resumeAutofill";
import { LEVELS, MAX_ROLES, ROLES } from "@shared/seekerSetup";
import { WHY_ME_MAX, type WhyMeReasons } from "@shared/whyMe";

type OnboardingRole = (typeof ROLES)[number];
type OnboardingLevel = (typeof LEVELS)[number];

const ROLE_BY_JOB_FUNCTION: Readonly<Record<string, OnboardingRole>> = {
  Engineering: "Software Engineer",
  Product: "Product Manager",
  Design: "Product Designer",
  Data: "Data Analyst",
  Marketing: "Marketing",
  Operations: "Operations",
  Sales: "Sales",
};
const LEVEL_BY_BAND: Readonly<Record<"early" | "mid" | "senior" | "executive", OnboardingLevel>> = {
  early: "Early career",
  mid: "Mid-level",
  senior: "Senior",
  executive: "Director+",
};
const BAND_LABEL: Readonly<Record<"early" | "mid" | "senior" | "executive", string>> = {
  early: "Early career",
  mid: "Mid-level",
  senior: "Senior",
  executive: "Executive",
};

export type OnboardingAutofillPatch = { roles?: OnboardingRole[]; level?: OnboardingLevel };

/** Suggestions the onboarding form can apply without overwriting the seeker's own answers. */
export function onboardingAutofillPatch(
  state: { readonly roles: readonly string[]; readonly level: string },
  suggestions: ResumeAutofillSuggestions,
): OnboardingAutofillPatch {
  const patch: OnboardingAutofillPatch = {};
  const role = suggestions.jobFunction ? ROLE_BY_JOB_FUNCTION[suggestions.jobFunction] : undefined;
  if (role && !state.roles.includes(role) && state.roles.length < MAX_ROLES) {
    patch.roles = [...state.roles, role] as OnboardingRole[];
  }
  if (state.level === "" && suggestions.levelBand) patch.level = LEVEL_BY_BAND[suggestions.levelBand];
  return patch;
}

/** Fills only empty Why-me slots with short factual highlights; never overwrites typed text. */
export function applyResumeHighlightsToReasons(
  reasons: readonly string[],
  suggestions: ResumeAutofillSuggestions,
): WhyMeReasons | null {
  const usable = suggestions.suggestedHighlights.filter(highlight => highlight.length <= WHY_ME_MAX);
  if (!usable.length) return null;
  const next: [string, string, string] = [reasons[0] ?? "", reasons[1] ?? "", reasons[2] ?? ""];
  let changed = false;
  for (const highlight of usable) {
    const empty = next.findIndex(value => value.trim() === "");
    if (empty < 0) break;
    next[empty] = highlight;
    changed = true;
  }
  return changed ? next : null;
}

export type ResumeAutofillPreview = {
  readonly jobFunction: string | null;
  readonly levelBand: string | null;
  readonly yearsExperience: string | null;
  readonly topSkills: string;
  readonly highlights: readonly string[];
};

export function resumeAutofillPreview(suggestions: ResumeAutofillSuggestions): ResumeAutofillPreview {
  return {
    jobFunction: suggestions.jobFunction,
    levelBand: suggestions.levelBand ? BAND_LABEL[suggestions.levelBand] : null,
    yearsExperience: suggestions.yearsExperience === null
      ? null
      : `${suggestions.yearsExperience} ${suggestions.yearsExperience === 1 ? "year" : "years"}`,
    topSkills: suggestions.topSkills.join(" · "),
    highlights: suggestions.suggestedHighlights,
  };
}

export type ResumeAutofillState =
  | { readonly state: "idle" | "loading" | "failed" }
  | { readonly state: "ready"; readonly suggestions: ResumeAutofillSuggestions };

/** The state plus the one lever the visitor has after a failure. */
export type ResumeAutofillHandle = ResumeAutofillState & { readonly retry: () => void };

/**
 * AUTOFILL-honest-failure: the request answers two different questions that used to look the same.
 * `ok: false` means the upload happened but the suggestions could not be read this time - a 503, a
 * timeout, or a body that did not match the schema - and the step says so instead of hiding the
 * banner as though no suggestions had been offered.
 */
export type ResumeAutofillResult =
  | { readonly ok: true; readonly suggestions: ResumeAutofillSuggestions }
  | { readonly ok: false };

/** One bounded suggestion request for an owned PDF attachment. */
export async function requestResumeAutofill(
  attachmentId: number,
  getToken: () => Promise<string | null>,
  signal?: AbortSignal,
): Promise<ResumeAutofillResult> {
  try {
    const token = await getToken();
    const response = await fetch("/api/profile/resume-autofill", {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ attachmentId }),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) return { ok: false };
    const parsed = resumeAutofillResponseSchema.safeParse(await response.json());
    return parsed.success ? { ok: true, suggestions: parsed.data } : { ok: false };
  } catch {
    return { ok: false };
  }
}

export function useResumeAutofillSuggestions(
  attachment: { readonly id: number; readonly fileName: string } | null,
  getToken: () => Promise<string | null>,
  enabled: boolean = RESUME_AUTOFILL_ENABLED,
): ResumeAutofillHandle {
  const [state, setState] = useState<ResumeAutofillState>({ state: "idle" });
  // AUTOFILL-honest-failure: a failure is a state the visitor can leave, so a retry re-runs the same
  // bounded request against the same attachment rather than asking them to upload again.
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const id = attachment?.id ?? null;
  const fileName = attachment?.fileName ?? "";
  useEffect(() => {
    if (!enabled || id === null || !/\.pdf$/i.test(fileName)) {
      setState({ state: "idle" });
      return;
    }
    const controller = new AbortController();
    setState({ state: "loading" });
    void requestResumeAutofill(id, getTokenRef.current, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setState(result.ok ? { state: "ready", suggestions: result.suggestions } : { state: "failed" });
    });
    return () => controller.abort();
  }, [enabled, id, fileName, attempt]);
  return { ...state, retry } as ResumeAutofillHandle;
}

const LINK_BUTTON = "inline-flex min-h-11 items-center rounded-g-control px-3 text-g-label text-g-ink underline underline-offset-[3px] hover:bg-g-surface-hover focus-visible:shadow-g-focus";
const OUTLINE_BUTTON = "inline-flex min-h-11 items-center justify-center rounded-g-control border border-g-ink px-3 text-g-label text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover focus-visible:shadow-g-focus";

export function ResumeAutofillBanner({
  fileName,
  suggestions,
  onApply,
  onDismiss,
  applied = false,
  appliedMessage = "Added below. Edit anything you like.",
}: {
  readonly fileName?: string | null;
  readonly suggestions: ResumeAutofillSuggestions;
  readonly onApply: () => void;
  readonly onDismiss: () => void;
  readonly applied?: boolean;
  readonly appliedMessage?: string;
}) {
  const preview = resumeAutofillPreview(suggestions);
  const rows: { label: string; value: string }[] = [];
  if (preview.jobFunction) rows.push({ label: "Job function", value: preview.jobFunction });
  if (preview.levelBand) rows.push({ label: "Level", value: preview.levelBand });
  if (preview.yearsExperience) rows.push({ label: "Experience", value: preview.yearsExperience });
  if (preview.topSkills) rows.push({ label: "Skills", value: preview.topSkills });
  if (!rows.length && !preview.highlights.length) return null;
  return (
    <section aria-label="Suggestions from your resume" className="mt-3 min-w-0 rounded-g-tile border border-g-hairline bg-g-surface-sunken p-4">
      <h3 className="text-g-label text-g-ink">From your resume</h3>
      <p className="mt-1 text-pretty text-g-meta text-g-ink-2">
        Editable suggestions from your uploaded PDF{fileName ? ` (${fileName})` : ""}. Nothing is saved until you choose, and you can change any field after you add it.
      </p>
      <dl className="mt-3 grid gap-1.5">
        {rows.map(row => (
          <div key={row.label} className="grid min-w-0 grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-2 text-g-meta">
            <dt className="text-g-ink-3">{row.label}</dt>
            <dd className="min-w-0 break-words text-g-ink">{row.value}</dd>
          </div>
        ))}
      </dl>
      {preview.highlights.length > 0 ? (
        <ul className="mt-2 grid gap-1 text-g-meta text-g-ink">
          {preview.highlights.map(highlight => <li key={highlight} className="break-words">• {highlight}</li>)}
        </ul>
      ) : null}
      {applied ? (
        <div className="mt-3 grid gap-2">
          <p role="status" className="text-g-meta text-g-ink">{appliedMessage}</p>
          <div><button type="button" className={LINK_BUTTON} onClick={onDismiss}>Dismiss</button></div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className={OUTLINE_BUTTON} onClick={onApply}>Use suggestions</button>
          <button type="button" className={LINK_BUTTON} onClick={onDismiss}>Not now</button>
        </div>
      )}
    </section>
  );
}

/**
 * AUTOFILL-honest-failure (D-475 (6)(b)): the upload worked, the reading did not. One quiet line in
 * the banner's place, the manual fields untouched, and a retry that re-runs the same request. It does
 * not promise the retry will work, because a 503 is not a promise either.
 */
export function ResumeAutofillFailure({
  fileName,
  onRetry,
}: {
  readonly fileName?: string | null;
  readonly onRetry: () => void;
}) {
  return (
    <p role="status" className="mt-3 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-g-meta text-g-ink-2">
      <span className="min-w-0 text-pretty">
        {fileName ? `${fileName} was uploaded, but we couldn't read suggestions from it this time.` : "Your resume was uploaded, but we couldn't read suggestions from it this time."}
      </span>
      <button type="button" className={LINK_BUTTON} onClick={onRetry}>Try again</button>
    </p>
  );
}
