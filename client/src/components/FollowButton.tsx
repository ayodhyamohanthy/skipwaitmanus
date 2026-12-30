import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal";
import { readApiJson } from "@/lib/apiResponse";
import { cn } from "@/lib/utils";

type FollowState = { followers: number; followingCount: number; isFollowingViewer: boolean; isFollowingTarget: boolean; isMutual: boolean; joinedMonthYear: string };

const LOAD_ERROR = "We could not load your follow status.";
const UPDATE_ERROR = "We could not save this follow";

/**
 * Follow / Following for one member, wired to the session-gated follow routes.
 * Follow-state is read on mount (and whenever the target changes); the toggle
 * posts and only replaces the shown state when the server confirms it, so a
 * failed save keeps what the member last saw and says so in plain words.
 */
export function FollowButton({ targetUserId, compact, showCounts = true, onMutualChange }: { targetUserId: number; compact?: boolean; showCounts?: boolean; onMutualChange?: (isMutual: boolean) => void }) {
  const { isSignedIn, getToken } = useAuth();
  const [state, setState] = useState<FollowState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const onMutualChangeRef = useRef(onMutualChange);
  onMutualChangeRef.current = onMutualChange;

  const authedFetch = async (path: string, init?: RequestInit) => {
    const token = await getToken();
    try {
      return await fetch(path, { ...init, credentials: "include", headers: { ...(init?.headers ?? {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    } catch { throw new Error("We could not reach skipwait.me. Check your connection and try again."); }
  };

  useEffect(() => {
    let active = true;
    setState(null); setError(""); setLoadError("");
    void fetch(`/api/users/${targetUserId}/follow-state`, { credentials: "include" }).then(async response => {
      const payload = await readApiJson<FollowState & { viewerSignedIn?: boolean; error?: string }>(response, LOAD_ERROR);
      if (!response.ok) throw new Error(LOAD_ERROR);
      if (!active) return;
      const next: FollowState = {
        followers: payload.followers ?? 0,
        followingCount: payload.followingCount ?? 0,
        isFollowingViewer: payload.isFollowingViewer ?? false,
        isFollowingTarget: payload.isFollowingTarget ?? false,
        isMutual: payload.isMutual ?? false,
        joinedMonthYear: payload.joinedMonthYear ?? "",
      };
      setState(next);
      onMutualChangeRef.current?.(next.isMutual);
    }).catch(() => { if (active) setLoadError(LOAD_ERROR); });
    return () => { active = false; };
  }, [targetUserId]);

  const toggle = async () => {
    if (!isSignedIn || busy || !state) return;
    setBusy(true); setError("");
    try {
      const response = await authedFetch(`/api/users/${targetUserId}/follow`, { method: state.isFollowingViewer ? "DELETE" : "POST" });
      const payload = await readApiJson<FollowState & { following: boolean; error?: string }>(response, UPDATE_ERROR);
      if (!response.ok) throw new Error(payload.error || UPDATE_ERROR);
      const next: FollowState = {
        ...state,
        followers: payload.followers ?? state.followers,
        followingCount: payload.followingCount ?? state.followingCount,
        isFollowingViewer: payload.following ?? payload.isFollowingViewer ?? !state.isFollowingViewer,
        isFollowingTarget: payload.isFollowingTarget ?? state.isFollowingTarget,
        isMutual: payload.isMutual ?? state.isMutual,
        joinedMonthYear: payload.joinedMonthYear || state.joinedMonthYear,
      };
      setState(next);
      onMutualChangeRef.current?.(next.isMutual);
    } catch (reason) { setError(reason instanceof Error ? reason.message : UPDATE_ERROR); }
    finally { setBusy(false); }
  };

  if (loadError) return <p role="status" data-skipwait-follow-error className="text-g-meta text-g-ink-2">{loadError}</p>;
  if (!state) return null;

  const mutualLine = state.isMutual ? "You follow each other" : state.isFollowingTarget ? "Follows you" : "";
  return <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1" data-skipwait-follow="row">
    {showCounts ? (
      <span className="text-g-meta text-g-ink-2">
        <strong className="font-semibold text-g-ink">{state.followers}</strong> follower{state.followers === 1 ? "" : "s"}
        {state.joinedMonthYear ? <span className="hidden gdesk:inline"> · Joined {state.joinedMonthYear}</span> : null}
      </span>
    ) : null}
    {mutualLine ? <span data-skipwait-follow-mutual className="text-g-meta text-g-ink-2">{mutualLine}</span> : null}
    {isSignedIn ? (
      <GoalButton
        type="button"
        variant="outline"
        size={compact ? "xs" : "sm"}
        touch="large"
        busy={busy}
        busyLabel="Saving…"
        aria-pressed={state.isFollowingViewer}
        data-skipwait-follow-state={state.isFollowingViewer ? "following" : "not-following"}
        onClick={() => { void toggle(); }}
        className={cn(state.isFollowingViewer && "border-g-control-edge bg-g-surface-selected")}
      >{state.isFollowingViewer ? "Following" : "Follow"}</GoalButton>
    ) : null}
    {error ? <span role="alert" className="text-g-meta text-destructive">{error}</span> : null}
  </div>;
}
