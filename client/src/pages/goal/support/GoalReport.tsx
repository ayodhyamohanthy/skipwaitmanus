// Goal /report (D-048-p3-support, packet docs/plans/D-048-account.md): "Report a problem."
// The kit flow is kept exactly: the same 3 steps (reason, details, done), one
// black commit per step, the same POST /api/safety-reports body, the block of
// the other participant only with a conversation in context (POST /api/blocks
// after the report is filed), the urgent path and the honest support route.
// A refused report shows the server's own words and stays on the details step;
// a failure without server words, or a request that never reached the server,
// shows a fixed plain line with a next step (never the browser's raw error).
// A rejected report fetch is uncertain (review 6563041566): the response may
// have been lost after the server filed it, so the page says it could not
// confirm the report, never "not sent" or "filed", and routes to support
// before a resend, with no promise that doing so prevents a duplicate
// (review 6565471121). Any error on the details step carries that support route.
// "I feel unsafe" shows the emergency-services line before Submit (6563729015).
// A failed block keeps the filed report, says the block did not go through and
// offers a block-only retry (POST /api/blocks again, never a second report) or
// support; a rejected block fetch says only that the block could not be
// confirmed. Offline, the submit commit waits and names why, and nothing is sent.
// Review 6565471121: the copy states what the code does (the report is filed
// with a reference, a block can be placed, the reporter is not named) and makes
// no operational promise (review, timing, staff, notification, intervention).
// Review 6566372499: the "Also block this person" toggle is real only on the
// ?request=<id> branch; no product code builds that URL yet (the conversation
// pages link to a bare /report), so the no-context note claims no conversation
// entry and no support-performed block.
import { lazy, Suspense, useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowLeft, Ban, Check, ShieldAlert } from "lucide-react";
import { useAuth } from "@/_core/auth";
import { GoalButton, GoalNextStep, useOnlineStatus } from "@/components/goal";
import { referDoorHref } from "@/lib/referrerSignIn";
import { usePersistFn } from "@/hooks/usePersistFn";
import { readApiJson } from "@/lib/apiResponse";
import { cn } from "@/lib/utils";
import { REPORT_REASONS, reportReasonValue } from "./supportContent";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

const ReferrerPasskeySignInLink = lazy(() => import("../sign-in/ReferrerPasskeySignIn").then(module => ({ default: module.ReferrerPasskeySignInLink })));
const INLINE_LINK = "inline-flex min-h-11 items-center font-semibold text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";

export const GOAL_PAGE = { goalLine: "Report a problem." } as const;

const MAIN = "g-scope mx-auto flex w-full max-w-2xl flex-col bg-g-canvas px-4 py-6 font-g-sans text-g-ink gdesk:px-5 gdesk:py-7";
const OFFLINE_REASON = "You're offline. Reconnect to send your report.";
// Review 6562676959: fixed lines with a next step. Only the server's own
// refusal (its error field) is shown in its words.
const REPORT_FAILED = "We could not file this report. Try again in a moment, or contact support.";
// A rejected fetch does not prove the POST went unsent (the reply may be lost
// after the server filed it), so this neither says "not sent" nor "filed".
const REPORT_UNCONFIRMED = "We couldn't confirm your report reached SkipWait. Contact support before sending it again.";
const EMERGENCY = "If you're in immediate danger, contact local emergency services first.";
const BLOCK_FAILED = "Your report was filed, but the block did not go through. Try blocking again, or contact support.";
// A rejected block fetch proves neither that the server was unreachable nor
// that it did not receive the block (review 6565471121); blocks are idempotent,
// so a block-only retry stays.
// Review 6566372499: without ?request=<id> there is no block toggle, and no
// product link (the conversation pages link to a bare /report) supplies one, so
// this line neither points back to the conversation nor says support will block.
const NO_CONTEXT_BLOCK_NOTE = "Blocking isn't available on this report. You can still file it, keep the reference it gives you, and contact support with that reference.";
const BLOCK_NETWORK = "Your report was filed, but we couldn't confirm the block went through. Try blocking again.";

// A fetch that rejected: it may never have reached the server, or the server
// may have processed it and the response was lost. The caller cannot tell.
class Unreached extends Error {}
async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new Unreached();
  }
}

function requestIdFromUrl(): number | null {
  if (typeof window === "undefined") return null;
  const id = Number(new URLSearchParams(window.location.search).get("request"));
  return Number.isInteger(id) && id > 0 ? id : null;
}

function StepLabel({ step }: { step: number }) {
  return <p className="mt-6 text-g-meta text-g-ink-3">Step <span className="g-num">{step + 1}</span> of <span className="g-num">3</span></p>;
}

function Toggle({ pressed, onToggle, icon: Icon, title, hint }: { pressed: boolean; onToggle(): void; icon: typeof Ban; title: string; hint: string }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onToggle}
      className={cn("g-hit flex min-h-14 w-full items-center gap-3 rounded-g-control border p-4 text-left transition-colors duration-(--g-dur-hover)", pressed ? "border-g-ink bg-g-surface-selected" : "border-g-control-edge hover:bg-g-surface-hover")}
    >
      <Icon aria-hidden="true" className="size-5 shrink-0 text-g-ink" strokeWidth={1.75} />
      <span className="flex-1"><span className="block text-g-label text-g-ink">{title}</span><span className="block text-g-meta text-g-ink-2">{hint}</span></span>
      {pressed ? <Check aria-hidden="true" className="size-5 shrink-0 text-g-ink" strokeWidth={1.75} /> : null}
    </button>
  );
}

export default function GoalReport() {
  useGoalPageTitle("report");
  const [, go] = useLocation();
  const { isLoaded, isSignedIn, getToken, openSignIn } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const [step, setStep] = useState(0);
  const [reason, setReason] = useState<string>(REPORT_REASONS[0][0]);
  const [details, setDetails] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [reference, setReference] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [blockError, setBlockError] = useState("");
  const [blocking, setBlocking] = useState(false);

  // While auth is still resolving, show the page heading only: never a sign-in
  // prompt to someone who is about to read as signed in.
  if (!isLoaded) {
    return (
      <div data-skipwait-screen="report-loading" data-goal-page="report" aria-busy="true" className={MAIN}>
        <p className="text-g-meta text-g-ink-3">Report or block</p>
        <h1 className="mt-2 text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div data-skipwait-screen="report-sign-in" data-goal-page="report" className={MAIN}>
        <p className="text-g-meta text-g-ink-3">Report or block</p>
        <h1 className="mt-2 text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
        <p className="mt-2 text-g-body text-g-ink-2">Reporting is confidential. The other person isn&apos;t told who reported them.</p>
        <div className="mt-6">
          <GoalNextStep reason="Sign in to file a report.">
            {/* One button: a wrapping sign-in button would nest another <button>. */}
            <div className="mt-3"><GoalButton variant="primary" onClick={() => openSignIn()}>Sign in</GoalButton></div>
          </GoalNextStep>
          {/* D-716: a referrer reaching /report from an accepted conversation gets the work-email-only sign-in too. */}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <p className="text-g-meta leading-relaxed text-g-ink-3">
              Give referrals? You can <a href={referDoorHref("/report")} className={INLINE_LINK}>sign in with your work email</a>.
            </p>
            <Suspense fallback={null}><ReferrerPasskeySignInLink returnTo="/report" primary={false} /></Suspense>
          </div>
        </div>
      </div>
    );
  }

  const reportRequestId = requestIdFromUrl();
  const backTarget = reportRequestId ? `/conversation/${reportRequestId}` : "/requests";
  const backLabel = reportRequestId ? "Back to conversation" : "Back to requests";

  const headersFor = async () => {
    const token = await fetchToken();
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  };

  // Block only: re-calls POST /api/blocks for this conversation. Never files a
  // report; the filed report and its reference stay as they are.
  const block = async (headers: Record<string, string>) => {
    if (!reportRequestId) return;
    setBlocking(true); setBlockError("");
    try {
      const blockResponse = await send("/api/blocks", { method: "POST", credentials: "include", headers, body: JSON.stringify({ referralRequestId: reportRequestId }) });
      if (!blockResponse.ok) throw new Error(BLOCK_FAILED);
      setBlocked(true);
    } catch (blockReason) {
      setBlockError(blockReason instanceof Unreached ? BLOCK_NETWORK : BLOCK_FAILED);
    } finally {
      setBlocking(false);
    }
  };

  const retryBlock = async () => {
    if (blocking || blocked) return;
    await block(await headersFor());
  };

  const submit = async () => {
    if (!online) return;
    setSubmitting(true); setError("");
    let filed = false;
    try {
      const headers = await headersFor();
      const body: Record<string, unknown> = { reason: reportReasonValue(reason), details: details.trim() || undefined, urgent };
      if (reportRequestId) body.referralRequestId = reportRequestId;
      const response = await send("/api/safety-reports", { method: "POST", credentials: "include", headers, body: JSON.stringify(body) });
      type Payload = { report?: { reference?: string }; error?: string };
      if (!response.ok) {
        const refusal = await readApiJson<Payload>(response, REPORT_FAILED).catch((): Payload => ({}));
        throw new Error(typeof refusal.error === "string" && refusal.error.trim() ? refusal.error : REPORT_FAILED);
      }
      const payload = await readApiJson<Payload>(response, REPORT_FAILED);
      filed = true;
      setReference(payload.report?.reference ?? "");
      setStep(2);
      if (alsoBlock && reportRequestId) await block(headers);
    } catch (reason) {
      // Only a report that was not filed shows here; a filed one keeps step 2.
      if (!filed) setError(reason instanceof Unreached ? REPORT_UNCONFIRMED : reason instanceof Error && reason.message ? reason.message : REPORT_FAILED);
    } finally {
      setSubmitting(false);
    }
  };

  const timeline: ReadonlyArray<readonly [string, string]> = [
    ["Now", `Report received${reference ? ` · reference #${reference}` : ""}`],
    // Review 6565471121: no review, outcome notification or account action is
    // promised (no operations evidence); only what the code did, and a route.
    ["To add anything", "Contact support and quote your reference."],
  ];

  return (
    <div data-skipwait-screen="report" data-goal-page="report" className={cn(MAIN, !online && "pb-24 gdesk:pb-7")}>
      <button type="button" onClick={() => go(backTarget)} className="g-hit -ml-1 inline-flex items-center gap-1 self-start text-g-meta text-g-ink-2 hover:text-g-ink">
        <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={1.75} />{backLabel}
      </button>
      <h1 className="mt-4 text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
      <p className="mt-2 text-g-body text-g-ink-2">Reporting is confidential. The other person isn&apos;t told who reported them.</p>

      {step === 0 ? (
        <>
          <StepLabel step={0} />
          <h2 className="mt-1 text-g-heading text-g-ink">What&apos;s going on?</h2>
          <div className="mt-4 grid gap-2" role="radiogroup" aria-label="Report reason">
            {REPORT_REASONS.map(([title, hint]) => (
              <label key={title} className={cn("g-hit flex min-h-14 cursor-pointer items-center gap-3 rounded-g-control border p-4", reason === title ? "border-g-ink bg-g-surface-selected" : "border-g-control-edge hover:bg-g-surface-hover")}>
                <input type="radio" name="report-reason" checked={reason === title} onChange={() => setReason(title)} className="size-4 accent-g-ink" />
                <span><span className="block text-g-label text-g-ink">{title}</span>{hint ? <span className="block text-g-meta text-g-ink-2">{hint}</span> : null}</span>
              </label>
            ))}
          </div>
          <div className="mt-6">
            <GoalNextStep reason="Pick the closest reason. You can add details next.">
              <div className="mt-3"><GoalButton variant="primary" onClick={() => { setError(""); setStep(1); }}>Continue</GoalButton></div>
            </GoalNextStep>
          </div>
        </>
      ) : null}

      {step === 1 ? (
        <>
          <StepLabel step={1} />
          <h2 className="mt-1 text-g-heading text-g-ink">Add details</h2>
          <p className="mt-1 text-g-meta text-g-ink-2">Optional. Anything that explains what happened. Reason: {reason}.</p>
          <label className="mt-4 block">
            <span className="sr-only">Details</span>
            <textarea
              value={details}
              maxLength={2000}
              onChange={event => setDetails(event.target.value)}
              placeholder="What happened? Include anything that explains it."
              className="min-h-32 w-full rounded-g-control border border-g-control-edge bg-g-surface p-4 text-g-body text-g-ink placeholder:text-g-ink-3"
            />
          </label>
          <div className="mt-3 grid gap-2">
            {reportRequestId ? (
              <Toggle pressed={alsoBlock} onToggle={() => setAlsoBlock(!alsoBlock)} icon={Ban} title="Also block this person" hint="They can't message you or appear in your inbox. They aren't told." />
            ) : (
              <p className="flex items-start gap-2 border border-g-hairline p-4 text-g-meta text-g-ink-2">
                <Ban aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
                {NO_CONTEXT_BLOCK_NOTE}
              </p>
            )}
            <Toggle pressed={urgent} onToggle={() => setUrgent(!urgent)} icon={ShieldAlert} title="I feel unsafe" hint="Marks your report as urgent." />
          </div>
          {urgent ? <p className="mt-3 border border-g-control-edge p-4 text-g-label text-g-ink">{EMERGENCY}</p> : null}
          {error ? (
            <div className="mt-4">
              <p role="alert" className="text-g-label text-g-crimson">{error}</p>
              <div className="mt-3"><GoalButton variant="ghost" asChild><Link href="/support">Contact support</Link></GoalButton></div>
            </div>
          ) : null}
          <div className="mt-6">
            <GoalNextStep reason={reportRequestId && alsoBlock ? "We file the report first, then block this person." : "Submitting files your report with a reference."}>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <GoalButton
                  variant="primary"
                  busy={submitting}
                  busyLabel="Submitting…"
                  disabledReason={!online ? OFFLINE_REASON : undefined}
                  onClick={() => { void submit(); }}
                >
                  Submit report
                </GoalButton>
                <GoalButton variant="ghost" leadingIcon={ArrowLeft} onClick={() => { setError(""); setStep(0); }}>Back</GoalButton>
              </div>
              {!online ? <p className="mt-2 text-g-meta text-g-ink-2">Nothing is sent while you&apos;re offline; reconnect to send your report.</p> : null}
            </GoalNextStep>
          </div>
        </>
      ) : null}

      {step === 2 ? (
        <>
          <StepLabel step={2} />
          <h2 className="mt-1 text-g-heading text-g-ink">Thanks. Your report is filed.</h2>
          <p className="mt-1 text-g-body text-g-ink-2">{blocked ? "This person is blocked. " : ""}Here&apos;s where it stands:</p>
          <ol className="mt-4 grid gap-4 border-y border-g-hairline py-4">
            {timeline.map(([when, what], index) => (
              <li key={when} className="flex gap-3">
                <span aria-hidden="true" className={cn("mt-2 size-(--g-dot) shrink-0 rounded-full", index === 0 ? "bg-g-ink" : "border border-g-control-edge")} />
                <span><span className="block text-g-label text-g-ink">{when}</span><span className="block text-g-meta text-g-ink-2">{what}</span></span>
              </li>
            ))}
          </ol>
          {blockError ? (
            <div className="mt-4">
              <p role="alert" className="text-g-label text-g-crimson">{blockError}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <GoalButton variant="ghost" leadingIcon={Ban} busy={blocking} busyLabel="Blocking…" disabledReason={!online ? "You're offline. Reconnect to try blocking again." : undefined} onClick={() => { void retryBlock(); }}>Try blocking again</GoalButton>
                <GoalButton variant="ghost" asChild><Link href="/support">Contact support</Link></GoalButton>
              </div>
            </div>
          ) : null}
          {urgent ? <p className="mt-4 border border-g-control-edge p-4 text-g-label text-g-ink">{EMERGENCY}</p> : null}
          <div className="mt-6">
            <GoalNextStep reason="Keep your reference if you contact support about this report.">
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <GoalButton variant="primary" asChild><Link href="/requests">Back to requests</Link></GoalButton>
                {/* Blocking is self-serve only with a conversation in context; otherwise
                    the details step sends people to support, so that route stays here. */}
                {reportRequestId
                  ? <GoalButton variant="ghost" asChild><Link href="/settings">Manage blocked people</Link></GoalButton>
                  : <GoalButton variant="ghost" asChild><Link href="/support">Contact support</Link></GoalButton>}
              </div>
            </GoalNextStep>
          </div>
        </>
      ) : null}
    </div>
  );
}
