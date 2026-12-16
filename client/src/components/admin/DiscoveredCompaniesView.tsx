import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalStatus } from "@/components/goal/GoalStatus";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { usePersistFn } from "@/hooks/usePersistFn";
import { adminCompanyListResponseSchema, DISCOVERED_REQUEST_ENABLED } from "@shared/companies";
import { ADMIN_ACCESS_MESSAGE, AdminAccessError, adminRequest, adminRetry } from "./adminApi";

const DISCOVERED_KEY = ["admin", "companies", "discovered"] as const;
const LOAD_FAILED = "We could not load discovered companies.";

/** No mount or read while admission is dark, including on the existing admin overview. */
export function DiscoveredCompaniesView() {
  return DISCOVERED_REQUEST_ENABLED ? <EnabledDiscoveredCompaniesView /> : null;
}

function EnabledDiscoveredCompaniesView() {
  const { isSignedIn, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const list = useQuery({
    queryKey: DISCOVERED_KEY,
    enabled: Boolean(isSignedIn) && online,
    retry: adminRetry,
    queryFn: async () => (await adminRequest("/api/admin/companies/discovered", adminCompanyListResponseSchema, fetchToken, LOAD_FAILED)).companies,
  });
  const denied = !isSignedIn || list.error instanceof AdminAccessError;
  return (
    <section aria-labelledby="discovered-companies" className="mt-6 border-t border-g-hairline pt-5">
      <h2 id="discovered-companies" className="text-g-label text-g-ink">Discovered companies</h2>
      <p className="mt-1 text-g-meta text-g-ink-2">Most recent <GoalNum>100</GoalNum> companies added from Wikidata when a referral request was sent, newest first.</p>
      <p className="mt-1 text-g-meta text-g-ink-3">A directory listing does not mean employer approval or that a referrer is available.</p>
      {denied ? <p role="alert" className="mt-3 text-g-meta text-g-ink-2">{ADMIN_ACCESS_MESSAGE}</p>
        : !online ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">You're offline. Reconnect to load discovered companies.</p>
          : list.isPending ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">Loading discovered companies…</p>
            : list.error ? <div className="mt-3">
              <p role="alert" className="text-g-meta text-g-ink-2">{list.error.message || LOAD_FAILED}</p>
              <GoalButton variant="ghost" flush onClick={() => { void list.refetch(); }}>Try again</GoalButton>
            </div>
              : list.data?.length ? <ul aria-label="Discovered companies" className="mt-4 border border-g-hairline bg-g-surface">
                {list.data.map(company => (
                  <li key={company.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-g-hairline px-4 py-3 [content-visibility:auto] [contain-intrinsic-size:auto_80px] last:border-b-0">
                    <div className="min-w-0 flex-1">
                      {company.status === "listed"
                        ? <a href={`/explore/${company.slug}`} className="inline-flex min-h-11 items-center break-words text-g-label text-g-ink underline underline-offset-[3px]">{company.name}</a>
                        : <p className="py-3 break-words text-g-label text-g-ink">{company.name}</p>}
                      <p className="break-all text-g-meta text-g-ink-2">{company.domains.join(" · ")}</p>
                    </div>
                    <GoalStatus status={company.status === "listed" ? "queue_new" : "withdrawn"} label={company.status === "listed" ? "Listed" : "Hidden"} className="pt-3" />
                  </li>
                ))}
              </ul>
                : <p className="mt-3 text-g-meta text-g-ink-2">No discovered companies yet.</p>}
      {!denied ? <a href="/admin/activity" className="mt-3 inline-flex min-h-11 items-center text-g-meta text-g-ink underline underline-offset-[3px]">Open the activity log</a> : null}
    </section>
  );
}
