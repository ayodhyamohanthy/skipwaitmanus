// Goal /admin/catalog-sync (D-048-p3-admin-money). Load and apply are copied
// verbatim from AdminCatalogSync.tsx, including the stale_plan reload and the
// typed-site confirmation. The ~40 inline hex colours of the legacy page do
// not survive here: status is dot+text with goal tokens (packet §4.2).
import { useEffect, useState } from "react";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalEmptyState, GoalErrorState, GoalSkeletonRows } from "@/components/goal/GoalStates";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { GoalStatus } from "@/components/goal/GoalStatus";
import { readApiJson } from "@/lib/apiResponse";
import { catalogSyncApplyResponseSchema, catalogSyncDryRunSchema, type CatalogSyncApplyResponse, type CatalogSyncDryRun } from "@shared/catalogSync";
import { AdminMoneyGoalFrame, AdminMoneyHeading } from "./AdminMoneyGoalFrame";
import { MONEY_GOAL_LINE, catalogCountLabel } from "./adminMoneyCopy";
import { GoalCatalogApplyResult } from "./GoalCatalogApplyResult";
import { GoalCatalogPlanDetails } from "./GoalCatalogPlanDetails";

export const GOAL_PAGE = { goalLine: MONEY_GOAL_LINE } as const;

const DRY_RUN_PATH = "/api/admin/billing/catalog-sync";
// Only these counts ask for attention when above zero; the rest are information
// (desired, matching, not for sale, excluded), so a healthy 14/14 never reads as a warning.
const NEEDS_ATTENTION: ReadonlySet<string> = new Set(["mismatched", "blocked", "toCreate", "itemPricesToCreate"]);
const APPLY_PATH = "/api/admin/billing/catalog-sync/apply";
const LOAD_FALLBACK = "We could not read the Chargebee catalog.";
/** The normal sign-in, returning here (same as /admin/money-check); the server decides who is an administrator. */
const ADMIN_SIGN_IN_HREF = `/sign-in?${new URLSearchParams({ returnTo: "/admin/catalog-sync" })}`;
const APPLY_FALLBACK = "We could not run the catalog sync.";
export default function GoalAdminCatalogSync() {
  const { isSignedIn, getToken } = useAuth();
  // FIX-admin-catalog-signin: a session the server refuses (401/403) is not an administrator one.
  const [notAdmin, setNotAdmin] = useState(false);
  const [dryRun, setDryRun] = useState<CatalogSyncDryRun | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [typedSite, setTypedSite] = useState("");
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState("");
  const [report, setReport] = useState<CatalogSyncApplyResponse | null>(null);
  const [applyAttempted, setApplyAttempted] = useState(false);

  const load = async () => {
    setLoading(true);
    setError("");
    setApplyError("");
    try {
      const token = await getToken();
      const response = await fetch(DRY_RUN_PATH, { headers: token ? { Authorization: `Bearer ${token}` } : {}, credentials: "include" });
      if (response.status === 401 || response.status === 403) { setNotAdmin(true); return; }
      setNotAdmin(false);
      const payload = await readApiJson<Record<string, unknown>>(response, LOAD_FALLBACK);
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : LOAD_FALLBACK);
      const parsed = catalogSyncDryRunSchema.safeParse(payload);
      if (!parsed.success) throw new Error("The catalog answer was not readable. Nothing was changed.");
      setDryRun(parsed.data);
      setReport(null);
      setTypedSite("");
      setApplyAttempted(false);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : LOAD_FALLBACK);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isSignedIn) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSignedIn]);

  const apply = async () => {
    // Same typed-site condition as AdminCatalogSync.tsx:289 (disabled button).
    if (!dryRun || typedSite !== dryRun.site || applying || applyAttempted) return;
    setApplyAttempted(true);
    setApplying(true);
    setApplyError("");
    try {
      const token = await getToken();
      const response = await fetch(APPLY_PATH, {
        method: "POST",
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ planHash: dryRun.planHash, confirmSite: typedSite }),
      });
      const payload = await readApiJson<Record<string, unknown>>(response, APPLY_FALLBACK);
      if (!response.ok) {
        setApplyError(typeof payload.error === "string" ? payload.error : APPLY_FALLBACK);
        // A changed catalog is not an error to retry blindly: show the new dry run.
        if (payload.code === "stale_plan") void load();
        return;
      }
      const parsed = catalogSyncApplyResponseSchema.safeParse(payload);
      if (!parsed.success) {
        setApplyError("The apply outcome could not be confirmed. Check the Chargebee dashboard, then run the dry run again.");
        return;
      }
      setReport(parsed.data);
    } catch (applyFailure) {
      setApplyError(applyFailure instanceof Error ? `${applyFailure.message} The outcome could not be confirmed. Check the Chargebee dashboard, then run the dry run again.` : `${APPLY_FALLBACK} The outcome could not be confirmed. Check the Chargebee dashboard, then run the dry run again.`);
    } finally {
      setApplying(false);
    }
  };

  if (!isSignedIn || notAdmin) {
    return (
      <AdminMoneyGoalFrame screen="admin-catalog-sync-sign-in" current="/admin/catalog-sync">
        <AdminMoneyHeading current="/admin/catalog-sync" />
        <GoalNextStep reason={notAdmin
          ? "You are signed in, but not as an administrator. Sign in with the founder or administrator account to read the catalog dry run."
          : "Sign in with the designated administrator account before reading the catalog dry run."}>
          <GoalButton variant="primary" className="mt-3" asChild><a href={ADMIN_SIGN_IN_HREF}>Sign in as administrator</a></GoalButton>
        </GoalNextStep>
      </AdminMoneyGoalFrame>
    );
  }

  const counts = dryRun ? Object.entries(dryRun.counts) : [];
  const ready = Boolean(dryRun) && typedSite === dryRun?.site;
  const refreshRequired = applyAttempted || report !== null;

  return (
    <AdminMoneyGoalFrame screen="admin-catalog-sync" current="/admin/catalog-sync">
      <AdminMoneyHeading current="/admin/catalog-sync" />
      <GoalNextStep reason={refreshRequired ? "The apply attempt has ended. Read a fresh dry run before another apply; this button only reads the catalog." : error ? "The catalog did not answer. Read the dry run again before applying anything." : dryRun && dryRun.toCreate.length === 0 ? `The ${dryRun.environment} site already matches the catalog, so there is nothing to apply. Read the dry run again to recheck.` : dryRun ? `Apply the ${dryRun.toCreate.length} object${dryRun.toCreate.length === 1 ? "" : "s"} listed below on the ${dryRun.environment} site. Existing prices are never changed.` : "Read the dry run first: it classifies the configured site against the sold catalog and changes nothing."}>
        {refreshRequired || !dryRun || dryRun.toCreate.length === 0 ? (
          <GoalButton variant="primary" className="mt-3" busy={loading || applying} busyLabel={applying ? "Applying…" : "Reading the dry run…"} onClick={() => { void load(); }}>{refreshRequired || dryRun ? "Run the dry run again" : error ? "Reload the dry run" : "Read the dry run"}</GoalButton>
        ) : (
          <>
            <label className="mt-3 block text-g-label text-g-ink">Type the site to confirm
              <input aria-label="Type the site to confirm" value={typedSite} onChange={event => setTypedSite(event.target.value)} placeholder={dryRun.site} className="mt-2 block w-full rounded-g-control border border-g-control-edge bg-g-surface p-3 text-g-body text-g-ink" />
            </label>
            <GoalButton variant="primary" className="mt-4" busy={applying} busyLabel="Applying…" disabledReason={ready && !loading ? undefined : `Type ${dryRun.site} to confirm`} onClick={() => { void apply(); }}>Apply the catalog plan</GoalButton>
          </>
        )}
      </GoalNextStep>
      {error ? <GoalErrorState className="mt-6" title={error} body={dryRun ? "The previous dry run and result remain visible; this failed read did not return a fresh plan." : undefined} retry={{ label: "Try again", onClick: () => { void load(); } }} /> : null}
      {loading ? <GoalSkeletonRows density="queue" count={3} className="mt-6 py-3" /> : null}
      {!loading && !error && !dryRun ? <GoalEmptyState title="No dry run yet." body="A dry run classifies the configured site against the sold catalog. Nothing is changed by reading it." /> : null}
      {dryRun ? (
        <section aria-label="Catalog dry run" className="mt-6 border border-g-hairline bg-g-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-g-hairline p-4">
            <div>
              <h2 className="text-g-label text-g-ink">{dryRun.site}</h2>
              <p className="mt-1 text-g-meta text-g-ink-3">{dryRun.environment} · checked {new Date(dryRun.checkedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })} IST</p>
            </div>
            <GoalStatus status={dryRun.mismatched.length || dryRun.blocked.length ? "expired" : "accepted"} label={dryRun.mismatched.length || dryRun.blocked.length ? "Needs a decision" : "Matches the catalog"} />
          </div>
          <ul className="grid gap-2 p-4">
            {counts.map(([key, value]) => (
              <li key={key} className="flex items-center justify-between gap-3 text-g-body">
                <span className="text-g-ink-2">{catalogCountLabel(key)}</span>
                <GoalStatus status={NEEDS_ATTENTION.has(key) && Number(value) > 0 ? "waiting" : "accepted"} label={String(value)} />
              </li>
            ))}
          </ul>
          <p className="border-t border-g-hairline p-4 text-g-meta text-g-ink-3">Plan {dryRun.planHash.slice(0, 12)}…</p>
        </section>
      ) : null}
      {/* Every object the apply would create, every mismatch and every blocked price, before the typed-site confirm (review F2). */}
      {dryRun ? <GoalCatalogPlanDetails dryRun={dryRun} /> : null}
      {report ? <GoalCatalogApplyResult report={report} /> : null}
      {applyError ? <p role="alert" className="mt-6 border border-g-hairline bg-g-surface p-4 text-g-meta text-g-ink">{applyError}</p> : null}
    </AdminMoneyGoalFrame>
  );
}
