// The answer-time context (D-438, SEEKER-wait-ui): one quiet paragraph beside
// the cost line before Send, and on the seeker's own request once it has
// reached verified employees. It says what was measured (the median first
// answer over the window, after delivery), that an answer may be a decline and
// that it is not a deadline. It is never a control the send depends on: a
// failed, malformed or late read shows words, not a number, and nothing renders
// or is requested while COMPANY_RESPONSE_TIME_ENABLED is false.
import { useEffect, useRef, useState } from "react";
import { COMPANY_RESPONSE_TIME_ENABLED, COMPANY_RESPONSE_TIME_WINDOW_DAYS, formatCompanyResponseTimeDuration } from "@shared/companyResponseTime";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { useCompanyResponseTime, type AnswerTimeTarget } from "@/lib/companyResponseTimeApi";
import { useLanguage, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type CompanyResponseTimeProps =
  /** Composer: a directory company's slug, or null for a discovered/unlisted company (no read is made for it). */
  | { variant: "composer"; companySlug: string | null; companyName: string | null; className?: string }
  /**
   * Own request: `delivered` once verified employees can see it; `awaiting-coverage` while it waits for a first
   * employee, where no number is shown even if the company has history (the clock starts at delivery).
   */
  | { variant: "request"; requestId: number; companyName: string; phase: "delivered" | "awaiting-coverage"; className?: string };

const TEXT = "wrap-anywhere text-pretty text-g-meta text-g-ink-2";

/** True once the element has been on screen; without IntersectionObserver every card counts as visible. */
function useSeen<T extends Element>(skip: boolean) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(() => skip || typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (seen) return;
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setSeen(true); observer.disconnect(); }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [seen]);
  return { ref, seen };
}

export function CompanyResponseTime(props: CompanyResponseTimeProps) {
  if (!COMPANY_RESPONSE_TIME_ENABLED) return null;
  return <AnswerTime {...props} />;
}

function AnswerTime(props: CompanyResponseTimeProps) {
  const t = useT();
  const language = useLanguage();
  const { isLoaded, isSignedIn } = useAuth();
  const awaitingCoverage = props.variant === "request" && props.phase === "awaiting-coverage";
  const target: AnswerTimeTarget | null = props.variant === "composer"
    ? (props.companySlug ? { kind: "company", companySlug: props.companySlug } : null)
    : awaitingCoverage ? null : { kind: "request", requestId: props.requestId };
  // Only request cards wait to be seen: a list may hold many, the composer holds one.
  const { ref, seen } = useSeen<HTMLDivElement>(props.variant === "composer");
  const { active, query } = useCompanyResponseTime(target, { visible: seen });

  if (!isLoaded) return null;
  const line = (state: string, text: string, busy = false) => (
    <p data-testid="answer-time" data-state={state} aria-busy={busy || undefined} className={cn(TEXT, props.className)}>{text}</p>
  );

  let body: React.ReactNode;
  if (awaitingCoverage) {
    body = line("after-delivery", t("answerTime.startsAfterDelivery"));
  } else if (!active) {
    // Signed out, or a company outside the directory: neutral words, no request and no availability hint.
    body = props.variant === "composer" && (!isSignedIn || !props.companySlug) ? line("insufficient", t("answerTime.insufficient")) : null;
  } else if (query.isError) {
    // Checked before data: a number from an earlier successful read never outlives a failed refresh.
    body = (
      <div data-testid="answer-time-unavailable" className={cn("grid justify-items-start gap-1", props.className)}>
        <p role="status" className={TEXT}>{t("answerTime.unavailable")}</p>
        <GoalButton variant="ghost" size="sm" flush busy={query.isFetching} busyLabel={t("answerTime.retrying")} onClick={() => { void query.refetch(); }}>
          {t("answerTime.retry")}
        </GoalButton>
      </div>
    );
  } else if (query.data?.state === "shown") {
    body = line("shown", t("answerTime.shown", {
      windowDays: COMPANY_RESPONSE_TIME_WINDOW_DAYS,
      company: props.companyName ?? "",
      duration: formatCompanyResponseTimeDuration(query.data.medianHoursRoundedUp, language),
    }));
  } else if (query.data?.state === "insufficient") {
    body = line("insufficient", t("answerTime.insufficient"));
  } else {
    body = line("loading", t("answerTime.loading"), true);
  }

  if (props.variant === "composer") return <>{body}</>;
  return body ? <div ref={ref} data-request-id={props.requestId}>{body}</div> : null;
}
