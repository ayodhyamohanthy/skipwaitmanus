// WARM-first-routing (D-553): check who you already know at one company. The LinkedIn Connections.csv is
// read in this browser only (D-475): contacts live in this component's state, are never sent, stored,
// logged or cached, and are dropped on "Clear from memory", a new file or unmount. SkipWait never messages
// anyone; the seeker copies the drafted message and sends it themselves.
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { PublicCompany } from "@shared/companies";
import { WARM_OWN_DOMAINS_PATH, warmOwnDomainsResponseSchema } from "@shared/warmPathDomains";
import { WARM_CSV_MAX_BYTES, parseLinkedInConnectionsInBrowser, type WarmConnection } from "@shared/warmPathFinder";
import { warmFirstConnectionMessage, warmFirstMatchesForCompany } from "@shared/warmFirst";
import { companyDirectoryKeys, fetchCompany } from "@/lib/companyDirectory";
import { WarmButton } from "./WarmButton";
import { WarmMessageDraft } from "./WarmMessageDraft";
import { useWarmOnline } from "./useWarmOnline";

const TOO_LARGE = "Choose a Connections.csv file no larger than 5 MB.";
const UNREADABLE = "We could not read this file. Choose it again.";
const OWN_EMPLOYER_ERROR = "We could not check your own employer, so we have not matched yet.";
const COMPANY_ERROR = "We could not check this company, so we have not matched yet.";

export type WarmFirstCompany = { readonly slug: string; readonly name: string; readonly domains?: readonly string[] };

function companyForMatch(company: WarmFirstCompany): PublicCompany | null {
  if (!company.domains || company.domains.length === 0) return null;
  return {
    slug: company.slug, name: company.name, initials: company.name.slice(0, 2).toUpperCase() || "??",
    industry: "", location: "", functions: [], blurb: "", domains: [...company.domains],
  };
}

async function fetchOwnEmployerDomains(): Promise<readonly string[]> {
  let response: Response;
  try { response = await fetch(WARM_OWN_DOMAINS_PATH, { credentials: "same-origin" }); } catch { throw new Error(OWN_EMPLOYER_ERROR); }
  if (response.status === 401) return [];
  if (!response.ok) throw new Error(OWN_EMPLOYER_ERROR);
  let payload: unknown;
  try { payload = await response.json(); } catch { throw new Error(OWN_EMPLOYER_ERROR); }
  const parsed = warmOwnDomainsResponseSchema.safeParse(payload);
  if (!parsed.success) throw new Error(OWN_EMPLOYER_ERROR);
  return parsed.data.domains;
}

function personName(connection: WarmConnection): string {
  return `${connection.firstName} ${connection.lastName}`.trim();
}

export function WarmConnectionsCheck({ company, roleTitle, lazy = false }: { company: WarmFirstCompany; roleTitle?: string | null; lazy?: boolean }) {
  const online = useWarmOnline();
  const [opened, setOpened] = useState(!lazy);
  const queryClient = useQueryClient();
  const [consented, setConsented] = useState(false);
  const [connections, setConnections] = useState<readonly WarmConnection[] | null>(null);
  const [matches, setMatches] = useState<readonly WarmConnection[] | null>(null);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const reads = useRef(0);
  const origin = typeof window === "undefined" ? "https://skipwait.me" : window.location.origin;

  const clear = () => {
    reads.current += 1;
    setConnections(null); setMatches(null); setError(""); setReading(false);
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
    if (input.current) input.current.value = "";
    if (!result.ok) { setReading(false); setError(result.message); return; }
    try {
      const known = companyForMatch(company);
      const resolved: PublicCompany = known ?? await queryClient.fetchQuery<PublicCompany>({
        queryKey: companyDirectoryKeys.one(company.slug),
        queryFn: () => fetchCompany(company.slug),
        staleTime: 60_000,
      });
      const ownEmployerDomains = await fetchOwnEmployerDomains();
      if (read !== reads.current) return;
      setConnections(result.connections);
      setMatches(warmFirstMatchesForCompany(result.connections, resolved, { ownEmployerDomains }));
      setReading(false);
    } catch (caught) {
      if (read !== reads.current) return;
      setReading(false);
      setError(caught instanceof Error && caught.message === OWN_EMPLOYER_ERROR ? OWN_EMPLOYER_ERROR : COMPANY_ERROR);
    }
  };

  const chooseReason = reading ? undefined : !consented ? "Tick the box above first" : !online ? "Connect to check your connections" : undefined;

  if (!opened) {
    return (
      <div className="mt-3">
        <WarmButton variant="outline" onClick={() => setOpened(true)}>Check who you know at {company.name}</WarmButton>
      </div>
    );
  }

  return (
    <div className="mt-3">
      <label className="flex items-start gap-3 text-g-label text-g-ink max-gdesk:min-h-11">
        <input type="checkbox" checked={consented} onChange={event => setConsented(event.target.checked)} className="mt-1 size-4 shrink-0 accent-g-ink" />
        <span>Read my file in this browser only. Nothing in it is uploaded, saved or used to contact anyone.</span>
      </label>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <WarmButton variant="outline" busy={reading} busyLabel="Reading your file…" disabledReason={chooseReason} onClick={() => input.current?.click()}>Choose Connections.csv</WarmButton>
        {matches !== null ? <WarmButton onClick={clear}>Clear from memory</WarmButton> : null}
      </div>
      <input ref={input} type="file" accept=".csv,text/csv" aria-label="Connections.csv file" tabIndex={-1} className="sr-only" disabled={!consented || !online} onChange={event => { void onFile(event.target.files?.[0]); }} />
      {error ? <p role="alert" className="mt-2 text-g-meta text-g-ink">{error}</p> : null}
      {matches !== null ? (
        matches.length === 0 ? (
          <div className="mt-3">
            <p className="text-g-meta text-g-ink-2">None of your connections list {company.name}.</p>
            <p className="mt-1 text-g-meta text-g-ink-3">Companies come from what your connections list on LinkedIn, which may be out of date.</p>
          </div>
        ) : (
          <div className="mt-3">
            <p className="text-g-label text-g-ink">{matches.length === 1 ? "1 person you know at" : `${matches.length} people you know at`} {company.name}</p>
            <ul aria-label={`People you know at ${company.name}`} className="mt-1 space-y-1">
              {matches.map((connection, index) => (
                <li key={index} className="text-g-label text-g-ink">
                  {connection.profileUrl
                    ? <a href={connection.profileUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-[3px]">{personName(connection)}</a>
                    : personName(connection)}
                  {connection.position ? <span className="text-g-meta text-g-ink-2"> · {connection.position}</span> : null}
                </li>
              ))}
            </ul>
            {matches[0] ? (
              <WarmMessageDraft
                key={connections?.length ?? 0}
                label="Your message"
                initial={warmFirstConnectionMessage({ company, connection: matches[0], roleTitle, origin })}
              />
            ) : null}
          </div>
        )
      ) : null}
    </div>
  );
}
