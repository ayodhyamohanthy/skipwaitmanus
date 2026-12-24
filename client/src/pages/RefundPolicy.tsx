import { POLICY_UPDATED_AT } from "@shared/policyUpdated";
import { Link } from "wouter";
import { ReceiptText } from "lucide-react";
import { PolicyPageShell, PolicySection, SUPPORT_EMAIL } from "@/components/PolicyPageShell";
import { BUSINESS } from "@/lib/business";
import { CREDIT_RULE, EXTRA_REFERRALS_SALE_LINE, LEGACY_PACKS_PAUSED_LINE, PLANS_ON_SALE_LINE } from "@shared/moneyCopy";
import { EXTRA_REFERRAL_PRICE_LINES, PLAN_PRICE_LINES, VOLUME_DISCOUNT_LINE } from "@shared/policyPrices";

/**
 * /refunds — Refunds & cancellation.
 *
 * Mirrors the real billing behaviour: the canonical credit rule (CREDIT_RULE
 * in @shared/moneyCopy - a credit is used only when a verified employee can
 * see the request, returned once on withdraw-before-pickup or unclaimed
 * expiry, spent once picked up even on a pass), what is actually on sale and
 * at what price (@shared/policyPrices, read from the frozen price books),
 * end-of-term subscription cancellation (Chargebee `cancel_option=end_of_term`),
 * and administrator-reviewed refunds that revoke the unused referrals from the
 * refunded payment without ever taking a balance negative.
 */
export default function RefundPolicy() {
  return <PolicyPageShell
    screen="refund-policy"
    icon={ReceiptText}
    eyebrow="Refunds & cancellation"
    title="You only pay for what actually happened."
    intro="A referral is used only when a verified employee can see your request, never before. Subscriptions stop at the end of the cycle you already paid for. When something goes wrong with a payment, a person reviews it."
    updated={POLICY_UPDATED_AT.refunds}
    footnote="Statutory consumer rights in your country apply in addition to this policy and are not limited by it."
  >
    <PolicySection number="01" title="How a credit is used">
      <ul>
        <li>{CREDIT_RULE}</li>
        <li>Once a Referrer <strong>picks your request up</strong>, the credit stays spent - whether they accept or pass: that employee invested time reviewing your request, and after a pass your request stays open for other employees at the company. Acceptance is an introduction; it does not guarantee an interview or an offer, and no refund is due for a hiring outcome.</li>
        <li>Free monthly referrals reset each month and do not carry over. Purchased referrals never expire.</li>
        <li><strong>Delivery.</strong> skipwait.me is a digital service: there is no physical shipping. Purchased referrals appear in your account <strong>immediately after the payment provider confirms payment</strong>; plan allowances activate on the first paid invoice. If referrals do not appear, section 06 explains the automatic re-check.</li>
      </ul>
    </PolicySection>

    <PolicySection number="02" title="What is on sale and what it costs">
      <p>{PLANS_ON_SALE_LINE} {EXTRA_REFERRALS_SALE_LINE}</p>
      <ul>
        {PLAN_PRICE_LINES.map(line => <li key={line.label}><strong>{line.label}:</strong> {line.detail}.</li>)}
        <li><strong>Extra referrals</strong>, priced by the level of the role they are used on: {EXTRA_REFERRAL_PRICE_LINES.join("; ")}. {VOLUME_DISCOUNT_LINE}</li>
        <li>Prices are monthly and shown before checkout: INR in India through Razorpay, USD elsewhere through PayPal, both on a hosted Chargebee checkout. We are not GST-registered and charge no GST. {LEGACY_PACKS_PAUSED_LINE}</li>
      </ul>
    </PolicySection>

    <PolicySection number="03" title="One-off referral purchases">
      <p>Purchased referrals are added only after the payment provider confirms payment. Unused purchased credits <strong>can be refunded on request within 14 days</strong> of purchase, less any credits already consumed by accepted referrals. Contact <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-black">{SUPPORT_EMAIL}</a> from your account email with the payment reference shown on your receipt.</p>
    </PolicySection>

    <PolicySection number="04" title="Paid plans">
      <ul>
        <li>If you have an active paid plan, it renews at the end of the term you chose until cancelled. You can <strong>cancel renewal at any time from Plans</strong>; paid access and the plan allowance stay active <strong>until the end of the current billing cycle</strong>, and no further charges are made. Extra referrals come with the plan that covers their level, not as one-off packs.</li>
        <li>We do not pro-rate partially used months. If you were charged after cancelling, or charged twice, tell us and the duplicate charge is refunded in full.</li>
        <li>Prices are shown before checkout in INR (Razorpay) or USD (PayPal) via Chargebee, including applicable taxes where the provider collects them.</li>
      </ul>
    </PolicySection>

    <PolicySection number="05" title="What a refund does to your referral balance">
      <ul>
        <li>When a refund for a payment is approved, the <strong>unused referrals from that payment are removed</strong> from your balance at the same time: the money comes back, and the referrals it bought go back with it.</li>
        <li>Referrals from that payment that were <strong>already used are not refunded</strong>. They are never deducted from your remaining balance to create a negative one - the case is flagged and <strong>reviewed by a skipwait.me administrator</strong>, who decides it with you.</li>
        <li>A referral already used on a request that a verified employee picked up stays used, whether that employee accepts or passes. Acceptance is an introduction, not a hiring outcome, so a hiring result is never grounds for a refund.</li>
      </ul>
    </PolicySection>

    <PolicySection number="06" title="Failed or unconfirmed payments">
      <p>If your bank shows a charge but referrals did not appear, the payment is held for administrator review rather than lost. When you return from checkout, <Link href="/plans" className="font-semibold text-black">Plans</Link> shows whether it was credited or needs review. If it stays unresolved, email us with the payment reference. Duplicate or unfulfillable charges are refunded to the original payment method.</p>
    </PolicySection>

    <PolicySection number="07" title="How refunds are processed">
      <ul>
        <li>Refunds are approved by a skipwait.me administrator and recorded in an auditable log; the matching unused referrals are removed from your balance at the same time.</li>
        <li>Refunds go back to the original payment method. Provider processing usually takes <strong>5–10 business days</strong> after approval.</li>
        <li>We may decline refunds for referrals obtained or used in breach of the <Link href="/terms" className="font-semibold text-black">Terms of Service</Link>.</li>
      </ul>
    </PolicySection>

    <PolicySection number="08" title="Refund timeline at a glance">
      <ul>
        <li>Refund requests for unused purchased referrals: <strong>within 14 days of purchase</strong>.</li>
        <li>We reply to every refund or cancellation request <strong>within 2 business days</strong>.</li>
        <li>Approved refunds reach the original payment method <strong>within 5–10 business days</strong>.</li>
        <li>Subscription cancellations take effect at the end of the current billing cycle. See the <Link href="/cancellations" className="font-semibold text-black">Cancellation policy</Link>.</li>
      </ul>
    </PolicySection>

    <PolicySection number="09" title="Referrers">
      <p>Reviewing, accepting, and declining referral requests is free for Referrers. No Referrer credits are ever charged for a decision, including when another employee accepts the same request first.</p>
    </PolicySection>

    <PolicySection number="10" title="Contact">
      <p>{BUSINESS.brand} is operated by {BUSINESS.operator}, {BUSINESS.address}. Phone <a href={BUSINESS.phoneHref} className="font-semibold text-black">{BUSINESS.phone}</a> ({BUSINESS.hours}). Refund and cancellation requests: <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-black">{SUPPORT_EMAIL}</a>.</p>
    </PolicySection>
  </PolicyPageShell>;
}
