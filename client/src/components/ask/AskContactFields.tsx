// FIRSTVISIT-packet-contact (§2.8, D-019(e)): seeker-chosen contact details, shown only while the
// referral packet switch is on. Email defaults to the sign-in address; phone and LinkedIn are optional.
// Nothing here is persisted in drafts or session storage, and the server reveals saved values only to
// the accepting referrer's accepted view.
import { useId } from "react";
import { GoalField, GoalTextInput } from "@/components/goal";

export type AskContactState = {
  email: string;
  phone: string;
  linkedin: string;
  onEmailChange(value: string): void;
  onPhoneChange(value: string): void;
  onLinkedinChange(value: string): void;
  emailError: string;
  phoneError: string;
  linkedinError: string;
};

export function AskContactFields({ contact }: { contact: AskContactState }) {
  const emailId = useId();
  const phoneId = useId();
  const linkedinId = useId();
  return (
    <fieldset data-ask-send-field="contact" className="grid gap-2 border-t border-g-hairline pt-5">
      <legend className="text-g-label text-g-ink">Contact details (optional)</legend>
      <p className="-mt-1 mb-1 text-pretty text-g-meta text-g-ink-3">
        Shared only with the verified employee who accepts your request, so they can paste them into their employer’s referral form. They are never shown in your public request.
      </p>
      <GoalField label="Email" htmlFor={emailId} error={contact.emailError || undefined}>
        <GoalTextInput
          id={emailId}
          type="email"
          inputMode="email"
          autoCapitalize="none"
          autoComplete="email"
          spellCheck={false}
          placeholder="you@example.com"
          value={contact.email}
          invalid={Boolean(contact.emailError)}
          onChange={event => contact.onEmailChange(event.target.value)}
        />
      </GoalField>
      <GoalField label="Phone (optional)" htmlFor={phoneId} error={contact.phoneError || undefined}>
        <GoalTextInput
          id={phoneId}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="+91 98765 43210"
          value={contact.phone}
          invalid={Boolean(contact.phoneError)}
          onChange={event => contact.onPhoneChange(event.target.value)}
        />
      </GoalField>
      <GoalField label="LinkedIn (optional)" htmlFor={linkedinId} error={contact.linkedinError || undefined}>
        <GoalTextInput
          id={linkedinId}
          type="url"
          inputMode="url"
          autoCapitalize="none"
          autoComplete="url"
          spellCheck={false}
          placeholder="https://www.linkedin.com/in/you"
          value={contact.linkedin}
          invalid={Boolean(contact.linkedinError)}
          onChange={event => contact.onLinkedinChange(event.target.value)}
        />
      </GoalField>
    </fieldset>
  );
}
