// NO-SHOW-call-ui (D-1141, D-1318): the person screen for agreeing a call on an accepted referral.
//
// The no-show ladder is live (NO_SHOW_BAN_ENABLED=true) and the consequence is already shown to both
// sides before they commit (NoShowConsequence). This panel is the missing carrier over the five
// existing person routes in server/noShowRoutes.ts: list calls, propose a time (future, 10-120
// minutes), confirm or decline the other side's proposal, mark the viewer's own attendance after
// the start time, and report a missed call. Every rule stays on the server: the client never
// re-implements the 15-minute grace, the 14-day window or the attendance rule, and it shows every
// refusal sentence the server answers in its own words.
//
// Goal tokens only (no kit or ui import), no primary black commit (the page keeps its own one).
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { useAuth } from "@/_core/auth";
import { GoalButton, GoalTextInput, useOnlineStatus } from "@/components/goal";
import { readApiJson } from "@/lib/apiResponse";
import { formatDayTime } from "@/lib/displayPrefs";
import { useNoShowBan } from "@/lib/noShowBan";
import { cn } from "@/lib/utils";
import { NO_SHOW_CONSEQUENCE_REFERRER, NO_SHOW_CONSEQUENCE_SEEKER } from "@shared/noShowPolicy";

export type ReferralCallViewer = "seeker" | "referrer";

export type ReferralCallPanelProps = {
  requestId: number;
  viewer: ReferralCallViewer;
  /** The signed-in participant's numeric account id when the page knows it. */
  viewerId?: number | null;
  /** The other participant's numeric account id when the page knows it instead (the seeker page has its referrerId). */
  otherPartyId?: number | null;
  className?: string;
};

const callStatusSchema = z.enum(["proposed", "confirmed", "declined", "cancelled"]);
const attendanceSchema = z.enum(["pending", "attended", "missed"]);

export const referralCallSchema = z.object({
  id: z.number().int(),
  startsAt: z.string().refine(value => !Number.isNaN(new Date(value).getTime()), "Invalid call start time"),
  minutes: z.number().int(),
  status: callStatusSchema,
  proposedByUserId: z.number().int(),
  seekerAttendance: attendanceSchema,
  referrerAttendance: attendanceSchema,
});
export type ReferralCall = z.infer<typeof referralCallSchema>;
type CallStatus = z.infer<typeof callStatusSchema>;
type Attendance = z.infer<typeof attendanceSchema>;

const callsResponseSchema = z.object({ calls: z.array(referralCallSchema) });
const proposeResponseSchema = z.object({ callId: z.number().int() });
const respondResponseSchema = z.object({ status: callStatusSchema });
const attendanceResponseSchema = z.object({ attendance: attendanceSchema });
const noShowResponseSchema = z.object({ reportId: z.number().int(), reference: z.string(), suspended: z.boolean() });
const errorSchema = z.object({ error: z.string() });

type GetToken = () => Promise<string | null | undefined>;
type ApiResult<T> = { ok: true; value: T } | { ok: false; message: string };
type Parse<T> = (payload: Record<string, unknown>) => T | null;

export const referralCallsPath = (requestId: number): string => `/api/referrals/${requestId}/calls`;
export const referralCallRespondPath = (callId: number): string => `/api/referral-calls/${callId}/respond`;
export const referralCallAttendancePath = (callId: number): string => `/api/referral-calls/${callId}/attendance`;
export const noShowReportPath = "/api/safety-reports/no-show";

const LOAD_FAILED = "We could not load the calls";
const PROPOSE_FAILED = "We could not propose that call";
const RESPOND_FAILED = "We could not record your answer";
const ATTENDANCE_FAILED = "We could not record that";
const REPORT_FAILED = "We could not file this report";
const NETWORK_ERROR = "We couldn’t reach skipwait.me. Check your connection and try again.";
const MALFORMED_ERROR = "We could not read the answer from skipwait.me. Try again in a moment.";

const STATUS_LABEL: Record<CallStatus, string> = {
  proposed: "Proposed",
  confirmed: "Confirmed",
  declined: "Declined",
  cancelled: "Cancelled",
};

const ATTENDANCE_LABEL: Record<Attendance, string> = {
  pending: "Not marked",
  attended: "Attended",
  missed: "Missed",
};

/** The reporter's consequence, in the policy's terms (D-1141 (2), (5)); the reported person's warning is the policy constant. */
const REPORTER_CONSEQUENCE_LINE =
  "Filing this report suspends the other person’s account while we check, and bans it for good if the report holds. If the report does not hold, the report counts against you.";

async function apiRequest<T>(
  url: string,
  init: RequestInit,
  getToken: GetToken,
  parse: Parse<T>,
  fallback: string,
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    const token = await getToken();
    response = await fetch(url, {
      credentials: "include",
      cache: "no-store",
      ...init,
      headers: { ...(init.headers ?? {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  } catch {
    return { ok: false, message: NETWORK_ERROR };
  }
  let payload: Record<string, unknown> | null = null;
  try {
    payload = await readApiJson<Record<string, unknown>>(response, fallback);
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const parsed = payload ? errorSchema.safeParse(payload) : null;
    return { ok: false, message: parsed?.success ? parsed.data.error : fallback };
  }
  const value = payload ? parse(payload) : null;
  return value === null ? { ok: false, message: MALFORMED_ERROR } : { ok: true, value };
}

const parseCalls: Parse<{ calls: ReferralCall[] }> = payload => {
  const parsed = callsResponseSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
};
const parsePropose: Parse<{ callId: number }> = payload => {
  const parsed = proposeResponseSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
};
const parseRespond: Parse<{ status: CallStatus }> = payload => {
  const parsed = respondResponseSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
};
const parseAttendance: Parse<{ attendance: Attendance }> = payload => {
  const parsed = attendanceResponseSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
};
const parseNoShow: Parse<{ reportId: number; reference: string; suspended: boolean }> = payload => {
  const parsed = noShowResponseSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
};

const JSON_HEADERS = { "Content-Type": "application/json" };

type ProposalSide = "you" | "other" | "unknown";

/**
 * Who proposed this call, from the viewer's own id when the page knows it, else from the other
 * participant's id (the seeker page knows its referrerId). Never renders either id.
 */
function proposalSide(call: ReferralCall, viewer: ReferralCallViewer, viewerId?: number | null, otherPartyId?: number | null): ProposalSide {
  if (typeof viewerId === "number" && Number.isFinite(viewerId)) return call.proposedByUserId === viewerId ? "you" : "other";
  if (viewer === "seeker" && typeof otherPartyId === "number" && Number.isFinite(otherPartyId)) return call.proposedByUserId === otherPartyId ? "other" : "you";
  return "unknown";
}

const proposalLine = (side: ProposalSide): string =>
  side === "you" ? "Proposed by you" : side === "other" ? "Proposed by the other person" : "Proposed";

/** Renders nothing while the ladder is off, with no hooks or requests. */
export function ReferralCallPanel(props: ReferralCallPanelProps) {
  const enabled = useNoShowBan();
  if (!enabled) return null;
  return <ActiveReferralCallPanel {...props} />;
}

function ActiveReferralCallPanel({ requestId, viewer, viewerId, otherPartyId, className }: ReferralCallPanelProps) {
  const { getToken } = useAuth();
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const online = useOnlineStatus();
  const headingId = useId();
  const whenId = useId();
  const minutesId = useId();
  const detailsId = useId();
  const proposeFormId = useId();
  const reportGroupId = useId();

  const [calls, setCalls] = useState<ReferralCall[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ scope: string; message: string } | null>(null);
  const [proposeOpen, setProposeOpen] = useState(false);
  const [startsAt, setStartsAt] = useState("");
  const [minutes, setMinutes] = useState("15");
  const [reportCallId, setReportCallId] = useState<number | null>(null);
  const [reportDetails, setReportDetails] = useState("");
  const [reportResult, setReportResult] = useState<{ callId: number; reportId: number; reference: string; suspended: boolean } | null>(null);
  const [reportedCallIds, setReportedCallIds] = useState<number[]>([]);
  const mounted = useRef(true);
  const generation = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; generation.current += 1; };
  }, []);

  // Another referral is another panel: nothing from the previous request carries over.
  useEffect(() => {
    setCalls(null); setLoading(true); setLoadError(""); setActionError(null);
    setProposeOpen(false); setStartsAt(""); setMinutes("15");
    setReportCallId(null); setReportDetails(""); setReportResult(null); setReportedCallIds([]);
  }, [requestId]);

  useEffect(() => {
    if (!online) return;
    const current = ++generation.current;
    setLoading(true);
    setLoadError("");
    void apiRequest(referralCallsPath(requestId), { method: "GET" }, getTokenRef.current, parseCalls, LOAD_FAILED).then(result => {
      if (!mounted.current || current !== generation.current) return;
      if (result.ok) {
        setCalls(result.value.calls);
        setLoadError("");
      } else {
        setLoadError(result.message);
      }
      setLoading(false);
    });
    return () => { generation.current += 1; };
  }, [requestId, attempt, online]);

  const refresh = () => setAttempt(value => value + 1);
  const fail = (scope: string, message: string) => setActionError({ scope, message });
  const clear = () => setActionError(null);
  const otherBusyReason = (scope: string): string | undefined =>
    !online ? "You’re offline" : busy !== null && busy !== scope ? "Saving…" : undefined;

  const submitPropose = async () => {
    if (busy) return;
    const scope = "propose";
    clear();
    const when = new Date(startsAt);
    if (!startsAt || Number.isNaN(when.getTime())) { fail(scope, "Pick the date and time of the call."); return; }
    const duration = Number(minutes);
    if (!Number.isInteger(duration) || duration < 10 || duration > 120) { fail(scope, "Pick a call between 10 and 120 minutes."); return; }
    setBusy(scope);
    const result = await apiRequest(
      referralCallsPath(requestId),
      { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ startsAt: when.toISOString(), minutes: duration }) },
      getTokenRef.current,
      parsePropose,
      PROPOSE_FAILED,
    );
    if (!mounted.current) return;
    setBusy(null);
    if (!result.ok) { fail(scope, result.message); return; }
    setProposeOpen(false);
    setStartsAt("");
    setMinutes("15");
    refresh();
  };

  const respond = async (callId: number, accept: boolean) => {
    if (busy) return;
    const scope = `respond:${callId}`;
    clear();
    setBusy(scope);
    const result = await apiRequest(
      referralCallRespondPath(callId),
      { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ accept }) },
      getTokenRef.current,
      parseRespond,
      RESPOND_FAILED,
    );
    if (!mounted.current) return;
    setBusy(null);
    if (!result.ok) { fail(scope, result.message); return; }
    refresh();
  };

  const markAttendance = async (callId: number, attended: boolean) => {
    if (busy) return;
    const scope = `attendance:${callId}`;
    clear();
    setBusy(scope);
    const result = await apiRequest(
      referralCallAttendancePath(callId),
      { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ attended }) },
      getTokenRef.current,
      parseAttendance,
      ATTENDANCE_FAILED,
    );
    if (!mounted.current) return;
    setBusy(null);
    if (!result.ok) { fail(scope, result.message); return; }
    refresh();
  };

  const sendReport = async (callId: number) => {
    if (busy) return;
    const scope = `report:${callId}`;
    clear();
    setBusy(scope);
    const details = reportDetails.trim();
    const body = details
      ? { referralRequestId: requestId, callId, reporterWasThere: true, details }
      : { referralRequestId: requestId, callId, reporterWasThere: true };
    const result = await apiRequest(
      noShowReportPath,
      { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) },
      getTokenRef.current,
      parseNoShow,
      REPORT_FAILED,
    );
    if (!mounted.current) return;
    setBusy(null);
    if (!result.ok) { fail(scope, result.message); return; }
    setReportCallId(null);
    setReportDetails("");
    setReportedCallIds(current => (current.includes(callId) ? current : [...current, callId]));
    setReportResult({ callId, reportId: result.value.reportId, reference: result.value.reference, suspended: result.value.suspended });
    refresh();
  };

  const consequence = viewer === "seeker" ? NO_SHOW_CONSEQUENCE_SEEKER : NO_SHOW_CONSEQUENCE_REFERRER;
  const nowMs = Date.now();

  return (
    <section aria-labelledby={headingId} data-testid="referral-call-panel" className={cn("mt-6 border-t border-g-hairline pt-4", className)}>
      <h2 id={headingId} className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Calls</h2>
      <p className="mt-2 text-pretty text-g-meta text-g-ink-2">Either of you can propose a call. It becomes a fact once the other person confirms it.</p>

      {!online ? (
        <p role="status" className="mt-2 text-pretty text-g-meta text-g-ink-2">
          {calls === null ? "You’re offline. Reconnect to see and manage calls." : "You’re offline. Your changes can send once you’re back online."}
        </p>
      ) : null}

      {loadError ? (
        <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-g-meta text-g-ink-2">
          <span>{loadError}</span>
          <GoalButton size="xs" variant="ghost" busy={loading} busyLabel="Trying again…" disabledReason={online ? undefined : "You’re offline"} onClick={() => { setLoadError(""); refresh(); }}>Try again</GoalButton>
        </div>
      ) : null}

      {calls === null && loading && online && !loadError ? (
        <p role="status" className="mt-2 text-g-meta text-g-ink-2">Loading calls…</p>
      ) : null}

      {calls !== null && calls.length === 0 ? (
        <p className="mt-2 text-g-meta text-g-ink-2">No call agreed yet.</p>
      ) : null}

      {calls !== null && calls.length > 0 ? (
        <ul className="mt-3" data-testid="referral-calls-list">
          {calls.map(call => {
            const side = proposalSide(call, viewer, viewerId, otherPartyId);
            const startPassed = nowMs >= new Date(call.startsAt).getTime();
            const ownAttendance = viewer === "seeker" ? call.seekerAttendance : call.referrerAttendance;
            const otherAttendance = viewer === "seeker" ? call.referrerAttendance : call.seekerAttendance;
            const when = formatDayTime(call.startsAt) ?? call.startsAt;
            const itemError = actionError && (
              actionError.scope === `respond:${call.id}` ||
              actionError.scope === `attendance:${call.id}` ||
              actionError.scope === `report:${call.id}`
            ) ? actionError.message : null;
            const reportOpen = reportCallId === call.id;
            const reportAlreadyFiled = reportedCallIds.includes(call.id);
            return (
              <li key={call.id} data-testid="referral-call" className="border-b border-g-hairline py-3 last:border-b-0">
                <p className="flex flex-wrap items-baseline gap-x-2 text-g-label text-g-ink">
                  <time dateTime={call.startsAt}>{when}</time>
                  <span className="text-g-meta text-g-ink-2">· {call.minutes} min</span>
                </p>
                <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-g-meta text-g-ink-2">
                  <span>{STATUS_LABEL[call.status]}</span>
                  <span>{proposalLine(side)}</span>
                </p>
                <p className="mt-1 text-g-meta text-g-ink-2"><span>You: {ATTENDANCE_LABEL[ownAttendance]}</span></p>
                {ownAttendance !== "pending" ? (
                  <p className="mt-1 text-g-meta text-g-ink-2"><span>The other person: {ATTENDANCE_LABEL[otherAttendance]}</span></p>
                ) : null}

                {call.status === "proposed" && side === "other" ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <GoalButton
                      variant="outline"
                      size="sm"
                      busy={busy === `respond:${call.id}`}
                      busyLabel="Saving…"
                      disabledReason={otherBusyReason(`respond:${call.id}`)}
                      onClick={() => { void respond(call.id, true); }}
                    >Confirm</GoalButton>
                    <GoalButton
                      variant="ghost"
                      size="sm"
                      busy={busy === `respond:${call.id}`}
                      busyLabel="Saving…"
                      disabledReason={otherBusyReason(`respond:${call.id}`)}
                      onClick={() => { void respond(call.id, false); }}
                    >Decline</GoalButton>
                  </div>
                ) : null}

                {call.status === "proposed" && side === "you" ? (
                  <p className="mt-1 text-g-meta text-g-ink-3">Waiting for the other person to confirm.</p>
                ) : null}

                {call.status === "confirmed" && startPassed && ownAttendance === "pending" ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <GoalButton
                      variant="outline"
                      size="sm"
                      busy={busy === `attendance:${call.id}`}
                      busyLabel="Saving…"
                      disabledReason={otherBusyReason(`attendance:${call.id}`)}
                      onClick={() => { void markAttendance(call.id, true); }}
                    >I attended</GoalButton>
                    <GoalButton
                      variant="ghost"
                      size="sm"
                      busy={busy === `attendance:${call.id}`}
                      busyLabel="Saving…"
                      disabledReason={otherBusyReason(`attendance:${call.id}`)}
                      onClick={() => { void markAttendance(call.id, false); }}
                    >I missed it</GoalButton>
                  </div>
                ) : null}

                {call.status === "confirmed" && startPassed && !reportAlreadyFiled && !reportOpen ? (
                  <div className="mt-2">
                    <GoalButton
                      variant="ghost"
                      flush
                      size="sm"
                      aria-expanded={false}
                      aria-controls={reportGroupId}
                      disabledReason={otherBusyReason(`report:${call.id}`)}
                      onClick={() => { clear(); setReportDetails(""); setReportCallId(call.id); }}
                    >Report a missed call</GoalButton>
                  </div>
                ) : null}

                {reportOpen ? (
                  <div id={reportGroupId} role="group" aria-label="Report a missed call" className="mt-3 rounded-g-tile border border-g-hairline bg-g-surface-sunken p-3">
                    <p className="text-g-label text-g-ink">Report this missed call?</p>
                    <p className="mt-1 text-pretty text-g-meta text-g-ink-2">{consequence}</p>
                    <p className="mt-1 text-pretty text-g-meta text-g-ink-2">{REPORTER_CONSEQUENCE_LINE}</p>
                    <label htmlFor={detailsId} className="mt-2 block text-g-label text-g-ink">What happened (optional)</label>
                    <textarea
                      id={detailsId}
                      value={reportDetails}
                      onChange={event => setReportDetails(event.target.value)}
                      maxLength={2000}
                      rows={2}
                      className="mt-1 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-g-body text-g-ink placeholder:text-g-ink-3"
                    />
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <GoalButton variant="ghost" flush size="sm" onClick={() => { setReportCallId(null); setReportDetails(""); clear(); }}>Cancel</GoalButton>
                      <GoalButton
                        variant="outline"
                        size="sm"
                        busy={busy === `report:${call.id}`}
                        busyLabel="Sending…"
                        disabledReason={otherBusyReason(`report:${call.id}`)}
                        onClick={() => { void sendReport(call.id); }}
                      >Send report</GoalButton>
                    </div>
                  </div>
                ) : null}

                {itemError ? <p role="alert" className="mt-2 text-pretty text-g-meta font-semibold text-g-ink">{itemError}</p> : null}
                {reportResult?.callId === call.id ? (
                  <p role="status" className="mt-2 text-pretty text-g-meta text-g-ink-2">
                    Report filed. Reference {reportResult.reference} (report {reportResult.reportId}). {reportResult.suspended ? "Their account is suspended while we check." : "Nothing is suspended while we check both statements."}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {calls !== null && online ? (
        <div className="mt-3">
          {!proposeOpen ? (
            <GoalButton variant="outline" size="sm" aria-expanded={false} aria-controls={proposeFormId} onClick={() => { clear(); setProposeOpen(true); }}>Propose a call</GoalButton>
          ) : (
            <form id={proposeFormId} aria-label="Propose a call" onSubmit={event => { event.preventDefault(); void submitPropose(); }}>
              <p className="text-g-label text-g-ink">Propose a call</p>
              <div className="mt-2 grid gap-3">
                <div>
                  <label htmlFor={whenId} className="block text-g-label text-g-ink">Date and time</label>
                  <GoalTextInput id={whenId} type="datetime-local" value={startsAt} onChange={event => setStartsAt(event.target.value)} />
                </div>
                <div>
                  <label htmlFor={minutesId} className="block text-g-label text-g-ink">Minutes</label>
                  <GoalTextInput id={minutesId} type="number" min={10} max={120} step={5} value={minutes} onChange={event => setMinutes(event.target.value)} className="max-w-[8rem]" />
                  <p className="mt-1 text-g-meta text-g-ink-3">10 to 120 minutes.</p>
                </div>
              </div>
              {actionError?.scope === "propose" ? (
                <p role="alert" className="mt-2 text-pretty text-g-meta font-semibold text-g-ink">{actionError.message}</p>
              ) : null}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <GoalButton variant="ghost" flush size="sm" onClick={() => { setProposeOpen(false); clear(); }}>Cancel</GoalButton>
                <GoalButton
                  variant="outline"
                  size="sm"
                  type="submit"
                  busy={busy === "propose"}
                  busyLabel="Proposing…"
                  disabledReason={otherBusyReason("propose")}
                >Propose call</GoalButton>
              </div>
            </form>
          )}
        </div>
      ) : null}
    </section>
  );
}
