import { POLICY_UPDATED_AT } from "@shared/policyUpdated";
import { Link } from "wouter";
import { CircleSlash } from "lucide-react";
import { EXTRA_REFERRALS_SALE_LINE, LEGACY_PACKS_PAUSED_LINE, PLANS_ON_SALE_LINE } from "@shared/moneyCopy";
import { EXTRA_REFERRAL_PRICE_LINES, PLAN_PRICE_LINES, VOLUME_DISCOUNT_LINE } from "@shared/policyPrices";
import { PolicyPageShell, PolicySection, SUPPORT_EMAIL } from "@/components/PolicyPageShell";
import { BUSINESS } from "@/lib/business";

/**
 * /cancellations — Cancellation policy (its own URL for the Razorpay
 * "Cancellation" field). Describes conditional balance returns and preserves
 * existing end-of-term cancellation and 14-day purchase refund rights.
 */
export default function CancellationPolicy() {
  return <PolicyPageShell
    screen="cancellation-policy"
    icon={CircleSlash}
    eyebrow="Cancellation policy"
    title="Understand your cancellation options."
    intro="When you can withdraw a referral request, stop a plan renewal, or request a refund for unused referrals."
    updated={POLICY_UPDATED_AT.cancellations}
    footnote="Statutory consumer rights in your country apply in addition to this policy and are not limited by it."
  >
    <PolicySection number="01" title="Cancelling a referral request">
      <ul>
        <li>You can cancel (withdraw) a referral request from <Link href="/requests" className="font-semibold text-black">My requests</Link> <strong>at any time before a verified employee claims it</strong>.</li>
        <li>If your request has used referral balance, withdrawal before pickup returns it once, only if its original balance or allowance is still valid and has room for the return. A free monthly referral from a month that has already ended cannot be returned. A request that has not used any balance has nothing to return.</li>
        <li>You cannot withdraw while a verified employee holds the request. After a claimed request is declined, the request reopens to other employees at the company. If a claimed request reopens after an employee declines, you can withdraw it, but the referral stays used.</li>
      </ul>
    </PolicySection>

    <PolicySection number="02" title="Cancelling a paid plan">
      <p>{PLANS_ON_SALE_LINE} These cancellation rights apply to every plan, including an existing renewing one.</p>
      <ul>
        {PLAN_PRICE_LINES.map(line => <li key={line.label}><strong>{line.label}:</strong> {line.detail}.</li>)}
        <li>Cancel renewal <strong>at any time</strong> from <Link href="/plans" className="font-semibold text-black">Plans</Link>, or email <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-black">{SUPPORT_EMAIL}</a> from your account email.</li>
        <li>The cancellation takes effect at the <strong>end of the current billing cycle</strong>. Your plan and its allowance stay active until then and <strong>no further charges are made</strong>.</li>
        <li>Partly used months are not pro-rated. If you are charged after cancelling, that charge is <strong>refunded in full</strong>.</li>
      </ul>
    </PolicySection>

    <PolicySection number="03" title="Cancelling extra referrals">
      <p>{EXTRA_REFERRALS_SALE_LINE} One referral, priced by the level of the role it is used on: {EXTRA_REFERRAL_PRICE_LINES.join("; ")}. {VOLUME_DISCOUNT_LINE}</p>
      <p>{LEGACY_PACKS_PAUSED_LINE} The rights below still apply to eligible existing purchases.</p>
      <ul>
        <li>You can cancel a one-off referral purchase and get a refund for <strong>unused purchased credits within 14 days</strong> of purchase. Credits already used on accepted referrals are not refundable, and unused ones from the refunded payment are removed from your balance when the refund is approved.</li>
        <li>To cancel, email <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-black">{SUPPORT_EMAIL}</a> from your account email with the payment reference from your receipt.</li>
      </ul>
    </PolicySection>

    <PolicySection number="04" title="Refund timeline">
      <ul>
        <li>We reply to cancellation and refund requests <strong>within 2 business days</strong>.</li>
        <li>Approved refunds are issued to the <strong>original payment method</strong> and usually reach you <strong>within 5–10 business days</strong>, depending on your bank or card provider.</li>
        <li>Full details are in the <Link href="/refunds" className="font-semibold text-black">Refunds policy</Link>.</li>
      </ul>
    </PolicySection>

    <PolicySection number="05" title="Contact">
      <p>{BUSINESS.brand} is operated by {BUSINESS.operator}{BUSINESS.address ? `, ${BUSINESS.address}` : `, ${BUSINESS.country}`}. Phone <a href={BUSINESS.phoneHref} className="font-semibold text-black">{BUSINESS.phone}</a> ({BUSINESS.hours}). Email <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-black">{SUPPORT_EMAIL}</a>.</p>
    </PolicySection>
  </PolicyPageShell>;
}
