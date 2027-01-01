// VERIFIED-history (D-553, packet docs/plans/DESK-strategy.md): /verified-history, the
// signed-in person's private verified work history and the link they choose to create.
// Private by default; a share link shows only employer names and verified date ranges, expires
// and can be revoked at once. Goal-native from the start (one goal line, one next step, one
// black commit); loading, signed-out, empty, error and offline states included.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalButton, GoalEmptyState, GoalNextStep, useOnlineStatus } from "@/components/goal";
import { referDoorHref } from "@/lib/referrerSignIn";
import { useGoalTitle } from "@/pages/goal/pageTitle";
import {
  VERIFIED_HISTORY_EXPIRY_DAYS, VERIFIED_HISTORY_LINK_RULE_LINE, VERIFIED_HISTORY_PRIVACY_LINE,
  verifiedHistoryRangeLabel, type VerifiedHistoryExpiryDays, type VerifiedHistoryMe,
} from "@shared/verifiedHistory";
import {
  VerifiedHistoryRequestError, createVerifiedHistoryShare, fetchVerifiedHistory, revokeVerifiedHistoryShare,
  verifiedHistoryErrorMessage, VERIFIED_HISTORY_LOAD_ERROR,
} from "./verifiedHistoryApi";

export const GOAL_PAGE = { goalLine: "Your verified work history." } as const;

type Load =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; data: VerifiedHistoryMe };

function expiryLabel(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
    : value;
}

function expiryDaysLabel(days: VerifiedHistoryExpiryDays): string {
  return days === 7 ? "7 days" : days === 90 ? "90 days" : "30 days";
}

export default function GoalVerifiedHistory() {
  useGoalTitle("Verified work history");
  const { isLoaded, isSignedIn } = useAuth();
  const online = useOnlineStatus();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [expiresInDays, setExpiresInDays] = useState<VerifiedHistoryExpiryDays>(30);
  const [busy, setBusy] = useState<"create" | "revoke" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const reload = useCallback(() => { setAttempt(value => value + 1); }, []);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    let live = true;
    setLoad(current => (current.state === "ready" ? current : { state: "loading" }));
    void fetchVerifiedHistory().then(data => {
      if (live) setLoad({ state: "ready", data });
    }, (error: unknown) => {
      if (!live) return;
      setLoad({ state: "error", message: error instanceof VerifiedHistoryRequestError
        ? verifiedHistoryErrorMessage(error) : VERIFIED_HISTORY_LOAD_ERROR });
    });
    return () => { live = false; };
  }, [isLoaded, isSignedIn, attempt]);

  const create = async () => {
    if (busy) return;
    setBusy("create");
    setActionError(null);
    setCopied(false);
    try {
      const data = await createVerifiedHistoryShare(expiresInDays);
      setLoad({ state: "ready", data });
    } catch (error) {
      setActionError(verifiedHistoryErrorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const revoke = async () => {
    if (busy) return;
    setBusy("revoke");
    setActionError(null);
    setCopied(false);
    try {
      const data = await revokeVerifiedHistoryShare();
      setLoad({ state: "ready", data });
    } catch (error) {
      setActionError(verifiedHistoryErrorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setActionError(null);
    } catch {
      setCopied(false);
      setActionError("Copy is unavailable in this browser. Select the link and copy it.");
    }
  };

  const header = (
    <header>
      <h1 className="text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
      <p className="mt-2 text-g-body text-g-ink-2">Each company you proved with a work-email code, with the dates of that proof. Private by default.</p>
    </header>
  );

  const frame = (body: ReactNode) => (
    <div data-skipwait-screen="verified-history" data-goal-page="verified-history" className="g-scope mx-auto w-full max-w-xl pb-10">
      <div className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">{header}</div>
      {!online ? <p role="status" className="mx-4 mt-4 text-g-meta text-g-ink-2 gdesk:mx-5">You’re offline. Changes cannot be saved until you reconnect.</p> : null}
      <div className="mx-4 my-5 gdesk:mx-5">{body}</div>
    </div>
  );

  if (isLoaded && !isSignedIn) {
    return frame(
      <GoalNextStep reason="Sign in with your work email to see the companies you proved.">
        <GoalButton variant="primary" asChild><Link href={referDoorHref("/verified-history")}>Sign in with your work email</Link></GoalButton>
      </GoalNextStep>,
    );
  }

  if (!isLoaded || load.state === "loading") {
    return frame(
      <GoalNextStep reason="Loading your verified work history…">
        <p role="status" className="mt-2 text-g-meta text-g-ink-2">Checking the companies you proved with a work-email code.</p>
        <GoalButton variant="primary" className="mt-4" busy busyLabel="Loading…">Loading…</GoalButton>
      </GoalNextStep>,
    );
  }

  if (load.state === "error") {
    return frame(
      <GoalNextStep reason="We could not load your verified work history right now.">
        <p role="alert" className="mt-2 text-g-meta text-g-ink-2">{load.message}</p>
        <GoalButton variant="primary" className="mt-4" onClick={reload}>Try again</GoalButton>
      </GoalNextStep>,
    );
  }

  const { entries, share } = load.data;
  if (entries.length === 0) {
    return frame(
      <>
        <GoalNextStep reason="Verify a work email to add your first company. Each company you prove appears here with the dates of that proof.">
          <GoalButton variant="primary" asChild><Link href={`/verify?returnTo=${encodeURIComponent("/verified-history")}`}>Verify your work email</Link></GoalButton>
        </GoalNextStep>
        <div className="mt-4">
          <GoalEmptyState title="No verified work history yet." body="Only companies you proved with a work-email code appear here." />
        </div>
      </>,
    );
  }

  const active = share.status === "active";
  const createReason = share.status === "revoked"
    ? "Your last share link was revoked and no longer works. Create a new one if you want to share again."
    : share.status === "expired"
      ? `Your last share link expired on ${expiryLabel(share.expiresAt ?? "")}. Create a new one to share again.`
      : "Your history is private. Create a link that shows only your employer names and verified date ranges — never your email, colleagues, requests or outcomes.";

  const nextStep = active && share.url
    ? (
      <GoalNextStep reason={`Your share link is active until ${expiryLabel(share.expiresAt ?? "")}. Anyone with it sees only the employer names and verified date ranges below.`}>
        <label className="mt-4 block text-g-label text-g-ink" htmlFor="verified-history-share-url">Share link</label>
        <input
          id="verified-history-share-url"
          readOnly
          value={share.url}
          onFocus={event => event.currentTarget.select()}
          className="mt-1 min-h-11 w-full min-w-0 rounded-g-control border border-g-control-edge bg-g-surface px-3 font-g-mono text-g-meta text-g-ink"
        />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <GoalButton variant="primary" onClick={() => { void copy(share.url ?? ""); }}>Copy link</GoalButton>
          <GoalButton variant="ghost" busy={busy === "revoke"} busyLabel="Revoking…" onClick={() => { void revoke(); }}>Revoke link</GoalButton>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <a href={share.url} target="_blank" rel="noopener noreferrer" className="g-hit text-g-meta text-g-ink underline underline-offset-[3px]">Open the shared page</a>
          <p role="status" className="text-g-meta text-g-ink-2">{copied ? "Link copied." : "Copy the link to share it. Revoking breaks it at once."}</p>
        </div>
        <p className="mt-2 text-g-meta text-g-ink-3">{VERIFIED_HISTORY_LINK_RULE_LINE}</p>
      </GoalNextStep>
    )
    : (
      <GoalNextStep reason={createReason}>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="verified-history-expiry" className="block text-g-label text-g-ink">Link expires after</label>
            <select
              id="verified-history-expiry"
              value={expiresInDays}
              disabled={busy !== null}
              onChange={event => {
                const next = Number(event.target.value);
                if (next === 7 || next === 30 || next === 90) setExpiresInDays(next);
              }}
              className="mt-1 min-h-11 rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink"
            >
              {VERIFIED_HISTORY_EXPIRY_DAYS.map(days => <option key={days} value={days}>{expiryDaysLabel(days)}</option>)}
            </select>
          </div>
          <GoalButton variant="primary" busy={busy === "create"} busyLabel="Creating…" onClick={() => { void create(); }}>Create share link</GoalButton>
        </div>
        <p className="mt-2 text-g-meta text-g-ink-3">{VERIFIED_HISTORY_LINK_RULE_LINE}</p>
      </GoalNextStep>
    );

  return frame(
    <>
      {nextStep}
      {actionError ? <p role="alert" className="mt-3 text-g-meta text-g-ink">{actionError}</p> : null}
      <section aria-labelledby="verified-history-list" className="mt-6">
        <h2 id="verified-history-list" className="text-g-heading text-g-ink">Verified companies</h2>
        <p className="mt-1 text-g-meta text-g-ink-2">{VERIFIED_HISTORY_PRIVACY_LINE}</p>
        <ul aria-label="Verified companies" className="mt-2 divide-y divide-g-hairline border-t border-g-hairline">
          {entries.map((entry, index) => (
            <li key={`${entry.companyName}-${entry.verifiedFrom}-${entry.verifiedUntil ?? "present"}-${index}`} className="py-4">
              <p className="flex items-center gap-2 text-g-meta text-g-ink-2">
                <span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-g-ink" />
                <span>Verified by work-email code</span>
              </p>
              <h3 className="mt-1 break-words text-g-heading text-g-ink">{entry.companyName}</h3>
              <p className="mt-1 text-g-label text-g-ink-2">{verifiedHistoryRangeLabel(entry)}</p>
            </li>
          ))}
        </ul>
      </section>
    </>,
  );
}
