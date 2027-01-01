// AGENT-PAY-ui (D-443, D-475): bounded paid-balance spend and checkout-preparation
// controls for one agent on /agents. Mounted by GoalAgents only while
// AGENT_PAYMENT_GRANTS_ENABLED is true; nothing here runs while the switch is off.
// The agent never sees card data: card entry and 3-D Secure stay on Chargebee's
// hosted page with the person present, and nothing charges a saved card.
import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { useAuth } from "@/_core/auth";
import { usePersistFn } from "@/hooks/usePersistFn";
import { readApiJson } from "@/lib/apiResponse";
import { GoalButton, GoalField, GoalFieldError, GoalNum, GoalStatus, GoalTextInput, useOnlineStatus } from "@/components/goal";
import { PLAN_FAMILY, PLAN_FAMILY_IDS, LEVEL_DISPLAY_NAME, REFERRAL_LEVELS, type PlanFamilyId, type ReferralLevel } from "@shared/planFamily";
import {
  AGENT_PAYMENT_GRANTS_ENABLED,
  MAX_AGENT_PAID_REFERRALS_PER_GRANT,
  agentPaymentGrantSettingsSchema,
  type AgentPaymentGrantSettings,
} from "@shared/agentPaymentGrants";

/** Off settings: no payment scope, no paid spend, no allowlists (the shared schema's disabled shape). */
export const DISABLED_PAYMENT_GRANT: AgentPaymentGrantSettings = {
  scopes: [],
  allowPaidBalanceSpend: false,
  maxReferralsPerGrant: 0,
  allowedBands: [],
  allowedPlanIds: [],
};

/** What GET/POST /api/seeker/agents/:id/payment-grant return: the saved settings and the lifetime spend count. */
const grantStateSchema = z.strictObject({
  settings: agentPaymentGrantSettingsSchema,
  spentReferrals: z.number().int().min(0),
});
type GrantState = z.infer<typeof grantStateSchema>;
/** The saved payment grant state the seeker's agent list carries per agent (GET /api/seeker/agents). */
export type AgentSpendGrantState = GrantState;

const paymentGrantPath = (agentId: number) => `/api/seeker/agents/${agentId}/payment-grant`;
const NO_ACCESS = "Payment controls are not available for this agent yet.";
const SAVE_FAILED = "Those payment limits did not save. Check your connection and try again.";
const STOPPED = "Payment access is off. This agent cannot spend referrals or prepare a checkout link.";

export type AgentSpendGrantControlsProps = {
  agentId: number;
  agentName: string;
  /** Defaults to the contract switch AGENT_PAYMENT_GRANTS_ENABLED, which is on in production (wrangler.jsonc). */
  enabled?: boolean;
  /** Test override for the per-agent endpoint; production uses /api/seeker/agents/:id/payment-grant. */
  endpoint?: string;
  /**
   * BUG-7986: the saved state from the /agents list response. When present the panel renders from it and makes no
   * per-agent GET, so a seeker with many agents no longer fires one request per agent at mount into the request pool.
   */
  initialState?: AgentSpendGrantState;
};

export function AgentSpendGrantControls({
  agentId,
  agentName,
  enabled = AGENT_PAYMENT_GRANTS_ENABLED,
  endpoint,
  initialState,
}: AgentSpendGrantControlsProps) {
  const { getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const path = endpoint ?? paymentGrantPath(agentId);

  const [state, setState] = useState<GrantState | null>(initialState ?? null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [savedMessage, setSavedMessage] = useState("");

  // Draft fields, edited locally and validated with the shared contract before any request.
  const [spendOn, setSpendOn] = useState(initialState?.settings.allowPaidBalanceSpend ?? false);
  const [cap, setCap] = useState(initialState?.settings.maxReferralsPerGrant ?? 0);
  const [bands, setBands] = useState<ReferralLevel[]>(() => [...(initialState?.settings.allowedBands ?? [])]);
  const [checkoutOn, setCheckoutOn] = useState(initialState?.settings.scopes.includes("checkout:prepare") ?? false);
  const [plans, setPlans] = useState<PlanFamilyId[]>(() => [...(initialState?.settings.allowedPlanIds ?? [])]);

  const headers = useCallback(async (): Promise<Record<string, string>> => {
    const token = await fetchToken();
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }, [fetchToken]);

  const applyState = useCallback((next: GrantState) => {
    setState(next);
    setSpendOn(next.settings.allowPaidBalanceSpend);
    setCap(next.settings.maxReferralsPerGrant);
    setBands([...next.settings.allowedBands]);
    setCheckoutOn(next.settings.scopes.includes("checkout:prepare"));
    setPlans([...next.settings.allowedPlanIds]);
  }, []);

  const load = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    setLoadError("");
    try {
      const res = await fetch(path, { headers: await headers(), credentials: "include", cache: "no-store" });
      if (res.status === 404) { setLoadError(NO_ACCESS); return; }
      if (!res.ok) throw new Error();
      const payload = grantStateSchema.parse(await readApiJson(res, "Could not load payment limits"));
      applyState(payload);
    } catch {
      setLoadError("Could not load this agent's payment limits. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, [enabled, path, headers, applyState]);
  // BUG-7986: a starter state from the /agents list already holds this agent's saved grant, so no GET is fired at mount.
  useEffect(() => { if (!initialState) void load(); }, [initialState, load]);

  if (!enabled) return null;

  const toggleBand = (level: ReferralLevel, checked: boolean) => {
    setBands(current => (checked ? [...current, level] : current.filter(item => item !== level)));
  };
  const togglePlan = (planId: PlanFamilyId, checked: boolean) => {
    setPlans(current => (checked ? [...current, planId] : current.filter(item => item !== planId)));
  };

  const candidate = (): AgentPaymentGrantSettings => ({
    scopes: [
      ...(spendOn ? ["spend:referrals" as const] : []),
      ...(checkoutOn ? ["checkout:prepare" as const] : []),
    ],
    allowPaidBalanceSpend: spendOn,
    maxReferralsPerGrant: spendOn ? cap : 0,
    allowedBands: spendOn || checkoutOn ? REFERRAL_LEVELS.filter(level => bands.includes(level)) : [],
    allowedPlanIds: checkoutOn ? PLAN_FAMILY_IDS.filter(planId => plans.includes(planId)) : [],
  });

  const save = async (settings: AgentPaymentGrantSettings) => {
    if (busy || !online) return;
    setBusy(true);
    setActionError("");
    setSavedMessage("");
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: await headers(),
        credentials: "include",
        body: JSON.stringify({ settings }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string };
        setActionError(body.error ?? SAVE_FAILED);
        return;
      }
      const payload = grantStateSchema.parse(await readApiJson(res, SAVE_FAILED));
      applyState(payload);
      setSavedMessage(settings.scopes.length === 0 ? STOPPED : "Saved. The new limits apply to every later agent action.");
    } catch {
      setActionError(SAVE_FAILED);
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    const parsed = agentPaymentGrantSettingsSchema.safeParse(candidate());
    if (!parsed.success) {
      setSavedMessage("");
      setActionError(parsed.error.issues[0]?.message ?? "Check these payment limits and try again.");
      return;
    }
    // The lifetime counter never resets, so a cap under what was already spent would read "Used 2 of 1".
    const spent = state?.spentReferrals ?? 0;
    if (parsed.data.allowPaidBalanceSpend && parsed.data.maxReferralsPerGrant < spent) {
      setSavedMessage("");
      setActionError(`You have already used ${spent} referrals from this cap. Choose ${spent} or more, or turn paid spending off.`);
      return;
    }
    setActionError("");
    void save(parsed.data);
  };

  const stop = () => {
    if (busy || !online) return;
    setActionError("");
    setSavedMessage("");
    void save(DISABLED_PAYMENT_GRANT);
  };

  if (loading && !state) {
    return (
      <section aria-label={`Payment limits for ${agentName}`} className="mt-4 border border-g-hairline p-4">
        <p role="status" className="text-g-meta text-g-ink-2">Checking this agent's payment limits...</p>
      </section>
    );
  }

  if (loadError) {
    return (
      <section aria-label={`Payment limits for ${agentName}`} className="mt-4 border border-g-hairline p-4">
        <p role="alert" className="text-g-meta text-g-ink-2">{loadError}</p>
        {loadError !== NO_ACCESS ? (
          <GoalButton className="mt-3" disabledReason={!online ? "Reconnect to continue" : undefined} onClick={() => void load()}>
            Check payment limits again
          </GoalButton>
        ) : null}
      </section>
    );
  }
  if (!state) return null;

  const stateSettings = state.settings;
  const capSet = stateSettings.maxReferralsPerGrant > 0;

  return (
    <section aria-label={`Payment limits for ${agentName}`} className="mt-4 border border-g-hairline p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-g-label">Payment and checkout limits for {agentName}</h4>
        <GoalStatus status="queue_new" label={stateSettings.scopes.length ? "Payment access on" : "Payment access off"} />
      </div>
      <p className="mt-2 text-g-meta text-g-ink-2">
        Optional and off by default. Card entry and 3-D Secure stay on Chargebee's hosted page with you present. This agent never sees your card details and cannot charge a saved card.
      </p>
      <p className="mt-2 text-g-meta text-g-ink-2">
        {capSet
          ? <>Used <GoalNum>{state.spentReferrals}</GoalNum> of <GoalNum>{stateSettings.maxReferralsPerGrant}</GoalNum> referrals from this cap.</>
          : "Paid spending from your balance is not allowed for this agent."}
      </p>

      {savedMessage ? <p role="status" className="mt-3 text-g-meta text-g-ink">{savedMessage}</p> : null}
      {actionError ? <GoalFieldError role="alert">{actionError}</GoalFieldError> : null}

      <fieldset className="mt-4 grid gap-2 text-g-body">
        <legend className="mb-2 text-g-label">Paid referrals</legend>
        <label className="flex min-h-11 items-center gap-3">
          <input className="size-5 accent-g-ink" type="checkbox" checked={spendOn} onChange={event => { const on = event.target.checked; setSpendOn(on); setCap(current => (on ? Math.max(1, current || 1) : 0)); }} />
          Let this agent spend referrals from my balance
        </label>
        {spendOn ? (
          <>
            <GoalField label={`Most referrals it may spend in total (1 to ${MAX_AGENT_PAID_REFERRALS_PER_GRANT})`} htmlFor={`agent-spend-cap-${agentId}`}>
              <GoalTextInput id={`agent-spend-cap-${agentId}`} type="number" min={Math.max(1, state.spentReferrals)} max={MAX_AGENT_PAID_REFERRALS_PER_GRANT} step={1} value={cap} onChange={event => setCap(Number(event.target.value))} />
            </GoalField>
            <p className="text-g-meta text-g-ink-2">
              A referral is charged only when a verified employee can see the request. Turning this off or stopping the agent ends paid spending at once, and the cap never resets.
            </p>
          </>
        ) : null}
      </fieldset>

      <fieldset className="mt-4 grid gap-2 text-g-body">
        <legend className="mb-2 text-g-label">Checkout links</legend>
        <label className="flex min-h-11 items-center gap-3">
          <input className="size-5 accent-g-ink" type="checkbox" checked={checkoutOn} onChange={event => setCheckoutOn(event.target.checked)} />
          Let this agent prepare a checkout link for me to complete
        </label>
        <p className="text-g-meta text-g-ink-2">
          It can prepare the link only. Nothing is charged until you complete checkout on the hosted page yourself.
        </p>
      </fieldset>

      {spendOn || checkoutOn ? (
        <fieldset className="mt-4 grid gap-2 text-g-body">
          <legend className="mb-2 text-g-label">Referral levels for paid spending{checkoutOn ? " and checkout" : ""}</legend>
          {REFERRAL_LEVELS.map(level => (
            <label key={level} className="flex min-h-11 items-center gap-3">
              <input className="size-5 accent-g-ink" type="checkbox" checked={bands.includes(level)} onChange={event => toggleBand(level, event.target.checked)} />
              {LEVEL_DISPLAY_NAME[level]}
            </label>
          ))}
        </fieldset>
      ) : null}

      {checkoutOn ? (
        <fieldset className="mt-4 grid gap-2 text-g-body">
          <legend className="mb-2 text-g-label">Plans it may prepare a checkout link for</legend>
          {PLAN_FAMILY.map(plan => (
            <label key={plan.id} className="flex min-h-11 items-center gap-3">
              <input className="size-5 accent-g-ink" type="checkbox" checked={plans.includes(plan.id)} onChange={event => togglePlan(plan.id, event.target.checked)} />
              {plan.label}
            </label>
          ))}
        </fieldset>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <GoalButton variant="outline" busy={busy} disabledReason={!online ? "Reconnect to continue" : undefined} onClick={submit}>
          Save spend limits
        </GoalButton>
        {stateSettings.scopes.length ? (
          <GoalButton disabledReason={!online ? "Reconnect to continue" : busy ? "An action is in progress" : undefined} onClick={stop}>
            Turn off payment access now
          </GoalButton>
        ) : null}
      </div>
      {!online ? <p className="mt-2 text-g-meta text-g-ink-2">You are offline. Reconnect before changing payment limits.</p> : null}
    </section>
  );
}
