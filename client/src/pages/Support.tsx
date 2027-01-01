import { Link } from "wouter";
import { ArrowRight, CreditCard, LifeBuoy, LockKeyhole, Mail, MailQuestion, UserRoundCheck } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { PolicyPageShell, PolicySection, SUPPORT_EMAIL } from "@/components/PolicyPageShell";
import { useAuth } from "@/_core/auth";
import { AppShell } from "@/components/AppShell";

/**
 * /support — Support & contact.
 *
 * One primary action (email support with a pre-filled subject) plus
 * self-serve routes to the in-product screens that already resolve the
 * most common questions, so the inbox only receives what a human must do.
 */
const selfServe: Array<{ icon: LucideIcon; title: string; body: string; href: string; cta: string }> = [
  // HELP-plan-carryover-truth: /premium confirms a payment with the provider only on the return from
  // checkout (?payment=pending); on a plain visit it shows the balance, so the card says exactly that
  // and the link is named after the page's own heading.
  { icon: CreditCard, title: "A payment didn’t add referrals", body: "Get more referral requests shows your balance, including referral requests from purchases. When you come back from checkout, it confirms that payment with the provider and shows whether it was added or needs a review.", href: "/premium", cta: "Get more referral requests" },
  { icon: MailQuestion, title: "Where is my referral request?", body: "My requests shows every request with its status history — sent, claimed, decided — and lets you withdraw while it is unclaimed.", href: "/requests", cta: "Open My requests" },
  { icon: UserRoundCheck, title: "My work email won’t verify", body: "Referrers verify with a one-time code sent to a company address. Personal domains are not accepted; you can re-send the code from Settings.", href: "/settings", cta: "Open Settings" },
  { icon: LockKeyhole, title: "Export or delete my data", body: "Settings gives you a copy of your personal data and lets you delete your account yourself, with what is deleted and kept spelled out at /account-deletion.", href: "/settings", cta: "Privacy controls" },
];

const mailto = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("skipwait.me support request")}&body=${encodeURIComponent("Account email:\nWhat happened:\nReference (Ref-, payment id, or link), if any:\n")}`;

/** The browser route owns authentication; the public entry remains safe to prerender. */
export function SupportRoute() {
  const { isLoaded, isSignedIn } = useAuth();
  return isLoaded && isSignedIn ? <AppShell><Support embedded /></AppShell> : <Support />;
}

export default function Support({ embedded = false }: { embedded?: boolean } = {}) {
  return <PolicyPageShell
    screen="support"
    embedded={embedded}
    icon={LifeBuoy}
    eyebrow="Support"
    title="Contact support."
    intro="Most questions are answered by a screen you already have access to."
    updated="December 18, 2026"
    status="published"
    footnote="We never ask for passwords, one-time codes, or card numbers by email. Anything asking for those is not from us."
  >
    <section aria-label="Contact support" className="rounded-2xl border border-[#e5e5e5] bg-white p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#f5f5f5] text-black"><Mail className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-black">Email support</h2>
          <p className="mt-1 text-sm leading-6 text-[#505050]">Write from the email on your account and include a reference (Ref-0007, a payment id, or the link you opened). We reply from <span className="font-semibold text-black">{SUPPORT_EMAIL}</span>.</p>
          <a href={mailto} className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#141414] px-5 py-3 text-sm font-bold text-white hover:bg-[#0000cc] sm:w-auto">Email {SUPPORT_EMAIL} <ArrowRight className="h-4 w-4" /></a>
        </div>
      </div>
    </section>

    <section aria-label="Solve it yourself" className="grid gap-3 sm:grid-cols-2">
      {selfServe.map(({ icon: Icon, title, body, href, cta }) => <article key={title} className="flex flex-col rounded-2xl border border-[#e5e5e5] bg-white p-5">
        <Icon className="h-5 w-5 text-black" />
        <h3 className="mt-4 text-base font-semibold text-black">{title}</h3>
        <p className="mt-2 flex-1 text-sm leading-6 text-[#505050]">{body}</p>
        <Link href={href} className="mt-4 inline-flex min-h-10 max-gdesk:min-h-11 items-center gap-1 text-sm font-bold text-black">{cta} <ArrowRight className="h-4 w-4" /></Link>
      </article>)}
    </section>

    <PolicySection number="01" title="What to include">
      <ul>
        <li><strong>Referral questions:</strong> the Ref- number from My requests or your inbox. Never paste a resume or another person’s details into an email.</li>
        <li><strong>Payment questions:</strong> the provider (Razorpay or PayPal), the amount, the date, and the receipt or transaction id. See the <Link href="/refunds" className="font-semibold text-black">Refunds & cancellation policy</Link> for what to expect.</li>
        <li><strong>Referrer verification:</strong> the company domain you tried and roughly when. Do not send the one-time code itself.</li>
      </ul>
    </PolicySection>

    <PolicySection number="02" title="Reporting misuse or a security concern">
      <p>If a request, message, or link looks fraudulent, or you believe someone accessed your account, email us with “Security” in the subject line.</p>
    </PolicySection>

    <PolicySection number="03" title="Status of an existing request">
      <p>Privacy requests (data export, deletion) show their current status in <Link href="/settings" className="font-semibold text-black">Settings</Link>. After checkout, <Link href="/premium" className="font-semibold text-black">Get more referral requests</Link> shows whether your payment was added or needs a review.</p>
    </PolicySection>
  </PolicyPageShell>;
}
