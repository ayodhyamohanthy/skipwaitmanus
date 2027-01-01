// Goal /admin/schema (D-048-p3-admin-ops): "Reconcile the database schema."
// The one commit is the same POST the kit page makes - the fixed allowlisted
// ALTER/CREATE list in server/schemaReconcile.ts, never free-form SQL - and its
// result replaces the snapshot exactly as AdminSchema.tsx does (guardrail 1).
// Each statement's outcome reads as dot + text instead of a tinted chip.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { GoalErrorState, GoalSkeletonRows } from "@/components/goal/GoalStates";
import { GoalStatus } from "@/components/goal/GoalStatus";
import { usePersistFn } from "@/hooks/usePersistFn";
import { readSchemaReconcile, runSchemaReconcile } from "./adminOpsApi";
import { OpsPanel } from "./goalOpsParts";
import { AdminGoalFrame, AdminGoalHeading } from "../admin/AdminGoalFrame";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

export const GOAL_PAGE = { goalLine: "Reconcile the database schema." } as const;
const BODY = "Runs the fixed, allowlisted ALTER/CREATE statements the app expects (missing columns and B2B tables). Only statements still missing are executed — the run is idempotent and safe to repeat. No free-form SQL can be submitted here.";
// The live snapshot carries ~1,874 per-statement results. Small results stay fully visible;
// a long list shows failures first, then collapses the passed ones behind a toggle and pages
// them 100 at a time so every statement stays reachable without a 156k-px page.
const PASSED_SHOWN_DIRECTLY = 10;
const PASSED_PAGE = 100;
const count = (value: number) => value.toLocaleString("en-US");

type StatementResult = { statement: string; ok: boolean; error?: string };

function ResultRow({ item, index }: { item: StatementResult; index: number }) {
  return (
    <li key={`${item.statement}-${index}`} className="min-w-0 border border-g-hairline p-3">
      <GoalStatus status={item.ok ? "accepted" : "expired"} label={item.ok ? "Ran" : "Failed"} />
      {/* font-g-mono, not .g-num: the global .g-num rule keeps numerals on one line
          (white-space: nowrap), which pushes a long allowlisted statement past a
          phone viewport. The statement keeps the mono face and wraps anywhere here;
          the grid item's min-w-0 stops the auto track widening to its min-content. */}
      <p className="mt-1 min-w-0 break-words text-g-meta text-g-ink"><span data-testid="schema-statement" className="font-g-mono [overflow-wrap:anywhere]">{item.statement}</span></p>
      {item.error ? <p className="mt-1 break-words text-g-meta text-g-crimson">{item.error}</p> : null}
    </li>
  );
}

export default function GoalAdminSchema() {
  useGoalPageTitle("adminSchema");
  const { isLoaded, isSignedIn, getToken, openSignIn } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const queryClient = useQueryClient();
  const [showPassed, setShowPassed] = useState(false);
  const [passedShown, setPassedShown] = useState(PASSED_PAGE);
  const snapshot = useQuery({ queryKey: ["admin-schema-reconcile"], enabled: Boolean(isLoaded && isSignedIn), retry: false, queryFn: () => readSchemaReconcile(fetchToken) });
  const run = useMutation({
    mutationFn: () => runSchemaReconcile(fetchToken),
    onSuccess: result => queryClient.setQueryData(["admin-schema-reconcile"], result),
  });

  // ADMIN-auth-loading-gate: isLoaded is false while trpc.auth.me is in flight; wait rather
  // than claiming the visitor is signed out.
  if (!isLoaded) {
    return (
      <AdminGoalFrame screen="admin-schema-loading">
        <p role="status" className="text-g-meta text-g-ink-2">Checking your sign-in…</p>
        <GoalSkeletonRows density="ask" count={2} className="mt-4 px-0" />
      </AdminGoalFrame>
    );
  }

  if (!isSignedIn) {
    return (
      <AdminGoalFrame screen="admin-schema-sign-in">
        <AdminGoalHeading goalLine={GOAL_PAGE.goalLine} body="Sign in with the designated administrator account to inspect and run the pending database schema reconciliation." />
        <GoalNextStep>
          {/* SignInButton renders its own <button>; wrapping GoalButton in it nests buttons. */}
          <GoalButton variant="primary" className="mt-3" onClick={() => openSignIn()}>Sign in</GoalButton>
        </GoalNextStep>
      </AdminGoalFrame>
    );
  }

  const current = snapshot.data;
  const results = current?.results ?? [];
  const failed = results.filter(item => !item.ok);
  const passed = results.filter(item => item.ok);
  const collapsePassed = passed.length > PASSED_SHOWN_DIRECTLY;
  const visiblePassed = collapsePassed && !showPassed ? [] : passed.slice(0, passedShown);
  const remainingPassed = passed.length - visiblePassed.length;

  return (
    <AdminGoalFrame screen="admin-schema">
      <AdminGoalHeading goalLine={GOAL_PAGE.goalLine} body={BODY} />

      <GoalNextStep reason="A run executes only what is still missing, so re-running changes nothing that already exists.">
        <GoalButton variant="primary" className="mt-3" busy={run.isPending} busyLabel="Running…" onClick={() => run.mutate()}>Run reconcile</GoalButton>
        {run.error ? <p role="alert" className="mt-3 text-g-meta text-g-crimson">{run.error.message}</p> : null}
      </GoalNextStep>

      {snapshot.error && !current ? (
        <GoalErrorState className="mt-6" title={snapshot.error.message} body="The reconcile status is not shown as clear while it failed to load." retry={{ label: "Try again", onClick: () => void snapshot.refetch() }} />
      ) : snapshot.isPending ? (
        <div className="mt-6 border border-g-hairline bg-g-surface py-4"><GoalSkeletonRows density="ask" count={2} /></div>
      ) : current ? (
        <>
          <div className="mt-6 grid gap-4 gdesk:grid-cols-2">
            <section className="border border-g-hairline bg-g-surface p-4">
              <p className="text-g-label text-g-ink-2">Status</p>
              <p className="mt-2">
                {current.reconciled
                  ? <GoalStatus status="accepted" label="Reconciled" />
                  : <GoalStatus status="waiting" label="Not fully reconciled" />}
              </p>
              <p className="mt-1 text-g-meta text-g-ink-2">{current.reconciled ? "Every expected column and table exists." : "Some statements failed or have not run yet. Re-running is safe."}</p>
            </section>
            <section className="border border-g-hairline bg-g-surface p-4">
              <p className="text-g-label text-g-ink-2">First error</p>
              {current.firstError ? (
                <>
                  <p className="mt-2"><GoalStatus status="expired" label="One statement failed" /></p>
                  <p className="mt-1 break-words text-g-meta text-g-ink">{current.firstError}</p>
                </>
              ) : <p className="mt-2 break-words text-g-meta text-g-ink">None recorded — the last run had no statement failures.</p>}
            </section>
          </div>

          <OpsPanel title="Per-statement results" subtitle={results.length ? "Outcome of each allowlisted statement from the most recent run." : "No run has happened yet in this server process. Use Run reconcile to attempt the pending statements now."}>
            {results.length ? (
              <div className="mt-4 min-w-0">
                <p data-testid="schema-results-summary" className="text-g-meta text-g-ink-2">
                  {count(results.length)} statements checked · {count(passed.length)} ran · {count(failed.length)} failed
                </p>
                {failed.length ? (
                  <section aria-label="Failed statements" className="mt-4 min-w-0">
                    <p className="text-g-label text-g-ink-2">Failed statements</p>
                    <ul data-testid="schema-results-failed" className="mt-2 grid min-w-0 gap-2">
                      {failed.map((item, index) => <ResultRow key={`failed-${item.statement}-${index}`} item={item} index={index} />)}
                    </ul>
                  </section>
                ) : null}
                {passed.length && collapsePassed ? (
                  <section aria-label="Passed statements" className="mt-4 min-w-0">
                    <GoalButton variant="outline" size="sm" aria-expanded={showPassed} onClick={() => setShowPassed(value => !value)}>
                      {showPassed ? "Hide passed statements" : `Show ${count(passed.length)} passed statements`}
                    </GoalButton>
                    {showPassed ? (
                      <>
                        <ul data-testid="schema-results-passed" className="mt-2 grid min-w-0 gap-2">
                          {visiblePassed.map((item, index) => <ResultRow key={`passed-${item.statement}-${index}`} item={item} index={index} />)}
                        </ul>
                        {remainingPassed > 0 ? (
                          <GoalButton variant="outline" size="sm" className="mt-3" onClick={() => setPassedShown(value => value + PASSED_PAGE)}>
                            Show more passed statements ({count(remainingPassed)} remaining)
                          </GoalButton>
                        ) : null}
                      </>
                    ) : null}
                  </section>
                ) : null}
                {passed.length && !collapsePassed ? (
                  <ul data-testid="schema-results-passed" className="mt-4 grid min-w-0 gap-2">
                    {passed.map((item, index) => <ResultRow key={`passed-${item.statement}-${index}`} item={item} index={index} />)}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </OpsPanel>
        </>
      ) : null}
    </AdminGoalFrame>
  );
}
