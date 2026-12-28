// RADAR-seeker-home (D-552, packet docs/plans/STICKY-homes.md): /radar, the
// signed-in seeker's home. Targets are the union of the seeker's saved alerts,
// Open to referrals companies and requested companies; every fact is real and
// dated, with honest coverage labels (D-439), circle coverage only while
// circles are on, the seeker's own request state and the Warm Path Finder link
// that stays on the device (D-475). No invented counts, ranking or badges.
import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalButton, GoalEmptyState, GoalNextStep, useOnlineStatus } from "@/components/goal";
import { SEEKER_RADAR_LOAD_ERROR, SEEKER_RADAR_PATH, SEEKER_RADAR_SIGN_IN_ERROR, seekerRadarSchema, type RadarTarget, type RadarTargetSource, type SeekerRadar } from "@shared/seekerRadar";
import { WARM_PATH_FINDER_ENABLED } from "@shared/warmPathFinder";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";
import { signInRedirectTarget } from "@/lib/signInRedirect";

export const GOAL_PAGE = { goalLine: "My radar." } as const;
export const RADAR_LAST_VISIT_KEY = "sw:radar-last-visit";

const SOURCE_LABELS: Record<RadarTargetSource, string> = {
  saved_alert: "Saved alert",
  open_to_referrals: "Open to referrals",
  requested: "You requested here",
};
const REQUEST_LABELS: Record<NonNullable<RadarTarget["requestState"]>, string> = {
  pending: "Request pending",
  approved: "Accepted",
  intro_made: "Referred",
  interview: "Interviewing",
  offer: "Offer",
  declined: "Declined",
  withdrawn: "Withdrawn",
  closed: "Closed",
};

type Load =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; radar: SeekerRadar };

async function fetchRadar(since: string | null): Promise<SeekerRadar> {
  const url = since ? `${SEEKER_RADAR_PATH}?since=${encodeURIComponent(since)}` : SEEKER_RADAR_PATH;
  const response = await fetch(url, { credentials: "include", headers: { Accept: "application/json" } });
  if (response.status === 401) throw new Error(SEEKER_RADAR_SIGN_IN_ERROR);
  if (!response.ok) throw new Error(SEEKER_RADAR_LOAD_ERROR);
  const body: unknown = await response.json().catch(() => null);
  const parsed = seekerRadarSchema.safeParse(body);
  if (!parsed.success) throw new Error(SEEKER_RADAR_LOAD_ERROR);
  return parsed.data;
}

function lastVisit(): string | null {
  try { return window.localStorage.getItem(RADAR_LAST_VISIT_KEY); } catch { return null; }
}
function rememberVisit(generatedAt: string): void {
  try { window.localStorage.setItem(RADAR_LAST_VISIT_KEY, generatedAt); } catch { /* storage unavailable */ }
}

function dayLabel(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : value;
}

function coverageLine(target: RadarTarget): string {
  if (target.insiderCoverage === "present") return "Verified insider can refer you";
  return `Request now · goes to ${target.name} employees as they join`;
}

function TargetCard({ target }: { target: RadarTarget }) {
  return (
    <li className="border-b border-g-hairline py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-g-heading text-g-ink"><Link href={`/explore/${target.slug}`} className="inline-flex min-h-6 items-center underline-offset-[3px] max-gdesk:min-h-11 max-gdesk:min-w-11 hover:underline">{target.name}</Link></h3>
        <p className="text-g-meta text-g-ink-2">{target.sources.map(source => SOURCE_LABELS[source]).join(" · ")}</p>
      </div>
      <ul className="mt-2 space-y-1 text-g-meta text-g-ink-2">
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-g-ink" />
          <span>{coverageLine(target)}</span>
        </li>
        {target.circleCoverage !== null ? (
          <li className="flex items-center gap-2">
            <span aria-hidden="true" className={`size-(--g-dot) shrink-0 rounded-full ${target.circleCoverage ? "bg-g-ink" : "bg-g-hairline"}`} />
            <span>{target.circleCoverage ? "Someone in your circles works here." : "No one in your circles yet."}</span>
          </li>
        ) : null}
        {target.requestState ? (
          <li className="flex items-center gap-2">
            <span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-g-ink-3" />
            <span>Your request: {REQUEST_LABELS[target.requestState]}</span>
          </li>
        ) : null}
      </ul>
      <div className="mt-3">
        <h4 className="text-g-label font-semibold text-g-ink">New open roles since {dayLabel(target.newRolesSince)}</h4>
        {target.newRoles.length === 0 ? (
          <p className="mt-1 text-g-meta text-g-ink-2">No new open roles at {target.name} in this window.</p>
        ) : (
          <ul className="mt-1 space-y-1">
            {target.newRoles.map(role => (
              <li key={role.id} className="text-g-label text-g-ink">
                <a href={role.applyUrl} target="_blank" rel="noopener noreferrer" className="g-hit underline underline-offset-[3px]">{role.title}</a>
                {role.location ? <span className="text-g-meta text-g-ink-2"> · {role.location}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Link href={`/explore/${target.slug}`} className="g-hit text-g-meta font-medium text-g-ink underline underline-offset-2">Open {target.name}</Link>
        <Link href={`/ask?company=${encodeURIComponent(target.slug)}`} className="g-hit text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Request a referral</Link>
      </div>
    </li>
  );
}

export default function GoalRadar() {
  useGoalPageTitle("radar");
  const { isLoaded, isSignedIn } = useAuth();
  const online = useOnlineStatus();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  const reload = useCallback(() => { setAttempt(value => value + 1); }, []);
  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    let live = true;
    setLoad({ state: "loading" });
    void fetchRadar(lastVisit()).then(radar => {
      if (!live) return;
      rememberVisit(radar.generatedAt);
      setLoad({ state: "ready", radar });
    }, (error: unknown) => {
      if (!live) return;
      setLoad({ state: "error", message: error instanceof Error && error.message ? error.message : SEEKER_RADAR_LOAD_ERROR });
    });
    return () => { live = false; };
  }, [isLoaded, isSignedIn, attempt]);

  const header = (
    <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
      <h1 className="text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
      <p className="mt-2 text-g-body text-g-ink-2">Companies you chose, what is new there, and how you can reach them.</p>
    </header>
  );

  if (isLoaded && !isSignedIn) {
    const signInHref = typeof window === "undefined" ? "/sign-in" : signInRedirectTarget(window.location) ?? "/sign-in";
    return (
      <div data-skipwait-screen="radar" data-goal-page="radar" className="g-scope mx-auto w-full max-w-xl pb-10">
        {header}
        <div className="mx-4 my-5 gdesk:mx-5">
          <GoalNextStep reason="Sign in to see the companies on your radar.">
            <GoalButton variant="primary" asChild><Link href={signInHref}>Sign in</Link></GoalButton>
          </GoalNextStep>
        </div>
      </div>
    );
  }

  if (!isLoaded || load.state === "loading") {
    return (
      <div data-skipwait-screen="radar" data-goal-page="radar" className="g-scope mx-auto w-full max-w-xl pb-10">
        {header}
        <div className="mx-4 my-5 gdesk:mx-5">
          <GoalNextStep reason="Loading the companies on your radar…">
            <p className="mt-2 text-g-meta text-g-ink-2" role="status">Checking your saved alerts, requests and coverage.</p>
            <GoalButton variant="primary" className="mt-4" asChild><Link href="/explore">Search jobs</Link></GoalButton>
          </GoalNextStep>
        </div>
      </div>
    );
  }

  if (load.state === "error") {
    return (
      <div data-skipwait-screen="radar" data-goal-page="radar" className="g-scope mx-auto w-full max-w-xl pb-10">
        {header}
        <div className="mx-4 my-5 gdesk:mx-5">
          <GoalNextStep reason="We could not load your radar right now.">
            <p className="mt-2 text-g-meta text-g-ink-2" role="alert">{load.message}</p>
            <GoalButton variant="primary" className="mt-4" onClick={reload}>Try again</GoalButton>
          </GoalNextStep>
        </div>
      </div>
    );
  }

  const { radar } = load;
  const targets = radar.targets;
  return (
    <div data-skipwait-screen="radar" data-goal-page="radar" className="g-scope mx-auto w-full max-w-xl pb-10">
      {header}
      {!online ? <p role="status" className="mx-4 mt-4 text-g-meta text-g-ink-2 gdesk:mx-5">You’re offline. Saved radar facts may be out of date until you reconnect.</p> : null}
      <div className="mx-4 my-5 gdesk:mx-5">
        <GoalNextStep reason={targets.length === 0
          ? "Save a job search, request a referral or open to referrals and your companies appear here."
          : `${targets.length === 1 ? "1 company is" : `${targets.length} companies are`} on your radar. Check what is new, then open the company or request a referral.`}>
          {targets.length === 0
            ? <GoalButton variant="primary" asChild><Link href="/explore">Find a company</Link></GoalButton>
            : <GoalButton variant="primary" asChild><Link href="/explore">Search jobs</Link></GoalButton>}
        </GoalNextStep>
      </div>
      {targets.length === 0 ? (
        <div className="mx-4 gdesk:mx-5">
          <GoalEmptyState title="No companies on your radar yet." body="Save an alert on a company, ask for a referral, or opt in to Open to referrals to add a company here." />
        </div>
      ) : (
        <section aria-labelledby="radar-targets" className="mx-4 gdesk:mx-5">
          <h2 id="radar-targets" className="text-g-heading text-g-ink">Companies on your radar</h2>
          <p className="mt-1 text-g-meta text-g-ink-2">New roles are counted since {dayLabel(radar.since)}; companies come from your own lists.</p>
          <ul aria-label="Companies on your radar" className="mt-2">{targets.map(target => <TargetCard key={target.slug} target={target} />)}</ul>
        </section>
      )}
      {WARM_PATH_FINDER_ENABLED ? (
        <p className="mx-4 mt-6 text-g-meta text-g-ink-2 gdesk:mx-5">
          <Link href="/warm-paths" className="g-hit underline underline-offset-[3px] hover:text-g-ink">See who you already know at companies on SkipWait</Link>
          {" "}— read only in your browser, never uploaded.
        </p>
      ) : null}
    </div>
  );
}
