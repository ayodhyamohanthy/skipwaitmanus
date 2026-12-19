// PITCH-card (D-556): the card's editable fields. Goal primitives only; every control
// has a real label and the brief's three slots use the PITCH-contracts wording.
import { useId } from "react";
import { GoalField, GoalTextInput } from "@/components/goal";
import { PITCH_CARD_LIMITS, PITCH_CARD_SLOTS, type PitchCardForm } from "./pitchCardForm";

const TEXTAREA_CLASS = "min-h-16 w-full resize-none rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-pretty text-g-body text-g-ink placeholder:text-g-ink-3 focus:border-g-ink focus:shadow-g-focus focus:outline-none";

export function PitchCardFields({ form, onChange }: { form: PitchCardForm; onChange(patch: Partial<PitchCardForm>): void }) {
  const baseId = useId();
  const id = (name: string) => `${baseId}-${name}`;
  return (
    <div className="grid gap-4">
      <GoalField label="Target role" htmlFor={id("targetRole")} help="The one role this card is for.">
        <GoalTextInput id={id("targetRole")} value={form.targetRole} maxLength={PITCH_CARD_LIMITS.targetRole}
          placeholder="e.g. Senior Backend Engineer" onChange={event => onChange({ targetRole: event.target.value })} />
      </GoalField>
      <GoalField label="Skills" htmlFor={id("skills")} help="Separate skills with commas.">
        <GoalTextInput id={id("skills")} value={form.skills} placeholder="e.g. TypeScript, Go, distributed systems"
          onChange={event => onChange({ skills: event.target.value })} />
      </GoalField>
      <GoalField label="Current company" htmlFor={id("currentCompany")}>
        <GoalTextInput id={id("currentCompany")} value={form.currentCompany} maxLength={PITCH_CARD_LIMITS.currentCompany}
          placeholder="Leave blank if you'd rather not say" onChange={event => onChange({ currentCompany: event.target.value })} />
      </GoalField>
      <GoalField label="Target roles" htmlFor={id("targetRoles")} help="Roles you are open to, separated by commas.">
        <GoalTextInput id={id("targetRoles")} value={form.targetRoles} placeholder="e.g. Senior Backend Engineer, Staff Engineer"
          onChange={event => onChange({ targetRoles: event.target.value })} />
      </GoalField>
      <div className="grid gap-4 gdesk:grid-cols-2">
        <GoalField label="Location" htmlFor={id("location")}>
          <GoalTextInput id={id("location")} value={form.location} maxLength={PITCH_CARD_LIMITS.location}
            placeholder="e.g. Bengaluru, or Remote" onChange={event => onChange({ location: event.target.value })} />
        </GoalField>
        <GoalField label="Notice period (days)" htmlFor={id("noticePeriod")} help="0 means immediate. Leave blank if not stated.">
          <GoalTextInput id={id("noticePeriod")} type="number" inputMode="numeric" min={0} max={PITCH_CARD_LIMITS.noticePeriodDays} step={1}
            value={form.noticePeriod} placeholder="e.g. 30" onChange={event => onChange({ noticePeriod: event.target.value })} />
        </GoalField>
      </div>
      {PITCH_CARD_SLOTS.map(slot => {
        const fieldId = id(slot.key);
        return (
          <GoalField key={slot.key} label={slot.label} htmlFor={fieldId} help={slot.help}>
            <textarea id={fieldId} value={form[slot.key]} rows={2} maxLength={PITCH_CARD_LIMITS.briefSlot}
              onChange={event => onChange({ [slot.key]: event.target.value } as Partial<PitchCardForm>)}
              className={TEXTAREA_CLASS} />
          </GoalField>
        );
      })}
    </div>
  );
}
