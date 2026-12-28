// VERIFIED-history (D-553): /history/:token, the public page for a person's chosen share link.
// It shows only employer names and verified date ranges from work-email proofs — never an
// email, domain, person, colleague, request or outcome. Revoked, expired and unknown links
// get one honest unavailable state; a network error offers a retry.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRoute } from "wouter";
import { GoalButton, useOnlineStatus } from "@/components/goal";
import { useGoalTitle } from "@/pages/goal/pageTitle";
import { verifiedHistoryRangeLabel, type VerifiedHistoryEntry } from "@shared/verifiedHistory";
import {
  VerifiedHistoryRequestError, fetchPublicVerifiedHistory, verifiedHistoryErrorMessage,
  VERIFIED_HISTORY_UNAVAILABLE, VERIFIED_HISTORY_UNAVAILABLE_BODY,
} from "./verifiedHistoryApi";

export const GOAL_PAGE = { goalLine: "Verified work history." } as const;

type Load =
  | { state: "loading" }
  | { state: "unavailable" }
  | { state: "error"; message: string }
  | { state: "ready"; entries: VerifiedHistoryEntry[] };

export default function GoalVerifiedHistoryPublic() {
  useGoalTitle("Shared verified work history");
  const [, params] = useRoute("/history/:token");
  const token = typeof params?.token === "string" ? params.token : "";
  const online = useOnlineStatus();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => { setAttempt(value => value + 1); }, []);

  useEffect(() => {
    let live = true;
    setLoad({ state: "loading" });
    void fetchPublicVerifiedHistory(token).then(result => {
      if (!live) return;
      setLoad(result === null ? { state: "unavailable" } : { state: "ready", entries: result.entries });
    }, (error: unknown) => {
      if (!live) return;
      setLoad({ state: "error", message: error instanceof VerifiedHistoryRequestError
        ? verifiedHistoryErrorMessage(error) : "Check your connection and try again." });
    });
    return () => { live = false; };
  }, [token, attempt]);

  const frame = (children: ReactNode) => (
    <main data-skipwait-screen="verified-history-public" data-goal-page="verified-history-public" className="g-scope mx-auto w-full max-w-xl px-4 py-8 gdesk:px-5">
      {children}
    </main>
  );

  if (load.state === "loading") {
    return frame(
      <>
        <h1 className="text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
        <p role="status" className="mt-3 text-g-body text-g-ink-2">Loading the shared work history.</p>
      </>,
    );
  }

  if (load.state === "unavailable") {
    return frame(
      <>
        <h1 className="text-g-display text-g-ink">{VERIFIED_HISTORY_UNAVAILABLE}</h1>
        <p className="mt-2 text-g-body text-g-ink-2">{VERIFIED_HISTORY_UNAVAILABLE_BODY}</p>
        <p className="mt-4 text-g-meta text-g-ink-2"><a href="/" className="g-hit underline underline-offset-[3px] hover:text-g-ink">What is SkipWait?</a></p>
      </>,
    );
  }

  if (load.state === "error") {
    return frame(
      <>
        <h1 className="text-g-display text-g-ink">We could not load this shared work history.</h1>
        <p role="alert" className="mt-2 text-g-meta text-g-ink-2">{load.message}</p>
        {!online ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">You’re offline. Reconnect and try again.</p> : null}
        <GoalButton className="mt-4" variant="outline" onClick={reload}>Try again</GoalButton>
      </>,
    );
  }

  return frame(
    <article aria-labelledby="verified-history-shared-heading">
      <p className="flex items-center gap-2 text-g-meta text-g-ink-2">
        <span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-g-ink" />
        <span>Verified by work-email code</span>
      </p>
      <h1 id="verified-history-shared-heading" className="mt-2 text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
      <p className="mt-3 text-g-body text-g-ink-2">These companies were proved with a work-email code. Only the employer names and verified date ranges are shared.</p>
      {load.entries.length === 0
        ? <p role="status" className="mt-6 text-g-body text-g-ink-2">No verified companies to show.</p>
        : (
          <ul aria-label="Verified companies" className="mt-5 divide-y divide-g-hairline border-t border-g-hairline">
            {load.entries.map((entry, index) => (
              <li key={`${entry.companyName}-${entry.verifiedFrom}-${entry.verifiedUntil ?? "present"}-${index}`} className="py-4">
                <h2 className="break-words text-g-heading text-g-ink">{entry.companyName}</h2>
                <p className="mt-1 text-g-label text-g-ink-2">{verifiedHistoryRangeLabel(entry)}</p>
              </li>
            ))}
          </ul>
        )}
      <p className="mt-5 text-g-meta text-g-ink-2">No email, colleagues, requests or outcomes are shown.</p>
      <p className="mt-2 text-g-meta text-g-ink-2">
        <a href="/" className="g-hit underline underline-offset-[3px] hover:text-g-ink">What is SkipWait?</a>
      </p>
    </article>,
  );
}
