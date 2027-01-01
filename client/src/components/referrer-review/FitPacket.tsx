// FIT-packet (D-553, packet docs/plans/DESK-strategy.md): the referrer's 30-second review facts.
// Shows what SkipWait checked versus what the seeker stated, and the deterministic field match only.
// No score, no ranking, no invented fact; goal-native and mounted only by the claimed review card.
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/_core/auth";
import { Check } from "lucide-react";
import { GoalErrorState, GoalSkeletonRows } from "@/components/goal";
import { readApiJson } from "@/lib/apiResponse";
import { isWorkEmailCodeRequired, notifyWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import { reviewReadFailureMessage } from "./reviewReadFailure";
import {
  FIT_PACKET_VOUCH_NOTE, fitPacketPath, fitPacketResponseSchema, type FitPacketResponse,
} from "@shared/fitPacket";

function Kicker({ children }: { children: string }) {
  return <p className="flex items-center gap-2 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3"><span className="h-1.5 w-1.5 rounded-full bg-g-ink" aria-hidden="true" />{children}</p>;
}

export function FitPacket({ requestId }: { requestId: number }) {
  const { getToken } = useAuth();
  const [packet, setPacket] = useState<FitPacketResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const token = await getToken();
      const response = await fetch(fitPacketPath(requestId), { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const payload = await readApiJson<Record<string, unknown>>(response, "We could not load the fit packet");
      // D-057: a referrer read refused for this session re-checks the verdict, so the page shows the step-up.
      if (isWorkEmailCodeRequired(response.status, payload)) notifyWorkEmailCodeRequired();
      if (!response.ok) {
        const message = payload && typeof payload === "object" ? (payload as { error?: unknown }).error : undefined;
        throw new Error(typeof message === "string" && message ? message : "We could not load the fit packet");
      }
      const parsed = fitPacketResponseSchema.safeParse(payload);
      if (!parsed.success) throw new Error("We could not load the fit packet");
      setPacket(parsed.data);
    } catch (reason) {
      setPacket(null);
      setError(reviewReadFailureMessage(reason, "We could not load the fit packet"));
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

  if (!online) {
    return (
      <section aria-label="Fit packet" className="g-scope mt-6 rounded-[10px] border border-g-hairline p-4">
        <Kicker>FIT PACKET</Kicker>
        <p role="status" className="mt-2 text-g-small text-g-ink-2">You&apos;re offline. Reconnect to see what SkipWait checked about this request.</p>
      </section>
    );
  }
  if (loading && !packet && !error) {
    return (
      <section aria-label="Fit packet" className="g-scope mt-6 rounded-[10px] border border-g-hairline p-4">
        <Kicker>FIT PACKET</Kicker>
        <GoalSkeletonRows density="company" count={2} className="mt-3 px-0" />
      </section>
    );
  }
  if (error || !packet) {
    return (
      <section aria-label="Fit packet" className="g-scope mt-6 rounded-[10px] border border-g-hairline p-4">
        <Kicker>FIT PACKET</Kicker>
        <GoalErrorState title="We could not load the fit packet." body={error || "Check your connection and try again."} retry={{ label: "Try again", onClick: () => { void load(); } }} className="px-0" />
      </section>
    );
  }

  return (
    <section aria-label="Fit packet" className="g-scope mt-6 rounded-[10px] border border-g-hairline p-4">
      <Kicker>FIT PACKET</Kicker>
      <p className="mt-2 text-g-label text-g-ink">{packet.roleTitle} · {packet.companyDomain}</p>

      <div className="mt-3 rounded-[10px] border border-g-hairline p-3">
        <p className="text-g-label text-g-ink">{packet.match.label}</p>
        <p className="mt-1 text-g-meta leading-[1.6] text-g-ink-2">{packet.match.detail}</p>
      </div>

      <div className="mt-3 grid gap-3 gdesk:grid-cols-2">
        <div>
          <p className="text-g-meta font-semibold text-g-ink">What SkipWait checked</p>
          {packet.verified.length === 0 ? (
            <p className="mt-1 text-g-meta text-g-ink-3">Nothing checked yet.</p>
          ) : (
            <ul className="mt-2 grid gap-1.5">
              {packet.verified.map(fact => (
                <li key={fact.key} className="flex items-start gap-2 text-g-meta leading-[1.5] text-g-ink-2">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-g-ink" aria-hidden="true" />
                  <span>{fact.label}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <p className="text-g-meta font-semibold text-g-ink">What the seeker stated</p>
          <ul className="mt-2 grid gap-1.5">
            {packet.claimed.map(fact => (
              <li key={fact.key} className="flex items-start gap-2 text-g-meta leading-[1.5] text-g-ink-2">
                <span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-g-ink-3" />
                <span>{fact.label}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <p className="mt-3 text-g-meta leading-[1.6] text-g-ink-3">{packet.noScoreNote}</p>
      <p className="mt-1 text-g-meta leading-[1.6] text-g-ink-3">{FIT_PACKET_VOUCH_NOTE}</p>
    </section>
  );
}
