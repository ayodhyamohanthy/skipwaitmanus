import { useCallback, useEffect, useRef, useState } from "react";
import { formatCompanyResponseTimeDuration } from "@shared/companyResponseTime";
import {
  PUBLIC_PROOF_COPY, PUBLIC_PROOF_ENABLED, publicProofReportSchema, type PublicProofReport,
} from "@shared/publicProof";

type ProofState =
  | { status: "loading" }
  | { status: "hidden" }
  | { status: "ready"; report: PublicProofReport }
  | { status: "error"; offline: boolean };

const sourceClass = "mt-3 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3";
const bodyClass = "mt-3 text-g-small leading-[1.6] text-g-ink-2";

function Card({ testId, label, children }: { testId: string; label: string; children: React.ReactNode }) {
  return (
    <div data-testid={testId} className="rounded-[12px] border border-g-hairline p-5">
      <h3 className="font-g-mono text-[11px] font-medium uppercase tracking-[0.14em] text-g-ink-3">{label}</h3>
      {children}
    </div>
  );
}

function Heading() {
  return (
    <>
      <span className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">{PUBLIC_PROOF_COPY.kicker}</span>
      <h2 id="public-proof-heading" className="mt-4 text-[32px] font-semibold leading-[1.05] tracking-[-0.03em] gdesk:text-[44px]">{PUBLIC_PROOF_COPY.heading}</h2>
      <p className="mt-4 max-w-[560px] text-g-body leading-[1.6] text-g-ink-2">{PUBLIC_PROOF_COPY.lead}</p>
    </>
  );
}

/**
 * PROOF-public (D-088, D-426 floors): live public figures on the landing and how-it-works pages.
 * Reads GET /api/public-proof after mount (the prerendered HTML carries no stale copy), prints
 * each figure with its source and date, and shows an honest line, never a zero, below a floor.
 * A 404 (rollback switch off) renders nothing. Loading, offline and error states are explicit.
 */
export function PublicProof() {
  const [state, setState] = useState<ProofState>(PUBLIC_PROOF_ENABLED ? { status: "loading" } : { status: "hidden" });
  const alive = useRef(true);

  const load = useCallback(async () => {
    if (!PUBLIC_PROOF_ENABLED) { setState({ status: "hidden" }); return; }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setState({ status: "error", offline: true });
      return;
    }
    setState({ status: "loading" });
    try {
      const response = await fetch("/api/public-proof", { method: "GET", credentials: "omit", headers: { Accept: "application/json" } });
      if (response.status === 404) { if (alive.current) setState({ status: "hidden" }); return; }
      if (!response.ok) { if (alive.current) setState({ status: "error", offline: false }); return; }
      const parsed = publicProofReportSchema.safeParse(await response.json());
      if (!alive.current) return;
      setState(parsed.success ? { status: "ready", report: parsed.data } : { status: "error", offline: false });
    } catch {
      if (alive.current) setState({ status: "error", offline: typeof navigator !== "undefined" && navigator.onLine === false });
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; };
  }, [load]);

  // The prerendered HTML stays free of a "Loading…" placeholder; the bundle mounts and fills it.
  if (typeof window === "undefined" || state.status === "hidden") return null;

  return (
    <section aria-labelledby="public-proof-heading" data-testid="public-proof" className="border-b border-g-hairline bg-white">
      <div className="mx-auto max-w-[1120px] px-5 py-14 gdesk:px-8 gdesk:py-24">
        {state.status === "loading" ? (
          <div role="status" aria-live="polite">
            <Heading />
            <p className="mt-8 text-g-small text-g-ink-3">{PUBLIC_PROOF_COPY.loading}</p>
          </div>
        ) : state.status === "error" ? (
          <div role="alert">
            <Heading />
            <p className="mt-8 text-g-small leading-[1.6] text-g-ink-2">
              {state.offline ? PUBLIC_PROOF_COPY.offline : PUBLIC_PROOF_COPY.error}
            </p>
            <button
              type="button"
              onClick={() => { void load(); }}
              className="mt-4 inline-flex h-10 items-center rounded-full border border-g-ink px-4 text-g-small font-semibold hover:bg-g-surface-hover"
            >
              {PUBLIC_PROOF_COPY.retry}
            </button>
          </div>
        ) : (
          <>
            <Heading />
            <div className="mt-10 grid gap-4 gdesk:grid-cols-2">
              <Card testId="public-proof-accept-rate" label={PUBLIC_PROOF_COPY.acceptRateLabel}>
                {state.report.blocks.acceptRate.state === "shown" ? (
                  <p className={bodyClass}>{PUBLIC_PROOF_COPY.acceptRateLine(state.report.blocks.acceptRate.percent, state.report.blocks.acceptRate.answeredRequests)}</p>
                ) : (
                  <p className={bodyClass}>{PUBLIC_PROOF_COPY.insufficient.acceptRate}</p>
                )}
                <p className={sourceClass}>{PUBLIC_PROOF_COPY.sourceLine(state.report.blocks.acceptRate.source, state.report.blocks.acceptRate.asOf)}</p>
              </Card>
              <Card testId="public-proof-response-time" label={PUBLIC_PROOF_COPY.responseTimeLabel}>
                {state.report.blocks.responseTime.state === "shown" ? (
                  <p className={bodyClass}>
                    {PUBLIC_PROOF_COPY.responseTimeLine(
                      formatCompanyResponseTimeDuration(state.report.blocks.responseTime.medianHoursRoundedUp, "en"),
                      state.report.blocks.responseTime.answeredRequests,
                    )}
                  </p>
                ) : (
                  <p className={bodyClass}>{PUBLIC_PROOF_COPY.insufficient.responseTime}</p>
                )}
                <p className={sourceClass}>{PUBLIC_PROOF_COPY.sourceLine(state.report.blocks.responseTime.source, state.report.blocks.responseTime.asOf)}</p>
              </Card>
              <Card testId="public-proof-referrals" label={PUBLIC_PROOF_COPY.referralsLabel}>
                {state.report.blocks.referralsCompleted.state === "shown" ? (
                  <p className={bodyClass}>{PUBLIC_PROOF_COPY.referralsLine(state.report.blocks.referralsCompleted.count)}</p>
                ) : (
                  <p className={bodyClass}>{PUBLIC_PROOF_COPY.insufficient.referralsCompleted}</p>
                )}
                <p className={sourceClass}>{PUBLIC_PROOF_COPY.sourceLine(state.report.blocks.referralsCompleted.source, state.report.blocks.referralsCompleted.asOf)}</p>
              </Card>
              <Card testId="public-proof-consented-stories" label={PUBLIC_PROOF_COPY.outcomesLabel}>
                {state.report.blocks.consentedStories.state === "shown" ? (
                  <ul className="mt-3 space-y-1.5">
                    {state.report.blocks.consentedStories.companies.map(company => (
                      <li key={company.slug} className="text-g-small leading-[1.6] text-g-ink-2">
                        {PUBLIC_PROOF_COPY.outcomesLine(company.name, company.counts)}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={bodyClass}>{PUBLIC_PROOF_COPY.insufficient.consentedStories}</p>
                )}
                {state.report.blocks.consentedStories.state === "shown" ? (
                  <p className={bodyClass}>{PUBLIC_PROOF_COPY.outcomesQualification}</p>
                ) : null}
                <p className={sourceClass}>{PUBLIC_PROOF_COPY.sourceLine(state.report.blocks.consentedStories.source, state.report.blocks.consentedStories.asOf)}</p>
              </Card>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
