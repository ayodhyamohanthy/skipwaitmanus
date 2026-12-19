// WARM-first-routing (D-553): members of the seeker's circles who work at this company, when Circles is on.
// The circles API is aggregate only (D-476): counts at the k=3 privacy floor, never a member name or identity.
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  REFERRAL_CIRCLES_ENABLED, referralCircleSummariesResponseSchema, type ReferralCircleSummary,
} from "@shared/referralCircles";
import { warmFirstCircleCountLabel, warmFirstCircleCoverage, warmFirstCircleMessage } from "@shared/warmFirst";
import { useAuth } from "@/_core/auth";
import { readApiJson } from "@/lib/apiResponse";
import { WarmButton } from "./WarmButton";
import { WarmMessageDraft } from "./WarmMessageDraft";
import { useWarmOnline } from "./useWarmOnline";
import type { WarmFirstCompany } from "./WarmConnectionsCheck";

const CIRCLES_PATH = "/api/circles";
const CIRCLES_ERROR = "We could not check your circles right now.";

async function fetchCircles(): Promise<readonly ReferralCircleSummary[]> {
  let response: Response;
  try { response = await fetch(CIRCLES_PATH, { credentials: "same-origin" }); } catch { throw new Error(CIRCLES_ERROR); }
  if (response.status === 401 || response.status === 404) return [];
  const payload = await readApiJson<Record<string, unknown>>(response, CIRCLES_ERROR);
  if (!response.ok) throw new Error(CIRCLES_ERROR);
  const parsed = referralCircleSummariesResponseSchema.safeParse(payload);
  if (!parsed.success) throw new Error(CIRCLES_ERROR);
  return parsed.data.circles;
}

// D-735: read the existing auth state. An isolated component render without an AuthProvider (some
// company-page tests mount the library directly) is treated as signed out, so no authenticated read
// is ever sent and the public page renders unchanged; the app always wraps routes in AuthProvider.
function useCircleAuthState(): { isLoaded: boolean; isSignedIn: boolean } {
  try {
    const { isLoaded, isSignedIn } = useAuth();
    return { isLoaded, isSignedIn };
  } catch {
    return { isLoaded: false, isSignedIn: false };
  }
}

export function CircleCoverage({ company, roleTitle }: { company: WarmFirstCompany; roleTitle?: string | null }) {
  const online = useWarmOnline();
  const { isLoaded, isSignedIn } = useCircleAuthState();
  const enabled = REFERRAL_CIRCLES_ENABLED;
  // D-735: the circles API is authenticated, so a signed-out visitor (or one whose auth is still loading)
  // makes no request at all. Company pages are public and must not log a 401 /api/circles on every view.
  const query = useQuery({
    queryKey: ["warm-first", "circles"],
    queryFn: fetchCircles,
    enabled: enabled && online && isLoaded && isSignedIn,
    retry: false,
    staleTime: 60_000,
  });
  if (!enabled || !isLoaded || !isSignedIn) return null;
  if (query.isError) {
    return (
      <p role="status" className="mt-3 text-g-meta text-g-ink-2">
        {CIRCLES_ERROR}{" "}
        <WarmButton busy={query.isFetching} busyLabel="Trying again…" disabledReason={!online ? "Go online to try again" : undefined} onClick={() => { void query.refetch(); }}>Try again</WarmButton>
      </p>
    );
  }
  const coverage = warmFirstCircleCoverage(query.data ?? [], company.slug);
  if (coverage.length === 0) return null;
  const origin = typeof window === "undefined" ? "https://skipwait.me" : window.location.origin;
  return (
    <div className="mt-3">
      <p className="text-g-label text-g-ink">People in your circles at {company.name}</p>
      <p className="mt-1 text-g-meta text-g-ink-2">Aggregate only · never who works where.</p>
      <ul aria-label={`Circle coverage at ${company.name}`} className="mt-1 space-y-1">
        {coverage.map(entry => (
          <li key={entry.circleName} className="text-g-label text-g-ink">
            {entry.circleName}: {warmFirstCircleCountLabel(entry.count)} work at {company.name}
          </li>
        ))}
      </ul>
      {coverage.map(entry => (
        <WarmMessageDraft
          key={entry.circleName}
          label={`Your message to ${entry.circleName}`}
          initial={warmFirstCircleMessage({ company, circleName: entry.circleName, roleTitle, origin })}
        />
      ))}
      <p className="mt-2 text-g-meta text-g-ink-2">
        <Link href="/circles" className="underline underline-offset-[3px] hover:text-g-ink">Open Circles</Link>
      </p>
    </div>
  );
}
