import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { useAuth } from "@/_core/auth";
import { ADMIN_ACCESS_MESSAGE, AdminAccessError, adminKeys } from "@/components/admin/adminApi";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalErrorState } from "@/components/goal/GoalStates";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { usePersistFn } from "@/hooks/usePersistFn";
import type { UnmatchedWorkDomain } from "@shared/companies";
import { OpsNote, OpsPanel } from "./goalOpsParts";
import { attachCompanyDomain, loadUnmatchedCompanyDomains } from "./unmatchedCompanyDomainsApi";

const TITLE = "Unmatched work domains";

/** A suggested parent domain is a reason to investigate, never proof of employment. */
export function UnmatchedCompanyDomains() {
  const { isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const report = useQuery({
    queryKey: [...adminKeys.companies, "unmatched-domains", userId],
    enabled: isSignedIn && online,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => loadUnmatchedCompanyDomains(fetchToken, signal),
  });
  const submitting = useRef(false);
  const attachment = useMutation({
    // Never pause a write for automatic submission when the network returns.
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: (row: UnmatchedWorkDomain) => attachCompanyDomain(fetchToken, row),
    onSuccess: () => report.refetch(),
    onSettled: () => { submitting.current = false; },
  });
  if (!isSignedIn || report.data === null) return null;

  const attach = (row: UnmatchedWorkDomain) => {
    if (!online || submitting.current || report.isFetching || !row.suggestedCompany) return;
    submitting.current = true;
    attachment.mutate(row);
  };
  const reload = () => {
    attachment.reset();
    void report.refetch();
  };
  const denied = report.error instanceof AdminAccessError || attachment.error instanceof AdminAccessError;
  const error = attachment.error ?? report.error;
  const secondary = report.data?.secondaryDomainReferrers;

  return (
    <div role="region" aria-label={TITLE} className="mt-5">
      <OpsPanel title={TITLE}>
        {denied ? (
          <p role="alert" className="mt-3 text-g-meta text-g-ink">{ADMIN_ACCESS_MESSAGE}</p>
        ) : !online || report.isPaused ? (
          <p role="status" className="mt-3 text-g-meta text-g-ink-2">You’re offline. Reconnect to review work domains.</p>
        ) : (
          <>
            <p role="status" className="mt-3 text-g-label text-g-ink [overflow-wrap:anywhere]">{attachment.data}</p>
            {error ? (
              <GoalErrorState title={error.message} retry={{ label: "Reload domains", onClick: reload }} />
            ) : !report.data || report.isFetching ? (
              <p role="status" className="text-g-meta text-g-ink-2">Loading work domains…</p>
            ) : (
              <>
                {secondary !== undefined ? (
                  <p className="text-g-meta text-g-ink-2">
                    <GoalNum>{secondary}</GoalNum> verified {secondary === 1 ? "referrer" : "referrers"} on listed secondary domains. This count doesn’t show how many missed a request.
                  </p>
                ) : null}
                {report.data.domains.length ? (
                  <>
                    <p className="mt-2 max-w-2xl text-g-meta text-g-ink-2">
                      Check that the company uses this exact domain for employees. Alumni and contractors may share a parent domain. Attaching it can give verified referrers access to the company’s requests.
                    </p>
                    <ul className="mt-4 divide-y divide-g-hairline border-y border-g-hairline">
                      {report.data.domains.map(row => {
                        const { domain, verifiedReferrers, firstVerifiedAt, suggestedCompany } = row;
                        return (
                          <li key={domain} className="grid min-w-0 items-center gap-3 py-4 [overflow-wrap:anywhere] gdesk:grid-cols-[minmax(0,1fr)_minmax(0,40%)]">
                            <div className="min-w-0">
                              <h3 className="text-g-label text-g-ink">{domain}</h3>
                              <p className="mt-1 text-g-meta text-g-ink-2">
                                <GoalNum>{verifiedReferrers}</GoalNum> verified {verifiedReferrers === 1 ? "referrer" : "referrers"} · First verified <time dateTime={firstVerifiedAt}><GoalNum>{firstVerifiedAt.slice(0, 10)}</GoalNum></time> UTC
                              </p>
                              <p className="mt-2 text-g-meta text-g-ink">
                                {suggestedCompany ? `Possible match: ${suggestedCompany.name} via ${suggestedCompany.matchedDomain}. Primary domain: ${suggestedCompany.primaryDomain}.` : "No company suggested."}
                              </p>
                            </div>
                            {suggestedCompany ? (
                              <GoalButton
                                variant="outline"
                                className="h-auto min-h-10 max-w-full whitespace-normal py-2 max-gdesk:h-auto max-gdesk:min-h-11 gdesk:justify-self-end"
                                busy={attachment.isPending && attachment.variables.domain === domain}
                                busyLabel="Attaching…"
                                disabledReason={attachment.isPending ? "Finish attaching the current domain first." : undefined}
                                onClick={() => attach(row)}
                              >
                                <span className="min-w-0">Attach {domain} to {suggestedCompany.name}</span>
                              </GoalButton>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  </>
                ) : <OpsNote>No unmatched work domains.</OpsNote>}
                <GoalButton className="mt-2" flush disabledReason={attachment.isPending ? "A domain is being attached." : undefined} onClick={reload}>Reload domains</GoalButton>
              </>
            )}
          </>
        )}
      </OpsPanel>
    </div>
  );
}
