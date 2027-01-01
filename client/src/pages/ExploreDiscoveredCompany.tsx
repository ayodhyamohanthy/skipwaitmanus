import { useEffect, useId, useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { COMPANY_SEO_ENABLED, companySeoLookupSchema } from "@shared/companySeo";
import type { CompanySeoDocument, CompanySeoJob, CompanySeoLookup } from "@shared/companySeo";
import { DISCOVERED_REQUEST_ENABLED } from "@shared/companies";
import { JOB_LEVEL_LABELS } from "@shared/jobLevel";
import { MONEY_SENTENCE } from "@shared/moneyCopy";
import { noReferrerYetExplainer, referrerPresenceLabel } from "@shared/referrerPresenceCopy";
import { GoalAppShell, GoalButton, GoalField, GoalJobTitleLink, GoalNextStep, GoalNum, GoalSearchInput, GoalSkeletonRows, useOnlineStatus } from "@/components/goal";
import { saveAskPrefill } from "@/lib/askPrefill";
import { CompanySeoRequestError, useCompanySeo, useCompanySeoMetadata, useCompanySeoRetryWait } from "@/lib/companySeo";
import { formatDay } from "@/lib/displayPrefs";
import { ReferrerVerifyLink } from "@/components/refer/ReferrerVerifyLink";
import NotFound from "./NotFound";
import { DiscoveredCompanyJobs } from "./explore/DiscoveredCompanyJobs";

const TEXT_LINK = "inline-flex min-h-11 items-center text-g-meta text-g-ink-2 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";
function levelLabel(value: number): string {
  const label = JOB_LEVEL_LABELS[value as keyof typeof JOB_LEVEL_LABELS];
  return label ?? String(value);
}
const SELECT_CLASS = "h-(--g-control-h) w-full min-w-0 rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink max-gdesk:h-12";
type IdentifiedDocument = Exclude<CompanySeoDocument, { state: "not_found" }>;
type WorldwideLookup = Extract<CompanySeoLookup, { kind: "worldwide" }>;

export default function ExploreDiscoveredCompany() {
  const [, params] = useRoute("/companies/:domain");
  return <CompanySeoWorldwidePage domain={params?.domain ?? ""} />;
}

/** Keep invalid/off routes outside the query boundary: neither starts a public read. */
export function CompanySeoWorldwidePage({ domain }: { domain: string }) {
  const lookup = companySeoLookupSchema.safeParse({ version: 1, kind: "worldwide", domain });
  if (!COMPANY_SEO_ENABLED || !lookup.success || lookup.data.kind !== "worldwide") return <NotFound />;
  return <WorldwideCompany key={lookup.data.domain} lookup={lookup.data} />;
}

function WorldwideCompany({ lookup }: { lookup: WorldwideLookup }) {
  const query = useCompanySeo(lookup);
  const online = useOnlineStatus();
  const retryWaiting = useCompanySeoRetryWait(query.error);
  const [, navigate] = useLocation();
  const document = query.document;
  // Directory resolution is navigation, never content under a worldwide canonical.
  const current = document && document.state !== "not_found" && document.identity.kind === "worldwide" && document.identity.domain === lookup.domain ? document : undefined;
  useCompanySeoMetadata(current, `/companies/${lookup.domain}`);
  useEffect(() => {
    if (query.redirectPath) navigate(query.redirectPath, { replace: true });
  }, [query.redirectPath, navigate]);
  if (document?.state === "not_found") return <NotFound />;
  return <GoalAppShell active="find" pageTitle={current?.name ?? "Find a referral"}>
    <main data-skipwait-screen="company-seo-worldwide" className="w-full max-w-[760px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-6">
      <Link href="/explore" className={TEXT_LINK}>All companies</Link>
      {current ? <WorldwideContent key={lookup.domain} document={current} online={online} retry={query.refetch} /> : <div className="mt-6" aria-live="polite">
        {!online ? <p role="status" className="text-g-body text-g-ink-2">You’re offline. Connect to load this company’s current jobs.</p>
          : query.isError || (!query.isPending && !query.redirectPath) ? <p role="alert" className="text-g-body text-g-ink-2">{query.error instanceof CompanySeoRequestError ? query.error.message : "We couldn’t load this company’s current jobs. Try again or search for another company."}</p>
          : <div role="status" aria-label={query.redirectPath ? "Opening the company page" : "Loading company jobs"}><GoalSkeletonRows density="company" count={3} className="px-0" /></div>}
        {!query.isPending && !query.redirectPath ? <GoalButton variant="outline" className="mt-3" disabledReason={!online ? "Go online to try again" : retryWaiting ? "Wait for the server’s retry window before trying again" : undefined} onClick={query.refetch}>Try again</GoalButton> : null}
      </div>}
    </main>
  </GoalAppShell>;
}

function WorldwideContent({ document, online, retry }: { document: IdentifiedDocument; online: boolean; retry(): void }) {
  const [, navigate] = useLocation();
  const [storageError, setStorageError] = useState(false);
  const startRequest = (job?: CompanySeoJob) => {
    const saved = saveAskPrefill({ companySlug: null, targetRoleUrl: job?.applyUrl ?? "", note: "", discoveredCompany: { name: document.name, domain: document.identity.domain } });
    setStorageError(!saved);
    if (saved) navigate("/ask");
  };
  const showPresence = document.presence === "present" || (DISCOVERED_REQUEST_ENABLED && document.presence === "none");
  return <>
    <h1 className="mt-6 break-words text-balance text-g-display text-g-ink">Get referred at {document.name}</h1>
    <div className="mt-6"><GoalNextStep reason={DISCOVERED_REQUEST_ENABLED ? "Choose a role below, or start a referral request without a job link. You review it before sending." : "Referral requests for this company aren’t available here right now. Browse its careers sources or search for another company."}>
      {DISCOVERED_REQUEST_ENABLED ? <>
        <GoalButton variant="primary" className="mt-3" onClick={() => startRequest()}>Request a referral</GoalButton>
        <p className="mt-3 text-g-meta text-g-ink-2">{MONEY_SENTENCE}</p>
        <p className="mt-2 text-g-meta text-g-ink-3">Your name and résumé stay private until a referrer accepts.</p>
      </> : null}
      <a href={document.officialWebsite} target="_blank" rel="noopener noreferrer" className={`${TEXT_LINK} mt-2`}>Visit {document.name}’s website<span className="sr-only"> (opens in a new tab)</span></a>
      {storageError ? <p role="alert" className="mt-2 text-g-meta text-g-ink-2">We couldn’t save your company and role for the request. Allow session storage in your browser and try again. Nothing was sent.</p> : null}
    </GoalNextStep></div>
    <section className="mt-6 border-t border-g-hairline pt-5" aria-labelledby="worldwide-jobs-heading">
      <h2 id="worldwide-jobs-heading" className="text-g-heading text-g-ink">Jobs at {document.name}</h2>
      {showPresence && document.presence !== "unknown" ? <p className="mt-2 inline-flex items-center gap-2 text-g-meta text-g-ink-2"><span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-current" />{referrerPresenceLabel(document.presence, document.name)}</p> : null}
      {document.presence === "none" && DISCOVERED_REQUEST_ENABLED ? <p className="mt-1 text-pretty text-g-meta text-g-ink-3">{noReferrerYetExplainer(document.name)}</p> : null}
      {!online ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">You’re offline.{document.state === "ready" ? " Showing the current jobs already loaded; reconnect to check again." : " Reconnect to check current jobs."}</p> : null}
      {document.state === "ready" ? <DiscoveredCompanyJobs company={{ name: document.name, domain: document.identity.domain }} initialContent={<SnapshotJobs document={document} startRequest={startRequest} />} embedded /> : <div className="mt-4" role="status">
        <p className="text-g-body text-g-ink-2">{document.state === "empty" ? `No open jobs we can read right now for ${document.name}. Its own careers site may list more.` : `We couldn’t check ${document.name}’s careers sources just now, so we can’t say which jobs are open.`}</p>
        <GoalButton variant="outline" className="mt-3" disabledReason={!online ? "Go online to try again" : undefined} onClick={retry}>Check jobs again</GoalButton>
      </div>}
      {document.checkedAt ? <p className="mt-4 text-g-meta text-g-ink-3">Jobs checked <GoalNum>{formatDay(document.checkedAt)}</GoalNum>.</p> : null}
      {document.sources.length ? <ul aria-label="Careers sources" className="mt-2 text-g-meta text-g-ink-3">
        {document.sources.map(source => <li key={source.key} className="break-words"><a href={source.boardUrl} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>Open {document.name}’s {source.provider} careers source<span className="sr-only"> (opens in a new tab)</span></a>{" · Checked "}<GoalNum>{formatDay(source.checkedAt)}</GoalNum></li>)}
      </ul> : null}
    </section>
    <div className="mt-6 border-t border-g-hairline pt-4 text-g-meta text-g-ink-2">Work at {document.name}? <ReferrerVerifyLink companyDomain={document.identity.domain} className={TEXT_LINK}>Verify your work email to give referrals</ReferrerVerifyLink>. You decide each request.</div>
  </>;
}

function SnapshotJobs({ document, startRequest }: { document: IdentifiedDocument; startRequest(job: CompanySeoJob): void }) {
  const id = useId();
  const [keyword, setKeyword] = useState("");
  const [location, setLocation] = useState("");
  const [level, setLevel] = useState("");
  const [jobFunction, setJobFunction] = useState("");
  const jobs = document.jobs;
  const query = keyword.trim().toLocaleLowerCase();
  const filtered = jobs.filter(job => (!query || `${job.title} ${job.jobFunction ?? ""}`.toLocaleLowerCase().includes(query)) && (!location || job.locations.includes(location)) && (!level || String(job.level) === level) && (!jobFunction || job.jobFunction === jobFunction));
  const hasFilters = Boolean(keyword || location || level || jobFunction);
  const locations = Array.from(new Set(jobs.flatMap(job => job.locations))).sort();
  const levels = Array.from(new Set(jobs.map(job => job.level))).sort((a, b) => a - b);
  const functions = Array.from(new Set(jobs.flatMap(job => job.jobFunction ? [job.jobFunction] : []))).sort();
  return <>
    <div className="mt-4 grid min-w-0 gap-3">
      <GoalSearchInput label={`Search loaded jobs at ${document.name}`} placeholder="Title or team…" value={keyword} onChange={setKeyword} />
      <div className="grid min-w-0 gap-3 gdesk:grid-cols-3">
        <GoalField label="Location" htmlFor={`${id}-location`}><select id={`${id}-location`} className={SELECT_CLASS} value={location} onChange={event => setLocation(event.target.value)}><option value="">All locations</option>{locations.map(value => <option key={value}>{value}</option>)}</select></GoalField>
        <GoalField label="Experience level" htmlFor={`${id}-level`}><select id={`${id}-level`} className={SELECT_CLASS} value={level} onChange={event => setLevel(event.target.value)}><option value="">All levels</option>{levels.map(value => <option key={value} value={String(value)}>{levelLabel(value)}</option>)}</select></GoalField>
        <GoalField label="Job function" htmlFor={`${id}-function`}><select id={`${id}-function`} className={SELECT_CLASS} value={jobFunction} onChange={event => setJobFunction(event.target.value)}><option value="">All functions</option>{functions.map(value => <option key={value}>{value}</option>)}</select></GoalField>
      </div>
      {hasFilters ? <GoalButton variant="ghost" flush className="justify-self-start" onClick={() => { setKeyword(""); setLocation(""); setLevel(""); setJobFunction(""); }}>Clear filters</GoalButton> : null}
    </div>
    <p className="mt-4 text-g-meta text-g-ink-3"><GoalNum>{jobs.length}</GoalNum> of <GoalNum>{document.total}</GoalNum> jobs loaded.{hasFilters ? <> <GoalNum>{filtered.length}</GoalNum> match filters in this loaded list.</> : null}</p>
    {document.truncated ? <p className="mt-1 text-g-meta text-g-ink-2">Filters cover only these loaded jobs, not every job. Use the careers sources below for the full lists.</p> : null}
    {filtered.length ? <ul aria-label={`Jobs at ${document.name}`} className="mt-2 divide-y divide-g-hairline border-t border-g-hairline">
      {filtered.map(job => <li key={job.id} className="flex gap-4 py-4 max-gdesk:flex-col max-gdesk:gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-g-label text-g-ink"><GoalJobTitleLink title={job.title} companyName={document.name} applyUrl={job.applyUrl} /></h3>
          <p className="mt-1 break-words text-g-meta text-g-ink-3">{[job.locations.join(" · ") || "Location not stated", levelLabel(job.level), job.jobFunction].filter(Boolean).join(" · ")}</p>
          {job.publishedAt ? <p className="mt-1 text-g-meta text-g-ink-3">Posted <GoalNum>{formatDay(job.publishedAt)}</GoalNum></p> : null}
        </div>
        <div className="flex shrink-0 flex-col items-start gap-1 gdesk:items-end">
          {DISCOVERED_REQUEST_ENABLED ? <GoalButton variant="outline" aria-label={`Request a referral for ${job.title}`} onClick={() => startRequest(job)}>Request a referral</GoalButton> : null}
        </div>
      </li>)}
    </ul> : <p role="status" className="mt-4 text-g-meta text-g-ink-2">No loaded jobs match these filters. Clear filters or check the careers sources below.</p>}
  </>;
}
