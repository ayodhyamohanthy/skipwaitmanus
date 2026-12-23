import { useRef, useState, type MouseEvent } from "react";
import { ArrowRight, CreditCard, ShieldCheck } from "lucide-react";
import { Link } from "wouter";
import { hostedSessionResponseSchema } from "@shared/billingAccount";
import { CREDIT_PACKS_ON_SALE } from "@shared/planCatalog";
import { planEntitlementsFor } from "@shared/planEntitlements";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD, FREE_REFERRALS_PER_MONTH } from "@shared/planFamily";
import { GoalButton } from "./goal/GoalButton";
import { GoalFieldError } from "./goal/GoalField";

// Accept one Chargebee site or the approved custom host, never credentials, ports or fragments.
const cardValidationPage = hostedSessionResponseSchema.refine(({ url }) =>
  url.length <= 2_048 && /^https:\/\/(?:billing\.skipwait\.me|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.chargebee\.com)(?:[/?][^#\s\\]*)?$/i.test(url),
);

export function CardValidationAction({ variant = "primary", getToken }: {
  variant?: "primary" | "outline";
  getToken?: () => Promise<string | null>;
}) {
  const opening = useRef(false);
  const [status, setStatus] = useState<"idle" | "opening" | "error">("idle");

  async function startValidation({ currentTarget: button }: MouseEvent<HTMLButtonElement>) {
    if (opening.current) return;
    opening.current = true;
    setStatus("opening");
    try {
      const token = getToken ? await getToken() : null;
      if (!button.isConnected) return;
      const response = await fetch("/api/chargebee/card-validation", {
        method: "POST", credentials: "include",
        ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
      });
      if (!response.ok) throw new Error("Card validation unavailable");
      const { url } = cardValidationPage.parse(await response.json());
      if (button.isConnected) window.location.assign(url);
    } catch {
      opening.current = false;
      if (button.isConnected) setStatus("error");
    }
  }

  const labelStyle = variant === "outline"
    ? "max-gdesk:px-1.5 max-gdesk:text-[12px] max-gdesk:leading-4 max-gdesk:[&>svg]:hidden"
    : "wrap-anywhere";
  const action = (
    <>
      <GoalButton
        variant={variant}
        leadingIcon={variant === "primary" ? ShieldCheck : undefined}
        busy={status === "opening"}
        busyLabel="Opening card validation…"
        onClick={startValidation}
        className={`h-auto max-gdesk:h-auto min-h-11 w-full py-2 whitespace-normal ${labelStyle} focus-visible:shadow-g-focus`}
      >
        Validate your card
      </GoalButton>
      {status === "error" && (
        <GoalFieldError role="alert">
          Card validation is unavailable right now. Nothing has been charged.
        </GoalFieldError>
      )}
    </>
  );
  return variant === "outline" ? <div className="grid gap-2">{action}</div> : action;
}

export type SeekerCredits = {
  plan: string;
  monthlyAllowance: number;
  monthlyCreditsRemaining: number;
  purchasedCreditsRemaining: number;
  totalAvailable: number;
  cycleKey: string;
  subscriptionStatus: string | null;
  subscriptionCurrentTermEnd: string | null;
  /** D-079: set by the server; absent on older payloads reads as unlocked. */
  cardValidated?: boolean;
  freeCreditsLocked?: boolean;
};

export function isFreeCardLocked(summary: Pick<SeekerCredits, "plan" | "freeCreditsLocked" | "cardValidated">) {
  return summary.plan === "free" && summary.freeCreditsLocked === true && summary.cardValidated === false;
}

/**
 * Unified credit meter for the job-seeker surfaces.
 *
 * Shows the monthly allowance progress (3/month on the free plan, the plan's
 * credits on a catalog pass), the separate never-expiring purchased balance,
 * and the primary action: ask another referral while any credit remains,
 * otherwise buy a credit. Used by the request-success confirmation so the
 * "1 of 3 free credits used" context is always visible after a resume is
 * submitted.
 *
 * D-067: the plan name comes from the shared catalog (a retired Pro/Max or
 * unknown id reads as Free), and nothing here offers an upgrade: /plans sells
 * no plan until the D-046 passes go on sale.
 */
export function SeekerCreditsCard({
  credits,
  compact = false,
  cardValidationEnabled = FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD,
}: {
  credits: SeekerCredits;
  compact?: boolean;
  cardValidationEnabled?: boolean;
}) {
  const locked = cardValidationEnabled && isFreeCardLocked(credits);
  const used = Math.max(0, credits.monthlyAllowance - credits.monthlyCreditsRemaining);
  const entitlements = planEntitlementsFor(credits.plan);
  const isFreePlan = entitlements.plan === "free";
  const hasPurchased = credits.purchasedCreditsRemaining > 0;
  const outOfCredits = credits.totalAvailable <= 0;
  const renewText = credits.subscriptionCurrentTermEnd
    ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(credits.subscriptionCurrentTermEnd))
    : null;

  return (
    <section
      aria-label="Referral credits"
      className={`rounded-xl border border-[#e5e5e5] bg-[#f5f5f5] ${compact ? "p-3" : "p-4"}`}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-bold uppercase tracking-[.12em] text-black">
          {entitlements.planLabel} plan
          {hasPurchased ? <span className="ml-1 font-semibold text-[#505050]">+ pack credits</span> : null}
        </p>
        <p className="text-sm font-bold text-black" aria-live="polite">
          {credits.totalAvailable} left
        </p>
      </div>

      {locked ? (
        <p className="mt-3 text-sm leading-5 text-g-ink-2">
          Validate your card to unlock your {FREE_REFERRALS_PER_MONTH} free referrals this month. The card check is free and nothing is charged.
        </p>
      ) : (
        <>
          <div
            role="progressbar"
            aria-label={isFreePlan ? "Monthly free referral credits used" : "Monthly plan credits used"}
            aria-valuemin={0}
            aria-valuemax={credits.monthlyAllowance}
            aria-valuenow={used}
            className="mt-3 h-2 overflow-hidden rounded-full bg-[#f0f0f0]"
          >
            <span
              className={`block h-full rounded-full ${outOfCredits ? "bg-[#b45309]" : "bg-[#141414]"}`}
              style={{ width: `${credits.monthlyAllowance ? Math.min(100, (used / credits.monthlyAllowance) * 100) : 0}%` }}
            />
          </div>

          <p className="mt-3 text-sm leading-5 text-[#505050]">
            {used} of {credits.monthlyAllowance} {isFreePlan ? "free" : "plan"} credits used this month.
            {hasPurchased ? (
              <span className="block pt-1 text-[#505050]">
                {credits.purchasedCreditsRemaining} purchased credit{credits.purchasedCreditsRemaining === 1 ? "" : "s"} — these never expire.
              </span>
            ) : null}
            {!isFreePlan && renewText ? (
              <span className="block pt-1 text-[#505050]">Plan renews {renewText}.</span>
            ) : null}
          </p>
        </>
      )}

      <div className="mt-4 grid gap-2">
        {locked ? (
          <CardValidationAction />
        ) : outOfCredits ? (
          CREDIT_PACKS_ON_SALE ? <Link href="/premium?role=job_seeker"
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#141414] px-4 py-3 text-sm font-semibold text-white"
          >
            <CreditCard className="h-4 w-4" /> Add a credit for $1 <ArrowRight className="h-4 w-4" />
          </Link> : null
        ) : (
          <Link
            href="/start"
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#141414] px-4 py-3 text-sm font-semibold text-white"
          >
            Ask another referral <ArrowRight className="h-4 w-4" />
          </Link>
        )}
      </div>
    </section>
  );
}
