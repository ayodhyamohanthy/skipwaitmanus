// WARM-ui (D-475, D-477): /warm-paths. A seeker reads their own LinkedIn Connections.csv in this browser and sees who
// they already know at companies on SkipWait. Contacts live only in this component's state: never sent, stored,
// logged or cached, and dropped on "Clear from memory", on a new file and when the page closes. SkipWait never
// messages anyone; the seeker copies a message and sends it themselves. Mounted only while WARM_PATH_FINDER_ENABLED.
import { useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { useAuth } from "@/_core/auth";
import { GoalButton, GoalEmptyState, GoalErrorState, GoalNextStep, useOnlineStatus } from "@/components/goal";
import { useCompanyDirectory } from "@/lib/companyDirectory";
import { WARM_CSV_MAX_BYTES, matchWarmConnections, parseLinkedInConnectionsInBrowser, type WarmCompanyMatch, type WarmConnection } from "@shared/warmPathFinder";
import { OWN_DOMAINS_ERROR, useOwnEmployerDomains, useWaitingDomains, waitingSlugsFor, warmMessage } from "./warmPathsData";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

export const GOAL_PAGE = { goalLine: "See who you already know at companies on SkipWait." } as const;
const TOO_LARGE = "Choose a Connections.csv file no larger than 5 MB.";
const UNREADABLE = "We could not read this file. Choose it again.";
const SHOWN = 20;

type Parsed = { readonly connections: readonly WarmConnection[]; readonly totalRows: number; readonly missingCompanyRows: number };

function personName(connection: WarmConnection): string {
  return `${connection.firstName} ${connection.lastName}`.trim();
}

function CompanyCard({ match, origin }: { match: WarmCompanyMatch; origin: string }) {
  const [all, setAll] = useState(false);
  const { company, connections, isWaiting } = match;
  const shown = all ? connections : connections.slice(0, SHOWN);
  const message = warmMessage(company, isWaiting, origin);
  const copy = async () => {
    try { await navigator.clipboard.writeText(message); toast("Message copied. Send it yourself; SkipWait never messages anyone."); }
    catch { toast("Copy is unavailable in this browser. Open the message below and copy it."); }
  };
  return (
    <li className="border-b border-g-hairline py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-g-heading text-g-ink"><Link href={`/explore/${company.slug}`} className="inline-flex min-h-6 items-center underline-offset-[3px] hover:underline">{company.name}</Link></h3>
        <p className="text-g-meta text-g-ink-2">{connections.length === 1 ? "1 person you know" : `${connections.length} people you know`}</p>
      </div>
      {isWaiting ? (
        <p className="mt-1 flex items-center gap-2 text-g-meta text-g-ink-2">
          <span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-g-ink" />
          <span>Your referral request here is waiting for its first referrer.</span>
        </p>
      ) : null}
      <ul aria-label={`People you know at ${company.name}`} className="mt-2 space-y-1">
        {shown.map((connection, index) => (
          <li key={index} className="text-g-label text-g-ink">
            {connection.profileUrl
              ? <a href={connection.profileUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-[3px]">{personName(connection)}</a>
              : personName(connection)}
            {connection.position ? <span className="text-g-meta text-g-ink-2"> · {connection.position}</span> : null}
          </li>
        ))}
      </ul>
      {connections.length > SHOWN && !all ? (
        <GoalButton className="mt-2" size="sm" variant="ghost" onClick={() => setAll(true)}>Show all {connections.length}</GoalButton>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <GoalButton size="sm" variant="outline" onClick={() => { void copy(); }}>Copy a message for {company.name}</GoalButton>
        {isWaiting
          ? <Link href="/requests" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Or create a one-time link on My referrals</Link>
          : <Link href={`/explore/${company.slug}`} className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Ask for a referral at {company.name}</Link>}
      </div>
      <details className="mt-2">
        <summary className="min-h-6 cursor-pointer py-1 text-g-meta text-g-ink-2">Show the message</summary>
        <p className="mt-1 whitespace-pre-wrap break-words text-g-meta text-g-ink">{message}</p>
      </details>
    </li>
  );
}

export default function GoalWarmPaths() {
  useGoalPageTitle("warmPaths");
  const { isLoaded, isSignedIn } = useAuth();
  const online = useOnlineStatus();
  const directory = useCompanyDirectory();
  const signedIn = isLoaded && isSignedIn === true;
  const ownDomains = useOwnEmployerDomains(signedIn);
  const waiting = useWaitingDomains(signedIn);
  const [consented, setConsented] = useState(false);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const reads = useRef(0);
  const origin = typeof window === "undefined" ? "https://skipwait.me" : window.location.origin;

  const clear = () => {
    reads.current += 1;
    setParsed(null); setError(""); setReading(false);
    if (input.current) input.current.value = "";
  };
  const onFile = async (file: File | undefined) => {
    clear();
    if (!file) return;
    if (file.size > WARM_CSV_MAX_BYTES) { setError(TOO_LARGE); return; }
    const read = reads.current;
    setReading(true);
    let text: string;
    try { text = await file.text(); } catch { if (read === reads.current) { setReading(false); setError(UNREADABLE); } return; }
    if (read !== reads.current) return;
    const result = parseLinkedInConnectionsInBrowser(text);
    setReading(false);
    if (input.current) input.current.value = "";
    if (!result.ok) { setError(result.message); return; }
    setParsed({ connections: result.connections, totalRows: result.totalRows, missingCompanyRows: result.missingCompanyRows });
  };

  const companies = directory.data?.companies;
  const ready = companies !== undefined && (!signedIn || (ownDomains.data !== undefined && !waiting.isPending));
  const matches = useMemo(() => {
    if (!parsed || !ready || !companies) return null;
    return matchWarmConnections(parsed.connections, companies, {
      ownEmployerDomains: signedIn ? ownDomains.data : [],
      waitingCompanySlugs: signedIn ? waitingSlugsFor(waiting.data ?? [], companies) : [],
    });
  }, [parsed, ready, companies, signedIn, ownDomains.data, waiting.data]);
  const people = matches?.reduce((total, match) => total + match.connections.length, 0) ?? 0;

  const waitReason = !isLoaded ? "Checking your sign-in…"
    : companies === undefined ? (directory.isError ? "The company list did not load" : online ? "Loading the company list…" : "Connect to load the company list")
    : signedIn && ownDomains.isError ? "We could not check your own employer"
    : !ready ? "Checking your own employer…" : undefined;
  const chooseReason = reading ? undefined : !consented ? "Tick the box above first" : waitReason;

  return (
    <main data-skipwait-screen="warm-paths" data-testid="goal-warm-paths" className="g-scope mx-auto w-full max-w-xl pb-10">
      <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
        <h1 className="text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
        <p className="mt-2 flex items-center gap-2 text-g-meta text-g-ink-2">
          <span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-g-ink" />
          <span>Read only in this browser · 0 bytes uploaded · SkipWait never messages anyone.</span>
        </p>
      </header>

      <div className="mx-4 my-5 gdesk:mx-5">
        <GoalNextStep reason={parsed ? "Copy a message for a company below and send it yourself on LinkedIn, WhatsApp or email." : "Choose your LinkedIn Connections.csv. It is read in this browser and never uploaded."}>
          {parsed ? (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <GoalButton variant="primary" onClick={clear}>Clear from memory</GoalButton>
              <GoalButton variant="ghost" onClick={() => { clear(); input.current?.click(); }}>Choose another file</GoalButton>
            </div>
          ) : (
            <>
              <label className="mt-4 flex items-start gap-3 text-g-label text-g-ink">
                <input type="checkbox" checked={consented} onChange={event => setConsented(event.target.checked)} className="mt-1 size-4 shrink-0 accent-g-ink" />
                <span>Read my file in this browser only. Nothing in it is uploaded, saved or used to contact anyone.</span>
              </label>
              <div className="mt-4">
                <GoalButton variant="primary" busy={reading} busyLabel="Reading your file…" disabledReason={chooseReason} onClick={() => input.current?.click()}>Choose Connections.csv</GoalButton>
              </div>
            </>
          )}
          <input ref={input} type="file" accept=".csv,text/csv" aria-label="Connections.csv file" tabIndex={-1} className="sr-only" disabled={!consented || waitReason !== undefined} onChange={event => { void onFile(event.target.files?.[0]); }} />
          {error ? <p role="alert" className="mt-3 text-g-meta text-g-crimson">{error}</p> : null}
        </GoalNextStep>
      </div>

      {companies === undefined && directory.isError ? (
        <div className="mx-4 gdesk:mx-5"><GoalErrorState title="The company list did not load." body="Your file has not been read." retry={{ label: "Try again", onClick: () => { void directory.refetch(); } }} /></div>
      ) : null}
      {signedIn && ownDomains.isError ? (
        <div className="mx-4 gdesk:mx-5"><GoalErrorState title={OWN_DOMAINS_ERROR} body="We leave your own employer out of your matches, so we check it first." retry={{ label: "Try again", onClick: () => { void ownDomains.refetch(); } }} /></div>
      ) : null}

      {matches ? (
        <section aria-labelledby="warm-results" className="mx-4 gdesk:mx-5">
          <h2 id="warm-results" className="text-g-heading text-g-ink">
            {matches.length === 0 ? "No matches yet" : `${people === 1 ? "1 person" : `${people} people`} you know at ${matches.length === 1 ? "1 company" : `${matches.length} companies`}`}
          </h2>
          <p className="mt-1 text-g-meta text-g-ink-2">
            Read {parsed?.totalRows ?? 0} connections{parsed && parsed.missingCompanyRows > 0 ? `; ${parsed.missingCompanyRows} had no company and were skipped` : ""}. Companies come from what your connections list on LinkedIn, which may be out of date.
          </p>
          {matches.length === 0
            ? <GoalEmptyState className="mt-4" title="None of your connections list a company on SkipWait yet." body="You can still ask for a referral at any company." action={{ label: "Find a company", href: "/explore" }} />
            : <ul aria-label="Companies where you know someone" className="mt-2">{matches.map(match => <CompanyCard key={match.company.slug} match={match} origin={origin} />)}</ul>}
        </section>
      ) : null}

      <section aria-labelledby="warm-how" className="mx-4 mt-6 gdesk:mx-5">
        <h2 id="warm-how" className="text-g-label text-g-ink">How to get Connections.csv from LinkedIn</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-g-meta text-g-ink-2">
          <li>On LinkedIn, open Settings &amp; Privacy, then Data privacy, then Get a copy of your data.</li>
          <li>Choose Connections only and request the archive.</li>
          <li>LinkedIn emails you a download link, usually within minutes. Unzip it and choose Connections.csv here.</li>
        </ol>
      </section>
    </main>
  );
}
