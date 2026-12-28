// D-429 (3) / packet B1: a request that is waiting for its first verified employee offers the seeker the
// same private invite link My referrals shows. The rules, the one-time seven-day link and its weekly cap are
// AskInviteSheet's; this only adds the sent screen's own line and decides when the offer applies. A request
// that already reached employees gets no offer (there is someone to decide), and with BYOR_LINK off nothing
// renders and nothing is requested. D-1450 adds the server's own company-coverage invitation beside it.
import { Suspense, lazy } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { AskInviteSheet } from "@/components/requests/AskInviteSheet";
import { usePersistFn } from "@/hooks/usePersistFn";
import { BYOR_LINK } from "@/lib/flags";
import { SUPPLY_REWARD_RULES } from "@shared/supplyReward";
import type { AskSentView } from "./AskDrawer";

const CoverageInviteSheet = lazy(() => import("@/components/requests/CoverageInviteSheet").then(module => ({ default: module.CoverageInviteSheet })));

export function SentInviteOffer({ sent }: { sent: AskSentView }) {
  const { getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const queryClient = useQueryClient();
  if (!BYOR_LINK || !sent.waitingForCoverage) return null;
  const coverageInviteCode = sent.coverageInviteCode?.trim() || undefined;
  const coverageCompanyDomain = sent.companyDomain?.trim() || sent.company;
  return (
    <div data-testid="sent-invite-offer" className="mt-4 grid gap-1 border-t border-g-hairline pt-4">
      <p className="text-pretty text-g-body text-g-ink">Know someone at this company? Send them your private link.</p>
      <p className="text-pretty text-g-meta text-g-ink-2">They sign in with a verified work email at {sent.company}. Your name and files stay hidden until they accept.</p>
      <AskInviteSheet
        requestId={sent.requestId}
        companyName={sent.company}
        roleTitle={sent.roleTitle}
        waitingForInvite
        getToken={fetchToken}
        onChanged={() => queryClient.invalidateQueries({ queryKey: ["requests", "mine"] })}
      />
      {coverageInviteCode ? (
        <div data-testid="sent-coverage-invite-offer" className="mt-3 grid gap-1 border-t border-g-hairline pt-3">
          <p className="text-pretty text-g-body text-g-ink">Or invite a colleague at {sent.company}.</p>
          <p className="text-pretty text-g-meta text-g-ink-2">The personal link above works once for someone you know. A company invitation reaches any verified employee at {sent.company} and earns {SUPPLY_REWARD_RULES.requestsPerCompany} extra referral requests once they make their first decision (once per company, up to {SUPPLY_REWARD_RULES.monthlyCompaniesCap} companies a month; valid {SUPPLY_REWARD_RULES.expiryDays} days, non-refundable; no cash value; employees choose whether to help).</p>
          <Suspense fallback={null}><CoverageInviteSheet companyName={sent.company} companyDomain={coverageCompanyDomain} coverageInviteCode={coverageInviteCode} /></Suspense>
        </div>
      ) : null}
    </div>
  );
}
