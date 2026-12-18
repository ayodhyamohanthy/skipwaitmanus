// REFER-honest-vouch (D-511): the accept step's honest answer to the employer form's "How do you know this
// person?". Two native radios in a named group, neither preselected or inferred, so keyboard and screen-reader
// users get the same explicit choice. The parent owns the value: a new acceptance starts it at null, a retry keeps it.
import { REFERRAL_PACKET_ENABLED } from "@shared/referralPacket";
import { REFERRAL_VOUCH_BASES, VOUCH_QUESTION, vouchLabel, type VouchBasis } from "@shared/referralVouch";

/** Promise only what works today (D-153): the packet that shows the answer is behind its own switch. */
export function vouchHint(packetOn: boolean = REFERRAL_PACKET_ENABLED): string {
  return packetOn
    ? "Either answer is fine. It fills this question in your referral details; the job seeker and your colleagues never see it."
    : "Either answer is fine. It’s saved privately with your acceptance; the job seeker and your colleagues never see it.";
}

/** The Accept button's reason while no answer is chosen. */
export const VOUCH_CHOICE_REQUIRED = "Choose how you know this person first";

type Props = { name: string; value: VouchBasis | null; onChange: (next: VouchBasis) => void; className?: string };

export function VouchChoice({ name, value, onChange, className }: Props) {
  const hintId = `${name}-hint`;
  return (
    <fieldset className={className ?? "mt-3"} aria-describedby={hintId}>
      <legend className="text-g-label text-g-ink">{VOUCH_QUESTION}</legend>
      <p id={hintId} className="mt-1 text-pretty text-g-meta text-g-ink-2">{vouchHint()}</p>
      <div className="mt-1">
        {REFERRAL_VOUCH_BASES.map(basis => (
          <label key={basis} className="flex min-h-11 items-center gap-3 text-g-meta text-g-ink">
            <input type="radio" name={name} value={basis} checked={value === basis} onChange={() => onChange(basis)} className="size-4 shrink-0 accent-g-ink" />
            {vouchLabel(basis)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
