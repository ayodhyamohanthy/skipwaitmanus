// KEYWORD-demand-admin-ranking (D-1700000): the D-064 wish-demand ranking on /admin/flow-health.
// Companies where signed-in people asked to be referred while no verified employee has joined yet:
// GET /api/admin/company-referral-demand, ranked by distinct seekers. Aggregate slug, count and dates
// only — no person, email, user id or request text. Loading, empty, unavailable/retry states are honest.
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNum } from "@/components/goal/GoalNum";
import { usePersistFn } from "@/hooks/usePersistFn";
import { loadCompanyReferralDemand } from "./adminOpsApi";
import { OpsNote, OpsPanel, number } from "./goalOpsParts";

export const COMPANY_REFERRAL_DEMAND_TITLE = "Companies people asked to be referred at — no verified employee yet";
export const COMPANY_REFERRAL_DEMAND_KEY = ["admin-company-referral-demand"] as const;

const utc = (value: string) => `${value.slice(0, 16).replace("T", " ")} UTC`;

export function CompanyReferralDemandPanel({ className }: { className?: string }) {
  const { isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const report = useQuery({
    queryKey: [...COMPANY_REFERRAL_DEMAND_KEY, userId],
    enabled: Boolean(isSignedIn && userId),
    retry: false,
    queryFn: () => loadCompanyReferralDemand(fetchToken),
  });
  if (!isSignedIn) return null;

  const companies = report.data?.companies;
  return (
    <div role="region" aria-label={COMPANY_REFERRAL_DEMAND_TITLE} className={className}>
      <OpsPanel
        title={COMPANY_REFERRAL_DEMAND_TITLE}
        subtitle="Distinct signed-in people who asked to be referred at each company where no verified employee has joined yet, most first. Counts and dates only — no person, email or request text."
      >
        {report.isPending ? (
          <div role="status"><OpsNote>Loading company referral demand…</OpsNote></div>
        ) : report.isError || !companies ? (
          <div role="status">
            <OpsNote>Company referral demand is unavailable. Nothing is shown as zero.</OpsNote>
            <GoalButton variant="outline" className="mt-3" onClick={() => void report.refetch()}>Reload company referral demand</GoalButton>
          </div>
        ) : companies.length === 0 ? (
          <OpsNote>No one has asked to be referred at a company without a verified employee yet. Nothing here is estimated or filled in.</OpsNote>
        ) : (
          <>
            <ul aria-label="Companies where people asked to be referred" className="mt-4 divide-y divide-g-hairline">
              {companies.map(company => (
                <li key={company.companySlug} className="min-w-0 py-3">
                  <a className="inline-flex min-h-11 max-w-full items-center break-all text-g-meta text-g-ink underline underline-offset-4" href={`/explore/${company.companySlug}`}>{company.companySlug}</a>
                  <p className="mt-1 text-g-meta text-g-ink-2">
                    <GoalNum>{number(company.seekers)}</GoalNum> {company.seekers === 1 ? "person asked" : "people asked"}
                    {" · "}first asked <GoalNum>{utc(company.firstAskedAt)}</GoalNum>
                    {" · "}last asked <GoalNum>{utc(company.lastAskedAt)}</GoalNum>
                  </p>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-g-meta text-g-ink-3">Ranked by distinct people who asked. A count says how many want a referral there; it never names anyone or shows a request.</p>
            <p className="mt-1 text-g-meta text-g-ink-3">A company leaves this list when a verified employee joins.</p>
          </>
        )}
      </OpsPanel>
    </div>
  );
}
