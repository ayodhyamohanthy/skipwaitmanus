// WARM-ui (D-475, D-477): /warm-paths. A seeker reads their own LinkedIn Connections.csv in this browser and sees who
// they already know at companies on SkipWait. Contacts live only in this component's state: never sent, stored,
// logged or cached, and dropped on "Clear from memory", on a new file and when the page closes. SkipWait never
// messages anyone; the seeker copies a message and sends it themselves. Mounted only while WARM_PATH_FINDER_ENABLED.
// WARM-sources (D-553, D-566): behind WARM_SOURCES_ENABLED, two more seeker-chosen local lists (college and
// past-employer) are read and matched the same way and merged by company with honest source labels.
import { useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { useAuth } from "@/_core/auth";
import { GoalButton, GoalEmptyState, GoalErrorState, GoalNextStep, useOnlineStatus } from "@/components/goal";
import { useCompanyDirectory } from "@/lib/companyDirectory";
import { WARM_CSV_MAX_BYTES, matchWarmConnections, parseLinkedInConnectionsInBrowser, type WarmCompanyMatch, type WarmConnection } from "@shared/warmPathFinder";
import {
  WARM_SOURCES_ENABLED, WARM_SOURCE_LABELS, mergeWarmSourceMatches, parsePeopleListCsv,
  type WarmMergedCompanyMatch, type WarmPeopleListSource, type WarmSourceContact, type WarmSourceId,
} from "@shared/warmSources";
import { OWN_DOMAINS_ERROR, useOwnEmployerDomains, useWaitingDomains, waitingSlugsFor, warmMessage } from "./warmPathsData";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

export const GOAL_PAGE = { goalLine: "See who you already know at companies on SkipWait." } as const;
const TOO_LARGE = "Choose a Connections.csv file no larger than 5 MB.";
const PEOPLE_TOO_LARGE = "Choose a CSV file no larger than 5 MB.";
const UNREADABLE = "We could not read this file. Choose it again.";
const SHOWN = 20;

type Parsed = { readonly connections: readonly WarmConnection[]; readonly totalRows: number; readonly missingCompanyRows: number };
type ParsedPeople = { readonly contacts: readonly WarmSourceContact[]; readonly totalRows: number; readonly missingCompanyRows: number };
type SourceKey = WarmSourceId;

function personName(connection: Pick<WarmConnection, "firstName" | "lastName">): string {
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
        <h3 className="text-g-heading text-g-ink"><Link href={`/explore/${company.slug}`} className="inline-flex min-h-6 items-center underline-offset-[3px] max-gdesk:min-h-11 max-gdesk:min-w-11 hover:underline">{company.name}</Link></h3>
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
              ? <a href={connection.profileUrl} target="_blank" rel="noopener noreferrer" className="g-hit underline underline-offset-[3px]">{personName(connection)}</a>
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
          ? <Link href="/requests" className="g-hit text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Or create a one-time link on My referrals</Link>
          : <Link href={`/explore/${company.slug}`} className="g-hit text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Ask for a referral at {company.name}</Link>}
      </div>
      <details className="mt-2">
        <summary className="g-hit min-h-6 cursor-pointer py-1 text-g-meta text-g-ink-2">Show the message</summary>
        <p className="mt-1 whitespace-pre-wrap break-words text-g-meta text-g-ink">{message}</p>
      </details>
    </li>
  );
}

function MergedCompanyCard({ match, origin }: { match: WarmMergedCompanyMatch; origin: string }) {
  const [all, setAll] = useState(false);
  const { company, people, isWaiting } = match;
  const shown = all ? people : people.slice(0, SHOWN);
  const message = warmMessage(company, isWaiting, origin);
  const copy = async () => {
    try { await navigator.clipboard.writeText(message); toast("Message copied. Send it yourself; SkipWait never messages anyone."); }
    catch { toast("Copy is unavailable in this browser. Open the message below and copy it."); }
  };
  return (
    <li className="border-b border-g-hairline py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-g-heading text-g-ink"><Link href={`/explore/${company.slug}`} className="inline-flex min-h-6 items-center underline-offset-[3px] max-gdesk:min-h-11 max-gdesk:min-w-11 hover:underline">{company.name}</Link></h3>
        <p className="text-g-meta text-g-ink-2">{people.length === 1 ? "1 person you know" : `${people.length} people you know`}</p>
      </div>
      {isWaiting ? (
        <p className="mt-1 flex items-center gap-2 text-g-meta text-g-ink-2">
          <span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-g-ink" />
          <span>Your referral request here is waiting for its first referrer.</span>
        </p>
      ) : null}
      <ul aria-label={`People you know at ${company.name}`} className="mt-2 space-y-1">
        {shown.map((person, index) => (
          <li key={index} className="text-g-label text-g-ink">
            {person.profileUrl
              ? <a href={person.profileUrl} target="_blank" rel="noopener noreferrer" className="g-hit underline underline-offset-[3px]">{personName(person)}</a>
              : personName(person)}
            {person.position ? <span className="text-g-meta text-g-ink-2"> · {person.position}</span> : null}
            <span className="text-g-meta text-g-ink-3"> · {person.sources.map(source => WARM_SOURCE_LABELS[source]).join(" · ")}</span>
          </li>
        ))}
      </ul>
      {people.length > SHOWN && !all ? (
        <GoalButton className="mt-2" size="sm" variant="ghost" onClick={() => setAll(true)}>Show all {people.length}</GoalButton>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <GoalButton size="sm" variant="outline" onClick={() => { void copy(); }}>Copy a message for {company.name}</GoalButton>
        {isWaiting
          ? <Link href="/requests" className="g-hit text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Or create a one-time link on My referrals</Link>
          : <Link href={`/explore/${company.slug}`} className="g-hit text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Ask for a referral at {company.name}</Link>}
      </div>
      <details className="mt-2">
        <summary className="g-hit min-h-6 cursor-pointer py-1 text-g-meta text-g-ink-2">Show the message</summary>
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
  const sourcesOn = WARM_SOURCES_ENABLED;
  const [consented, setConsented] = useState(false);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [college, setCollege] = useState<ParsedPeople | null>(null);
  const [pastEmployer, setPastEmployer] = useState<ParsedPeople | null>(null);
  const [error, setError] = useState("");
  const [reading, setReading] = useState<SourceKey | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const collegeInput = useRef<HTMLInputElement>(null);
  const pastInput = useRef<HTMLInputElement>(null);
  const reads = useRef<Record<SourceKey, number>>({ linkedin: 0, college: 0, past_employer: 0 });
  const origin = typeof window === "undefined" ? "https://skipwait.me" : window.location.origin;

  const clearLinkedIn = () => {
    reads.current.linkedin += 1;
    setParsed(null); setError(""); setReading(null);
    if (input.current) input.current.value = "";
  };
  const clearPeople = (source: WarmPeopleListSource) => {
    reads.current[source] += 1;
    if (source === "college") setCollege(null); else setPastEmployer(null);
    setError(""); setReading(null);
    const ref = source === "college" ? collegeInput : pastInput;
    if (ref.current) ref.current.value = "";
  };
  const clear = () => {
    clearLinkedIn();
    if (sourcesOn) { clearPeople("college"); clearPeople("past_employer"); }
  };
  const onFile = async (file: File | undefined) => {
    clearLinkedIn();
    if (!file) return;
    if (file.size > WARM_CSV_MAX_BYTES) { setError(TOO_LARGE); return; }
    const read = reads.current.linkedin;
    setReading("linkedin");
    let text: string;
    try { text = await file.text(); } catch { if (read === reads.current.linkedin) { setReading(null); setError(UNREADABLE); } return; }
    if (read !== reads.current.linkedin) return;
    const result = parseLinkedInConnectionsInBrowser(text);
    setReading(null);
    if (input.current) input.current.value = "";
    if (!result.ok) { setError(result.message); return; }
    setParsed({ connections: result.connections, totalRows: result.totalRows, missingCompanyRows: result.missingCompanyRows });
  };
  const onPeopleFile = async (source: WarmPeopleListSource, file: File | undefined) => {
    clearPeople(source);
    if (!file) return;
    if (file.size > WARM_CSV_MAX_BYTES) { setError(PEOPLE_TOO_LARGE); return; }
    const read = reads.current[source];
    setReading(source);
    let text: string;
    try { text = await file.text(); } catch { if (read === reads.current[source]) { setReading(null); setError(UNREADABLE); } return; }
    if (read !== reads.current[source]) return;
    const result = parsePeopleListCsv(text, source);
    const ref = source === "college" ? collegeInput : pastInput;
    if (ref.current) ref.current.value = "";
    setReading(null);
    if (!result.ok) { setError(result.message); return; }
    const value: ParsedPeople = { contacts: result.contacts, totalRows: result.totalRows, missingCompanyRows: result.missingCompanyRows };
    if (source === "college") setCollege(value); else setPastEmployer(value);
  };

  const companies = directory.data?.companies;
  const ready = companies !== undefined && (!signedIn || (ownDomains.data !== undefined && !waiting.isPending));
  const ownEmployerDomains = useMemo(() => (signedIn ? ownDomains.data ?? [] : []), [signedIn, ownDomains.data]);
  const waitingSlugs = useMemo(() => (companies && signedIn ? waitingSlugsFor(waiting.data ?? [], companies) : []), [companies, signedIn, waiting.data]);
  const linkedinMatches = useMemo(() => {
    if (!parsed || !ready || !companies) return null;
    return matchWarmConnections(parsed.connections, companies, { ownEmployerDomains, waitingCompanySlugs: waitingSlugs });
  }, [parsed, ready, companies, ownEmployerDomains, waitingSlugs]);
  const mergedMatches = useMemo(() => {
    if (!sourcesOn || !ready || !companies) return null;
    if (!parsed && !college && !pastEmployer) return null;
    const inputs: { source: WarmSourceId; matches: readonly WarmCompanyMatch[] }[] = [];
    if (parsed) inputs.push({ source: "linkedin", matches: matchWarmConnections(parsed.connections, companies, { ownEmployerDomains, waitingCompanySlugs: waitingSlugs }) });
    if (college) inputs.push({ source: "college", matches: matchWarmConnections(college.contacts, companies, { ownEmployerDomains, waitingCompanySlugs: waitingSlugs }) });
    if (pastEmployer) inputs.push({ source: "past_employer", matches: matchWarmConnections(pastEmployer.contacts, companies, { ownEmployerDomains, waitingCompanySlugs: waitingSlugs }) });
    return mergeWarmSourceMatches(inputs, { waitingCompanySlugs: waitingSlugs });
  }, [sourcesOn, parsed, college, pastEmployer, ready, companies, ownEmployerDomains, waitingSlugs]);
  const hasAny = sourcesOn ? parsed !== null || college !== null || pastEmployer !== null : parsed !== null;
  const matches = sourcesOn ? mergedMatches : linkedinMatches;
  const people = sourcesOn
    ? (mergedMatches?.reduce((total, match) => total + match.people.length, 0) ?? 0)
    : (linkedinMatches?.reduce((total, match) => total + match.connections.length, 0) ?? 0);
  const loadedSources = [parsed, college, pastEmployer].filter(Boolean).length;
  const totalRows = (parsed?.totalRows ?? 0) + (college?.totalRows ?? 0) + (pastEmployer?.totalRows ?? 0);
  const missingRows = (parsed?.missingCompanyRows ?? 0) + (college?.missingCompanyRows ?? 0) + (pastEmployer?.missingCompanyRows ?? 0);

  const waitReason = !isLoaded ? "Checking your sign-in…"
    : companies === undefined ? (directory.isError ? "The company list did not load" : online ? "Loading the company list…" : "Connect to load the company list")
    : signedIn && ownDomains.isError ? "We could not check your own employer"
    : !ready ? "Checking your own employer…" : undefined;
  const chooseReason = reading !== null ? undefined : !consented ? "Tick the box above first" : waitReason;
  const peopleChooseReason = (source: WarmPeopleListSource) => reading !== null ? undefined : !consented ? "Tick the box above first" : waitReason;

  return (
    <div data-skipwait-screen="warm-paths" data-testid="goal-warm-paths" className="g-scope mx-auto w-full max-w-xl pb-10">
      <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
        <h1 className="text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
        <p className="mt-2 flex items-center gap-2 text-g-meta text-g-ink-2">
          <span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-g-ink" />
          <span>Read only in this browser · 0 bytes uploaded · SkipWait never messages anyone.</span>
        </p>
      </header>

      <div className="mx-4 my-5 gdesk:mx-5">
        <GoalNextStep reason={hasAny ? "Copy a message for a company below and send it yourself on LinkedIn, WhatsApp or email." : sourcesOn ? "Choose a list you already have. It is read in this browser and never uploaded." : "Choose your LinkedIn Connections.csv. It is read in this browser and never uploaded."}>
          {hasAny ? (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <GoalButton variant="primary" onClick={clear}>Clear from memory</GoalButton>
              {sourcesOn ? null : <GoalButton variant="ghost" onClick={() => { clear(); input.current?.click(); }}>Choose another file</GoalButton>}
            </div>
          ) : (
            <>
              <label className="mt-4 flex items-start gap-3 text-g-label text-g-ink">
                <input type="checkbox" checked={consented} onChange={event => setConsented(event.target.checked)} className="mt-1 size-4 shrink-0 accent-g-ink" />
                <span>Read my file in this browser only. Nothing in it is uploaded, saved or used to contact anyone.</span>
              </label>
              <div className="mt-4">
                <GoalButton variant="primary" busy={reading === "linkedin"} busyLabel="Reading your file…" disabledReason={chooseReason} onClick={() => input.current?.click()}>Choose Connections.csv</GoalButton>
              </div>
            </>
          )}
          {sourcesOn ? (
            <>
              <p className="mt-3 text-g-meta text-g-ink-2">College and past-employer lists: save your list as a CSV with Company and Name columns (or First Name and Last Name). Optional: Position, URL, Email.</p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <GoalButton variant="outline" busy={reading === "college"} busyLabel="Reading your file…" disabledReason={peopleChooseReason("college")} onClick={() => collegeInput.current?.click()}>Choose college list (CSV)</GoalButton>
                <GoalButton variant="outline" busy={reading === "past_employer"} busyLabel="Reading your file…" disabledReason={peopleChooseReason("past_employer")} onClick={() => pastInput.current?.click()}>Choose past-employer list (CSV)</GoalButton>
              </div>
            </>
          ) : null}
          <input ref={input} type="file" accept=".csv,text/csv" aria-label="Connections.csv file" tabIndex={-1} className="sr-only" disabled={!consented || waitReason !== undefined} onChange={event => { void onFile(event.target.files?.[0]); }} />
          {sourcesOn ? (
            <>
              <input ref={collegeInput} type="file" accept=".csv,text/csv" aria-label="College list CSV file" tabIndex={-1} className="sr-only" disabled={!consented || waitReason !== undefined} onChange={event => { void onPeopleFile("college", event.target.files?.[0]); }} />
              <input ref={pastInput} type="file" accept=".csv,text/csv" aria-label="Past-employer list CSV file" tabIndex={-1} className="sr-only" disabled={!consented || waitReason !== undefined} onChange={event => { void onPeopleFile("past_employer", event.target.files?.[0]); }} />
            </>
          ) : null}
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
            {sourcesOn
              ? <>Read {totalRows} people from {loadedSources} {loadedSources === 1 ? "list" : "lists"}{missingRows > 0 ? `; ${missingRows} had no company and were skipped` : ""}. Companies come from the files you chose and may be out of date.</>
              : <>Read {parsed?.totalRows ?? 0} connections{parsed && parsed.missingCompanyRows > 0 ? `; ${parsed.missingCompanyRows} had no company and were skipped` : ""}. Companies come from what your connections list on LinkedIn, which may be out of date.</>}
          </p>
          {matches.length === 0
            ? <GoalEmptyState className="mt-4" title={sourcesOn ? "None of the people in your lists are at a company on SkipWait yet." : "None of your connections list a company on SkipWait yet."} body="You can still ask for a referral at any company." action={{ label: "Find a company", href: "/explore" }} />
            : <ul aria-label="Companies where you know someone" className="mt-2">
              {sourcesOn
                ? (mergedMatches ?? []).map(match => <MergedCompanyCard key={match.company.slug} match={match} origin={origin} />)
                : (linkedinMatches ?? []).map(match => <CompanyCard key={match.company.slug} match={match} origin={origin} />)}
            </ul>}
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
    </div>
  );
}
