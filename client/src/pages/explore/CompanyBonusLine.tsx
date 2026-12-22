import { useQuery } from "@tanstack/react-query";
import { GoalNum } from "@/components/goal/GoalNum";
import { ReportBonusFigure } from "@/components/bonus/ReportBonusFigure";
import { BONUS_PAGES } from "@/lib/flags";
import { formatDay } from "@/lib/displayPrefs";
import { trackClarityEvent } from "@/lib/clarity";
import { REFERRAL_BONUS_HONESTY } from "@shared/moneyCopy";
import { bonusListResponseSchema, formatBonus, isFresh, sourceHostAllowed } from "@shared/referralBonus";
import type { PublicCompany } from "@shared/companies";

// D-374: an optional employer fact, never an invitation or another primary action.
export function CompanyBonusLine({ company, signedIn }: { company: PublicCompany; signedIn: boolean }) {
  const { data, isError } = useQuery({
    queryKey: ["company-bonuses"],
    queryFn: async () => {
      const response = await fetch("/api/company-bonuses", { credentials: "same-origin" });
      if (!response.ok) throw new Error("Referral programme information is unavailable");
      return bonusListResponseSchema.parse(await response.json());
    },
    enabled: BONUS_PAGES,
    staleTime: 300_000,
    retry: false,
  });
  const bonus = data?.bonuses.find(item => item.company.slug === company.slug)?.bonus;
  // Recheck freshness on the cached read too. A failed refresh must not keep an old figure visible.
  if (!BONUS_PAGES || isError || !bonus || !isFresh(bonus.checkedAt) || !sourceHostAllowed(bonus.sourceUrl, company.domains)) return null;

  return (
    <div aria-label="Employer referral programme" className="mt-3 space-y-1 text-g-meta text-g-ink-2">
      <p className="text-pretty">
        {company.name}&apos;s own referral programme: <GoalNum>{formatBonus(bonus)}</GoalNum>
        {bonus.scopeNote ? ` (${bonus.scopeNote})` : null}
        {" · source "}<a href={bonus.sourceUrl} className="break-all underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink" rel="noopener noreferrer">{bonus.sourceHost}</a>
        {" · checked "}<GoalNum>{formatDay(bonus.checkedAt, { year: true }, { dateFormat: "dmy", timeZone: "UTC" })}</GoalNum>
      </p>
      <p className="text-pretty">{REFERRAL_BONUS_HONESTY}</p>
      <ReportBonusFigure key={company.slug} slug={company.slug} companyName={company.name} signedIn={signedIn} onOpen={() => trackClarityEvent("company_bonus_report_opened")} />
    </div>
  );
}
