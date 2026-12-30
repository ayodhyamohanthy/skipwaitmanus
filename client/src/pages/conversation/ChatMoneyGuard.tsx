// D-490 B4-5: the recipient's one-tap notice and the sender's reminder for a
// chat message that asks the other person for money. The server flags the
// message on read (shared/chatMoneyGuard.ts, CHAT_MONEY_GUARD_ENABLED true); the
// reminder runs on the same local rule before sending. No message text leaves
// the page, and the report goes through the existing POST /api/safety-reports.
import { useState } from "react";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal";
import { readApiJson } from "@/lib/apiResponse";
import { CHAT_MONEY_GUARD_ENABLED, isChatMoneyRequest } from "@shared/chatMoneyGuard";

export const CHAT_MONEY_NOTICE = "SkipWait referrers never ask for money";
export const CHAT_MONEY_REMINDER = "SkipWait referrers never ask for money — a request for payment may be reported.";
const REPORT_REASON = "Asked for or offered money";
const REPORT_ERROR = "We could not file this report. Try again in a moment.";

type NoticeProps = {
  messageId: number;
  referralRequestId?: number;
  reportedUserId?: number;
};

/** Shown under the other person's flagged message: the rule plus one-tap report. */
export function ChatMoneyNotice({ messageId, referralRequestId, reportedUserId }: NoticeProps) {
  const { getToken } = useAuth();
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState("");

  const report = async () => {
    if (state === "sending" || state === "sent") return;
    setState("sending"); setError("");
    try {
      const token = await getToken();
      const response = await fetch("/api/safety-reports", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          reason: REPORT_REASON,
          messageId,
          ...(referralRequestId ? { referralRequestId } : {}),
          ...(reportedUserId ? { reportedUserId } : {}),
        }),
      });
      const payload = await readApiJson<{ report?: { reference?: string }; error?: string }>(response, REPORT_ERROR);
      if (!response.ok) throw new Error(payload.error || REPORT_ERROR);
      setState("sent");
    } catch (reason) {
      setState("error");
      setError(reason instanceof Error && reason.message ? reason.message : REPORT_ERROR);
    }
  };

  return (
    <div data-testid="chat-money-notice" className="mt-2 flex flex-wrap items-center gap-2 text-g-meta text-g-ink-2">
      <span>{CHAT_MONEY_NOTICE}</span>
      {state === "sent" ? (
        <span role="status" className="text-g-ink">Reported. Thank you.</span>
      ) : (
        <GoalButton size="xs" variant="ghost" busy={state === "sending"} busyLabel="Reporting…" onClick={() => { void report(); }}>Report</GoalButton>
      )}
      {state === "error" ? <span role="alert" className="text-g-ink">{error}</span> : null}
    </div>
  );
}

/** Shown under the composer when the draft asks for payment (switch on). */
export function ChatMoneyReminder({ draft }: { draft: string }) {
  if (!CHAT_MONEY_GUARD_ENABLED || !isChatMoneyRequest(draft)) return null;
  return <p data-testid="chat-money-reminder" className="mt-2 text-g-meta text-g-ink-2">{CHAT_MONEY_REMINDER}</p>;
}
