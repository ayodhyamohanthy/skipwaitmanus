// Dignified Zero-Begging Pitch Builder (D-476, D-477): a calm, optional helper
// under the "Why me" reasons in /ask and the directory drawer. It never edits
// the seeker's reasons on its own — only an explicit "Apply to my reasons" tap
// moves the three factual slots into the composer — and every number is
// deterministic from the shared pitchBuilder contract.
import { Check, CircleAlert } from "lucide-react";
import { useId, useState } from "react";
import { GoalButton, GoalField, GoalFieldError, GoalNum } from "@/components/goal";
import { composePeerPitch, evaluatePitchReadiness, PITCH_BUILDER_ENABLED, pitchBuilderInputSchema } from "@shared/pitchBuilder";
import { composeWhyMe, WHY_ME_MAX, type WhyMeReasons } from "@shared/whyMe";

export type PitchBuilderProps = {
  reasons: WhyMeReasons;
  onReasonChange: (index: number, value: string) => void;
  companyName?: string;
  roleTitle?: string;
  /** Release-row override for tests; production follows the shared false switch. */
  enabled?: boolean;
};

const SLOTS = [
  {
    key: "shippedWork",
    label: "Relevant shipped work",
    help: "What have you built or shipped that maps to this role?",
    placeholder: "e.g. TypeScript billing pipelines and reconciliation services",
  },
  {
    key: "measurableImpact",
    label: "Measurable scope or scale",
    help: "A number, size or outcome makes it concrete — optional if your work already says it.",
    placeholder: "e.g. 4M daily events at 99.98% SLA",
  },
  {
    key: "whyThisTeam",
    label: "Why this exact team or role",
    help: "One calm, specific sentence about the team or problem.",
    placeholder: "e.g. Excited by the cloud platform's reliability push",
  },
] as const;

type SlotKey = (typeof SLOTS)[number]["key"];
type Slots = Record<SlotKey, string>;

const EMPTY_SLOTS: Slots = { shippedWork: "", measurableImpact: "", whyThisTeam: "" };

export function PitchBuilder({ reasons, onReasonChange, companyName, roleTitle, enabled = PITCH_BUILDER_ENABLED }: PitchBuilderProps) {
  const [open, setOpen] = useState(false);
  const [slots, setSlots] = useState<Slots>(EMPTY_SLOTS);
  const panelId = useId();

  if (!enabled) return null;

  const hasBuilderText = SLOTS.some(slot => slots[slot.key].trim().length > 0);
  const slotCheck = pitchBuilderInputSchema.safeParse(slots);
  const slotError = hasBuilderText && !slotCheck.success
    ? slotCheck.error.issues[0]?.message ?? "Use plain text without HTML tags or control characters"
    : "";
  const preview = hasBuilderText && slotCheck.success
    ? composePeerPitch({
      ...slotCheck.data,
      ...(companyName?.trim() ? { companyName: companyName.trim().slice(0, 120) } : {}),
      ...(roleTitle?.trim() ? { roleTitle: roleTitle.trim().slice(0, 120) } : {}),
    })
    : null;
  const actualNote = composeWhyMe(reasons);
  const readiness = evaluatePitchReadiness({
    note: preview ?? actualNote,
    shippedWork: preview ? slots.shippedWork.trim() : (reasons[0] ?? ""),
  });
  const warnings = readiness.warnings;

  const applyToReasons = () => {
    if (!slotCheck.success) return;
    (["shippedWork", "measurableImpact", "whyThisTeam"] as const).forEach((key, index) => {
      const value = slots[key].trim();
      if (value) onReasonChange(index, value.slice(0, WHY_ME_MAX));
    });
  };

  return (
    <section aria-label="Pitch builder" data-testid="pitch-builder" className="grid gap-3 border-t border-g-hairline pt-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="grid gap-1.5">
          <p role="status" aria-live="polite" className="text-g-label text-g-ink">
            Peer-level readiness: <GoalNum>{readiness.score}</GoalNum>/<GoalNum>{readiness.maxScore}</GoalNum> strong signals
          </p>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-g-meta text-g-ink-3">
            <span className="inline-flex items-center gap-1.5 rounded-g-control border border-g-hairline px-2 py-0.5 text-g-ink-2">
              {warnings.length === 0 ? <Check aria-hidden="true" className="size-3.5" strokeWidth={1.75} /> : <CircleAlert aria-hidden="true" className="size-3.5" strokeWidth={1.75} />}
              Zero-begging check
            </span>
            <span>{warnings.length === 0 ? "No pleading phrases found." : `${warnings.length} calm-phrasing ${warnings.length === 1 ? "hint" : "hints"} below.`}</span>
          </p>
        </div>
        <GoalButton variant="outline" size="sm" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(current => !current)}>
          {open ? "Hide pitch builder" : "Open pitch builder"}
        </GoalButton>
      </div>

      {warnings.length > 0 ? (
        <ul aria-label="Calm-phrasing hints" className="grid list-none gap-1.5 p-0 text-pretty text-g-meta text-g-ink-2">
          {warnings.map(warning => (
            <li key={warning.code} className="flex items-start gap-2">
              <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink-3" strokeWidth={1.75} />
              <span>{warning.suggestion}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {open ? (
        <div id={panelId} className="grid gap-4">
          <p className="text-pretty text-g-meta text-g-ink-3">
            Three calm facts make a peer-level brief. Your reasons stay yours until you tap <strong className="font-semibold text-g-ink-2">Apply to my reasons</strong>; hints never rewrite your words.
          </p>
          {SLOTS.map(slot => {
            const fieldId = `${panelId}-${slot.key}`;
            return (
              <GoalField key={slot.key} label={slot.label} htmlFor={fieldId} help={slot.help}>
                <textarea
                  id={fieldId}
                  value={slots[slot.key]}
                  rows={2}
                  maxLength={WHY_ME_MAX}
                  placeholder={slot.placeholder}
                  onChange={event => setSlots(current => ({ ...current, [slot.key]: event.target.value }))}
                  className="min-h-16 w-full resize-none rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-pretty text-g-body text-g-ink placeholder:text-g-ink-3 focus:border-g-ink focus:shadow-g-focus focus:outline-none"
                />
              </GoalField>
            );
          })}
          {slotError ? <GoalFieldError role="alert">{slotError}</GoalFieldError> : null}
          {preview ? (
            <div className="grid gap-1 rounded-g-control border border-g-hairline bg-g-surface-sunken p-3" aria-live="polite">
              <p className="text-g-label text-g-ink">Peer brief preview</p>
              <p className="text-pretty text-g-body text-g-ink-2">{preview}</p>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <GoalButton
              variant="outline"
              size="sm"
              disabledReason={!hasBuilderText || Boolean(slotError) ? "Fill at least one slot with plain text first." : undefined}
              onClick={applyToReasons}
            >
              Apply to my reasons
            </GoalButton>
            <p className="text-pretty text-g-meta text-g-ink-3">Only the three reasons above are sent. You can edit them after applying.</p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
