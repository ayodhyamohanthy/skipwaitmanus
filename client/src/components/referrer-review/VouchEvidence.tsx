// VOUCH-ui (D-572 §3.3, §3.4, §3.6): one shared evidence section for both
// referrer review surfaces. It reads the single evidence endpoint for the
// request and renders the send-time pinned work snapshot, the verified past
// employer domains (domain and date only, never an employment claim) and the
// opted-in AI summary when one exists. No score, ranking or verdict language;
// the raw resume and work email addresses never reach this component.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@/_core/auth";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalErrorState, GoalSkeletonRows } from "@/components/goal/GoalStates";
import { readApiJson } from "@/lib/apiResponse";
import { workKindLabel } from "@/components/profile/workItems";
import { reviewReadFailureMessage } from "./reviewReadFailure";
import { ASK_WORK_SECTION_TITLE, safeAskWorkUrl } from "@shared/askWorkItems";
import {
  VOUCH_AI_BRIEF_NOTE, VOUCH_AI_BRIEF_TITLE, VOUCH_AI_BRIEF_UNAVAILABLE,
  VOUCH_EVIDENCE_ENABLED, VOUCH_PAST_EMPLOYER_NOTE,
  vouchEvidencePath, vouchEvidenceResponseSchema, type VouchEvidenceResponse,
} from "@shared/vouchEvidence";

const FALLBACK = "We could not load the evidence.";

/** VOUCH_EVIDENCE_ENABLED is true (shared/vouchEvidence.ts:11); while it is false no UI renders and no request is made (D-572 §3.1). */
export function VouchEvidence({ requestId, className = "" }: { requestId: number; className?: string }) {
  if (!VOUCH_EVIDENCE_ENABLED) return null;
  return <VouchEvidencePanel requestId={requestId} className={className} />;
}

function VouchEvidencePanel({ requestId, className }: { requestId: number; className: string }) {
  const { getToken } = useAuth();
  const [evidence, setEvidence] = useState<VouchEvidenceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const token = await getToken();
      const response = await fetch(vouchEvidencePath(requestId), {
        credentials: "include", cache: "no-store",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const payload = await readApiJson<Record<string, unknown>>(response, FALLBACK.replace(/\.$/, ""));
      if (!response.ok) {
        const message = payload && typeof payload === "object" ? (payload as { error?: unknown }).error : undefined;
        throw new Error(typeof message === "string" && message ? message : FALLBACK);
      }
      const parsed = vouchEvidenceResponseSchema.safeParse(payload);
      if (!parsed.success) throw new Error(FALLBACK);
      setEvidence(parsed.data);
    } catch (reason) {
      setEvidence(null);
      setError(reviewReadFailureMessage(reason, FALLBACK));
    } finally { setLoading(false); }
  }, [getToken, requestId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const onOnline = () => { setOnline(true); void load(); };
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => { window.removeEventListener("online", onOnline); window.removeEventListener("offline", onOffline); };
  }, [load]);

  const wrapper = (children: ReactNode) => (
    <section aria-label="Evidence" className={`mt-5 border-t border-g-hairline pt-4 ${className}`.trim()}>
      <h3 className="text-g-meta uppercase tracking-[0.12em] text-g-ink-3">Evidence</h3>
      {children}
    </section>
  );

  if (!online) {
    return wrapper(<p role="status" className="mt-2 text-pretty text-g-meta text-g-ink-2">You&apos;re offline. Reconnect to see the evidence shared with this request.</p>);
  }
  if (loading && !evidence && !error) {
    return wrapper(<GoalSkeletonRows density="company" count={2} className="mt-3 px-0" />);
  }
  if (error || !evidence) {
    return wrapper(<GoalErrorState title={FALLBACK} body={error || "Check your connection and try again."} retry={{ label: "Try again", onClick: () => { void load(); } }} className="px-0" />);
  }

  const { pinnedWork, pastEmployers, aiBrief } = evidence;
  const showsBrief = aiBrief.state !== "not_requested";
  if (pinnedWork.length === 0 && pastEmployers.length === 0 && !showsBrief) {
    return wrapper(<p className="mt-2 text-pretty text-g-meta text-g-ink-3">No evidence was shared with this request.</p>);
  }

  return wrapper(
    <>
      {pinnedWork.length > 0 ? (
        <section aria-labelledby="vouch-pinned-h" className="mt-3">
          <h4 id="vouch-pinned-h" className="text-g-meta uppercase tracking-[0.12em] text-g-ink-3">{ASK_WORK_SECTION_TITLE}</h4>
          <p className="mt-1 text-pretty text-g-meta text-g-ink-3">Work the seeker chose to show with this request, from their own portfolio. It is what they sent — a later edit never rewrites it.</p>
          <ul className="mt-2 space-y-2">
            {pinnedWork.map((piece, pieceIndex) => {
              const href = safeAskWorkUrl(piece.url);
              return (
                <li key={`${pieceIndex}-${piece.title}`} className="flex items-start gap-3">
                  <span aria-hidden="true" className="text-g-meta text-g-ink-3"><GoalNum>{String(pieceIndex + 1).padStart(2, "0")}</GoalNum></span>
                  <span className="min-w-0">
                    {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="block truncate text-g-label text-g-ink underline underline-offset-2 max-gdesk:py-3">{piece.title}</a> : <span className="block truncate text-g-label text-g-ink">{piece.title}</span>}
                    <span className="text-g-meta text-g-ink-3">{workKindLabel(piece.kind)}{piece.source ? ` · ${piece.source}` : ""}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {pastEmployers.length > 0 ? (
        <section aria-labelledby="vouch-past-h" className="mt-4">
          <h4 id="vouch-past-h" className="text-g-meta uppercase tracking-[0.12em] text-g-ink-3">Verified past employer emails</h4>
          <ul className="mt-2 space-y-2">
            {pastEmployers.map(employer => (
              <li key={employer.emailDomain} className="text-g-label text-g-ink">
                {employer.companyName} · {employer.emailDomain} · <GoalNum className="text-g-ink-3">{employer.verifiedAt.slice(0, 10)}</GoalNum>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-pretty text-g-meta text-g-ink-3">{VOUCH_PAST_EMPLOYER_NOTE}</p>
        </section>
      ) : null}

      {showsBrief ? (
        <section aria-labelledby="vouch-brief-h" className="mt-4">
          <h4 id="vouch-brief-h" className="text-g-meta uppercase tracking-[0.12em] text-g-ink-3">{VOUCH_AI_BRIEF_TITLE}</h4>
          <p className="mt-1 text-pretty text-g-meta text-g-ink-3">{VOUCH_AI_BRIEF_NOTE}</p>
          {aiBrief.state === "pending" ? <p role="status" className="mt-2 text-pretty text-g-meta text-g-ink-2">Being prepared. Try again in a moment.</p> : null}
          {aiBrief.state === "unavailable" ? <p className="mt-2 text-pretty text-g-meta text-g-ink-2">{VOUCH_AI_BRIEF_UNAVAILABLE}</p> : null}
          {aiBrief.state === "ready" ? (
            <div className="mt-2 grid gap-3">
              {aiBrief.brief.matched.length > 0 ? (
                <div>
                  <p className="text-g-meta font-semibold text-g-ink">What lines up</p>
                  <ul className="mt-1 space-y-2">
                    {aiBrief.brief.matched.map((item, index) => (
                      <li key={index} className="text-g-meta text-g-ink-2"><span className="block text-g-label text-g-ink">{item.requirement}</span>{item.evidence}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {aiBrief.brief.gaps.length > 0 ? (
                <div>
                  <p className="text-g-meta font-semibold text-g-ink">Gaps</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-g-meta text-g-ink-2">
                    {aiBrief.brief.gaps.map((gap, index) => <li key={index}>{gap}</li>)}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
