import type { ReactNode } from "react";
import { Link } from "wouter";
import { companySeoLookupSchema, type CompanySeoDocument } from "@shared/companySeo";
import { deriveCompanyInitials } from "@shared/companies";
import { GoalAppShell } from "@/components/goal/GoalAppShell";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalEmptyState } from "@/components/goal/GoalStates";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { CompanyNotFoundError, isOpeningOnlyCompany, useCompany, type PublicCompany } from "@/lib/companyDirectory";
import { CompanySeoRequestError, useCompanySeo, useCompanySeoMetadata, useCompanySeoRetryWait } from "@/lib/companySeo";
import { CompanyPageSkeleton } from "./CompanyPageSkeleton";
import { CompanyPresence } from "./CompanyPresence";
import { possessive } from "./jobLinkPrefill";

export type DirectorySeoDocument = Exclude<CompanySeoDocument, { state: "not_found" }>;
interface Props {
  slug: string;
  renderPage(company: PublicCompany, document: DirectorySeoDocument | undefined, refetch: () => void): ReactNode;
}

export function CompanySeoDirectory(props: Props) {
  const lookup = companySeoLookupSchema.safeParse({ version: 1, kind: "directory", slug: props.slug });
  return lookup.success ? <DirectoryDoor key={props.slug} {...props} /> : <DirectoryProblem notFound />;
}

function DirectoryDoor({ slug, renderPage }: Props) {
  const query = useCompanySeo({ version: 1, kind: "directory", slug });
  const directory = useCompany(slug);
  const seoNotFound = query.document?.state === "not_found";
  const seoDocument = query.document && query.document.state !== "not_found" ? query.document : undefined;
  const directoryNotFound = directory.error instanceof CompanyNotFoundError;
  // D-536: an unlisted verified domain with a live opening has a factual opening-only company page at
  // /explore/:slug. The SEO directory correctly has no listing for it, so the company detail read is
  // what tells it apart from an unknown slug; listed companies are never this factual shape.
  const openingOnly = directory.data && isOpeningOnlyCompany(directory.data) && directory.data.slug === slug ? directory.data : undefined;
  useCompanySeoMetadata(seoDocument ?? (seoNotFound && !openingOnly ? query.document : undefined), `/explore/${encodeURIComponent(slug)}`);
  if (seoDocument && seoDocument.identity.kind === "directory") {
    // SEO carries no optional directory facts. Empty values mean not supplied, not inferred.
    const company: PublicCompany = {
      industry: "", location: "", functions: [], blurb: "", domains: [seoDocument.identity.domain],
      ...directory.data,
      slug, initials: directory.data?.initials ?? deriveCompanyInitials(seoDocument.name),
      name: seoDocument.name,
      referrerPresence: seoDocument.presence === "unknown" ? undefined : seoDocument.presence,
    };
    return renderPage(company, seoDocument, query.refetch);
  }
  if (openingOnly) return renderPage(openingOnly, undefined, query.refetch);
  if (seoNotFound || directoryNotFound) {
    // Wait for the company detail read before answering 404 to an SEO not_found, so an opening-only
    // page is not replaced by "This door doesn’t lead anywhere." while that read is still pending.
    if (seoNotFound && directory.isPending && !directory.isError) return <DirectoryProblem pending retry={query.refetch} error={query.error} />;
    return <DirectoryProblem notFound />;
  }
  return <DirectoryProblem pending={query.isPending} retry={query.refetch} error={query.error} />;
}

function DirectoryProblem({ notFound = false, pending = false, retry, error = null }: { notFound?: boolean; pending?: boolean; retry?: () => void; error?: Error | null }) {
  const online = useOnlineStatus();
  const retryWaiting = useCompanySeoRetryWait(error);
  if (!notFound && pending && online) return <GoalAppShell active="find" pageTitle="Find a referral"><CompanyPageSkeleton /></GoalAppShell>;
  return <GoalAppShell active="find" pageTitle="Find a referral">
    <div className="max-w-[696px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-6">
      <Link href="/explore" className="inline-flex min-h-11 items-center text-g-meta text-g-ink-2 underline">All companies</Link>
      {notFound ? <GoalEmptyState className="px-0" title="This door doesn’t lead anywhere." body="The company may have moved, or the link was mistyped." />
        : <div role="alert" className="mt-6">
          <h1 className="text-g-heading text-g-ink">We couldn’t confirm this company’s current jobs.</h1>
          <p className="mt-2 text-g-body text-g-ink-2">{online ? error instanceof CompanySeoRequestError ? error.message : "Try again or search for another company." : "You’re offline. Connect to check current jobs, or return to search."}</p>
          {retry ? <GoalButton variant="outline" className="mt-3" disabledReason={!online ? "Go online to try again" : retryWaiting ? "Wait for the server’s retry window before trying again" : undefined} onClick={retry}>Try again</GoalButton> : null}
        </div>}
    </div>
  </GoalAppShell>;
}

export function CompanySeoSourceState({ document, retry, showPresence = true }: { document: DirectorySeoDocument; retry: () => void; showPresence?: boolean }) {
  const online = useOnlineStatus();
  // COMPANY-seo-retry-rule (owner, 26 Dec 2026): whether a retry can succeed decides whether the retry is offered.
  // unsupported_source means the careers site is not one we read, so pressing the button again cannot change the
  // answer - it only repeats a check that is already known to fail. The copy says that instead, and the route to ask
  // for the company is the one action that can. read_failed and source_failing are transient and keep their retry.
  // EXPLORE-empty-source-copy (D-31750): an empty document with no source is a company we cannot read, not a
  // checked source that returned nothing. The server render already says so and no retry can change it.
  // COMPANY-seo-no-source-empty (D-24000): the same no-source state also offers the route to ask for the company.
  const reason = document.state === "unavailable" ? document.reason : undefined;
  const noSource = document.state === "empty" && document.sources.length === 0;
  // COMPANY-seo-dead-source / COMPANY-seo-refused-reason (owner, 30 Dec 2026): a board that no longer answers and a
  // board we declined on its terms both end the retry, for the same reason unsupported_source does - pressing it
  // repeats an answer that cannot change. Both keep the route to ask someone who works there.
  const noSourceState = reason === "unsupported_source" || reason === "source_dead" || reason === "source_refused" || noSource;
  const retryHelps = !noSourceState;
  const status = noSource
    ? `We can’t read ${possessive(document.name)} job list yet. Its jobs may be on its own careers site.`
    : document.state === "empty"
      ? "No listed jobs were found in the latest careers-source check."
      : reason === "unsupported_source"
        ? `We don’t read ${document.name}’s careers site yet, so we can’t say which jobs are open.`
        : reason === "source_dead"
          ? `${document.name}’s job board no longer answers, so we can’t list its open roles. That does not mean it has none.`
          : reason === "source_refused"
            ? `We don’t read ${document.name}’s job board: their site terms don’t allow it. You can still ask someone who works there.`
            : "We couldn’t check the careers sources. This does not mean there are no jobs.";
  return <section aria-label="Jobs from the company careers site" className="mt-6 border-t border-g-hairline pt-4">
    <h2 className="text-g-heading text-g-ink">Jobs at {document.name}</h2>
    {showPresence ? <CompanyPresence part="line" presence={document.presence} name={document.name} path={document.canonicalPath} /> : null}
    <p role="status" className="mt-3 text-g-body text-g-ink-2">{status}</p>
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
      {retryHelps ? <GoalButton variant="ghost" flush disabledReason={!online ? "Go online to check careers sources" : undefined} onClick={retry}>Retry careers check</GoalButton> : null}
      {noSourceState ? <Link href="/invite" className="inline-flex min-h-11 items-center text-g-meta text-g-ink-2 underline">Request this company</Link> : null}
      <a href={document.officialWebsite} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-g-meta text-g-ink-2 underline">Open {document.name}’s website<span className="sr-only"> (opens in a new tab)</span></a>
    </div>
    {/* CompanyJobs below renders both presence parts too, so the fallback asks for them once. */}
    {showPresence ? <CompanyPresence part="share" presence={document.presence} name={document.name} path={document.canonicalPath} /> : null}
  </section>;
}
