import { PolicyPageShell, PolicySection } from "@/components/PolicyPageShell";
import { MONEY_SENTENCE } from "@shared/moneyCopy";

/**
 * /guidelines — Community guidelines.
 *
 * Kit v4 text verbatim (app/src/routes/guidelines.tsx) in the kit legal layout:
 * short version, six numbered sections as plain paragraphs, no intro paragraph.
 * Owner decision (Oct 9 2026): Guidelines takes the kit text and is published.
 * D-063: section 01 states what asking costs instead of calling referrals free.
 */
export default function Guidelines() {
  return <PolicyPageShell
    screen="guidelines"
    eyebrow="COMMUNITY GUIDELINES"
    title="Guidelines"
    description="How seekers and referrers treat each other on skipwait.me: no money between them, honest asks, respectful passes, zero tolerance for scams."
    updated="23 Dec 2026"
    summary={[
      "Never pay a referrer, and never ask a seeker for money.",
      "Ask for one specific role, honestly.",
      "Passing is always okay. Pressure is never okay.",
      "Report anything that feels off — it's confidential.",
    ]}
    sections={[
      { id: "01", label: "Referrers are never paid" },
      { id: "02", label: "For seekers" },
      { id: "03", label: "For referrers" },
      { id: "04", label: "Respect" },
      { id: "05", label: "Scams and impersonation" },
      { id: "06", label: "What happens if rules are broken" },
      { id: "07", label: "Good actors, and what standing gets you" },
    ]}
  >
    <PolicySection number="01" title="Referrers are never paid">
      <p>{MONEY_SENTENCE}</p>
      <p>No money, gifts, or favours — before or after. Seekers: if anyone asks for payment, report it. Referrers: a thank-you note is the only acceptable reward.</p>
    </PolicySection>

    <PolicySection number="02" title="For seekers">
      <p>Link the official job posting. Write a short, specific note. Be truthful about experience and work authorization.</p>
      <p>Don&apos;t send identical referral requests in bulk or follow up more than once if there&apos;s no reply.</p>
    </PolicySection>

    <PolicySection number="03" title="For referrers">
      <p>Refer only through your employer&apos;s official process and only people you&apos;re comfortable recommending.</p>
      <p>Don&apos;t promise outcomes, interview slots, or &apos;pushing&apos; a profile. Keep your verification current.</p>
    </PolicySection>

    <PolicySection number="04" title="Respect">
      <p>No harassment, discrimination, sexual content, or contacting people off-platform without their agreement.</p>
    </PolicySection>

    <PolicySection number="05" title="Scams and impersonation">
      <p>Fake jobs, requests for fees or ID documents, and pretending to work somewhere lead to immediate removal.</p>
    </PolicySection>

    <PolicySection number="06" title="What happens if rules are broken">
      <p><strong>Warning.</strong> The first time a rule is broken in a way that cost nobody their time, you are told which rule, what it was about, and what changes if it happens again.</p>
      <p><strong>Restriction.</strong> While a report is reviewed, the ability it concerns is paused (asking, or accepting), and nothing else on your account changes.</p>
      <p><strong>Suspension.</strong> A no-show reported against a call you confirmed suspends the account while it is reviewed, for up to 7 days. Two reports you filed that were overturned in 90 days suspend your own account, because a false report costs the other person their account until it is answered.</p>
      <p><strong>Permanent ban.</strong> An upheld no-show bans the account and blocks its email and mobile number from opening a new one. Scams, requests for money, and pretending to work somewhere are removed immediately.</p>
      <p><strong>Every decision is reviewed by a person</strong> and can be appealed within 14 days. The notice names the rule, what it was about and the date the decision is due, and carries a private, single-use appeal link that works even while the account is suspended. You get one answer by email.</p>
      <p>None of this is hidden: every rule that can cost you your account is on this page, in the same place as what raises your standing.</p>
    </PolicySection>

    <PolicySection number="07" title="Good actors, and what standing gets you">
      <p>Behaving well is recorded, not just tolerated.</p>
      <p><strong>What raises your standing:</strong> a referral that gets someone through to an interview; turning up to a call you confirmed; an honest pass. A pass costs you nothing: it carries no penalty, and never will, because a referral nobody can honestly give is worse than a clear no.</p>
      <p><strong>What it gets you:</strong> an earlier place in the referrer queue, and first look at new requests in your companies. It never buys a referral, an interview or a job, and it cannot be paid for.</p>
      <p><strong>What lowers it:</strong> not turning up to a call you confirmed, vouching for someone you cannot vouch for, claiming a company you have not worked at, and sending the same request in bulk. Each one has a consequence above, and the same act twice is worse than once.</p>
      <p>Standing is measured over your last 90 days, so it can recover: a bad week is not a life sentence, and a good month is visible.</p>
    </PolicySection>
  </PolicyPageShell>;
}
