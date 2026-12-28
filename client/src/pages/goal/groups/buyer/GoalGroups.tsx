// GROUP-buyer-ui (§6.10, D-413): the buyer flow from a pasted candidate list through the server
// quote, the confirmed order, the provider payment page(s) and the paid/partial/activation/email
// progress, with resume and add-one-seat from the original group's page. Every amount and state
// comes from the GROUP-api; the page never invents a price, a payment or a candidate account fact.
import { useEffect, useMemo, useState } from "react";
import { useAuth, useUser } from "@/_core/auth";
import { GoalButton, GoalFieldError, GoalNextStep, GoalSkeletonRows, useOnlineStatus } from "@/components/goal";
import { useGoalTitle } from "@/pages/goal/pageTitle";
import { parseRecipientList, type RecipientListResult } from "@shared/groupPlanRecipients";
import { groupPlanIdSchema, type GroupPlanQuote, type GroupPlanQuoteRequest } from "@shared/groupPlan";
import type { PlanFamilyId, ReferralLevel } from "@shared/planFamily";
import {
  confirmGroupOrder, createGroupOrder, GroupBuyerError, quoteGroupOrder, readGroupOrder, readGroupRecovery,
  recheckGroupRecovery, recoverGroupCheckout, startGroupCheckout, updateGroupOrder,
  type GroupBuyerCheckout, type GroupBuyerCheckoutInput, type GroupBuyerOrder, type GroupBuyerRecoveryView,
} from "./groupBuyerApi";
import {
  GROUPS_CONFIRM_ERROR, GROUPS_LOAD_ERROR, GROUPS_OFFLINE, GROUPS_QUOTE_ERROR,
  GROUPS_RECOVERY_ERROR, GROUPS_PAGE_TITLE, planExtras,
} from "./groupBuyerCopy";
import { GoalGroupCheckout } from "./GoalGroupCheckout";
import { GoalGroupPlans, type GroupBuyerSelection } from "./GoalGroupPlans";
import { GoalGroupProgress } from "./GoalGroupProgress";
import { GoalGroupQuote } from "./GoalGroupQuote";
import { GoalGroupRecipients } from "./GoalGroupRecipients";

export const GOAL_PAGE = { goalLine: "Buy and manage referral seats for your candidates." } as const;

type Step = "recipients" | "plans" | "quote" | "checkout" | "progress";
type Mode = "initial" | "addition";
const EMPTY_EXTRAS: Record<ReferralLevel, number> = { early: 0, mid: 0, senior: 0, executive: 0 };
const DEFAULT_SELECTION: GroupBuyerSelection = { plan: "early_to_mid", extras: EMPTY_EXTRAS };

function readGroupUrl(): { groupId: string | null; orderId: string | null } {
  if (typeof window === "undefined") return { groupId: null, orderId: null };
  const params = new URLSearchParams(window.location.search);
  const groupId = params.get("groupId");
  const orderId = params.get("orderId");
  return {
    groupId: groupId && groupPlanIdSchema.safeParse(groupId).success ? groupId : null,
    orderId: orderId && groupPlanIdSchema.safeParse(orderId).success ? orderId : null,
  };
}

function writeGroupUrl(groupId: string | null, orderId: string | null): void {
  if (typeof window === "undefined" || window.location.pathname !== "/groups") return;
  const url = new URL(window.location.href);
  if (groupId) url.searchParams.set("groupId", groupId); else url.searchParams.delete("groupId");
  if (orderId) url.searchParams.set("orderId", orderId); else url.searchParams.delete("orderId");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

function newId(): string {
  return globalThis.crypto.randomUUID();
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <main data-skipwait-screen="groups" data-goal-page="groups" className="g-scope mx-auto w-full max-w-[920px] bg-g-canvas px-4 py-6 font-g-sans text-g-ink gdesk:px-8 gdesk:py-8">
      <h1 className="text-balance text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
      {children}
    </main>
  );
}

function LoadingStep({ reason }: { reason: string }) {
  return (
    <>
      <div className="mt-6"><GoalSkeletonRows density="queue" count={3} /></div>
      <GoalNextStep reason={reason}>
        <div className="mt-3"><GoalButton variant="primary" busy busyLabel="Loading…" disabledReason={reason} onClick={() => undefined}>Loading</GoalButton></div>
      </GoalNextStep>
    </>
  );
}

export default function GoalGroups() {
  useGoalTitle(GROUPS_PAGE_TITLE);
  const { isLoaded, isSignedIn, userId, getToken, openSignIn } = useAuth();
  const { user } = useUser();
  const online = useOnlineStatus();
  const [step, setStep] = useState<Step>("recipients");
  const [mode, setMode] = useState<Mode>("initial");
  const [groupId, setGroupId] = useState<string | null>(null);
  const [recipientInput, setRecipientInput] = useState("");
  const [diagnosticsReviewed, setDiagnosticsReviewed] = useState(false);
  const [selections, setSelections] = useState<Record<string, GroupBuyerSelection>>({});
  const [currency, setCurrency] = useState<"INR" | "USD">("INR");
  const [order, setOrder] = useState<GroupBuyerOrder | null>(null);
  const [quote, setQuote] = useState<GroupPlanQuote | null>(null);
  const [draftFingerprint, setDraftFingerprint] = useState<string | null>(null);
  const [quoteRequest, setQuoteRequest] = useState<GroupPlanQuoteRequest | null>(null);
  const [checkout, setCheckout] = useState<GroupBuyerCheckout | null>(null);
  const [checkoutInput, setCheckoutInput] = useState<GroupBuyerCheckoutInput | null>(null);
  const [recovery, setRecovery] = useState<GroupBuyerRecoveryView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resumeLoading, setResumeLoading] = useState(false);
  const [resumeError, setResumeError] = useState("");
  const [resumeAttempt, setResumeAttempt] = useState(0);
  const parsed: RecipientListResult = useMemo(() => parseRecipientList(recipientInput), [recipientInput]);
  const emails = parsed.valid;
  const offline = !online;
  const quoteExpired = quote ? Date.now() > Date.parse(quote.fingerprintInput.expiresAt) : false;

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    const { groupId: urlGroupId, orderId: urlOrderId } = readGroupUrl();
    if (!urlGroupId || !urlOrderId) return;
    let active = true;
    setResumeLoading(true); setResumeError("");
    void (async () => {
      try {
        const [orderResponse, recoveryResponse] = await Promise.all([
          readGroupOrder(getToken, urlOrderId, urlGroupId),
          readGroupRecovery(getToken, urlOrderId),
        ]);
        if (!active) return;
        setOrder(orderResponse.order);
        setGroupId(urlGroupId);
        setRecovery(recoveryResponse.order);
        setStep("progress");
      } catch (caught) {
        if (!active) return;
        setResumeError(caught instanceof GroupBuyerError ? caught.message : GROUPS_LOAD_ERROR);
      } finally {
        if (active) setResumeLoading(false);
      }
    })();
    return () => { active = false; };
  }, [isLoaded, isSignedIn, getToken, resumeAttempt]);

  function resetFlow(nextMode: Mode, nextGroupId: string | null = null): void {
    setStep("recipients"); setMode(nextMode); setGroupId(nextGroupId);
    setRecipientInput(""); setDiagnosticsReviewed(false); setSelections({}); setCurrency("INR");
    setOrder(null); setQuote(null); setDraftFingerprint(null); setQuoteRequest(null);
    setCheckout(null); setCheckoutInput(null); setRecovery(null);
    setBusy(null); setError(""); setNotice("");
    writeGroupUrl(nextGroupId, null);
  }

  function handleRecipientsContinue(): void {
    setError("");
    setSelections(current => {
      const next = { ...current };
      for (const email of emails) if (!next[email]) next[email] = DEFAULT_SELECTION;
      return next;
    });
    setStep("plans");
  }

  function handlePlanChange(email: string, plan: PlanFamilyId): void {
    setSelections(current => {
      const previous = current[email] ?? DEFAULT_SELECTION;
      const extras = { ...EMPTY_EXTRAS };
      for (const level of planExtras(plan)) extras[level] = previous.extras[level] ?? 0;
      return { ...current, [email]: { plan, extras } };
    });
  }

  function handleExtraChange(email: string, level: ReferralLevel, quantity: number): void {
    setSelections(current => {
      const previous = current[email] ?? DEFAULT_SELECTION;
      return { ...current, [email]: { ...previous, extras: { ...previous.extras, [level]: quantity } } };
    });
  }

  function buildRequest(): GroupPlanQuoteRequest | null {
    if (parsed.overLimit || emails.length === 0) return null;
    const recipients = emails.map(email => {
      const selection = selections[email] ?? DEFAULT_SELECTION;
      const extras = planExtras(selection.plan)
        .map(level => ({ level, quantity: selection.extras[level] ?? 0 }))
        .filter(extra => extra.quantity > 0);
      return { email, plan: selection.plan, extras };
    });
    const base = { recipientInput, diagnosticsReviewed, recipients, currency };
    if (mode === "addition") return groupId ? { kind: "addition", groupId, ...base } : null;
    return { kind: "initial", ...base };
  }

  async function handleQuote(): Promise<void> {
    if (busy) return;
    const request = buildRequest();
    if (!request) { setError("Check the recipient list and try again."); return; }
    setBusy("quote"); setError(""); setNotice("");
    try {
      let currentOrder = order;
      if (!currentOrder || currentOrder.state !== "draft") {
        currentOrder = (await createGroupOrder(getToken, newId(), request)).order;
      } else {
        currentOrder = (await updateGroupOrder(getToken, currentOrder.id, currentOrder.groupId, currentOrder.draftFingerprint, request)).order;
      }
      setOrder(currentOrder); setGroupId(currentOrder.groupId);
      writeGroupUrl(currentOrder.groupId, currentOrder.id);
      const quoted = await quoteGroupOrder(getToken, currentOrder.id, currentOrder.groupId, request);
      setQuote(quoted.quote); setDraftFingerprint(quoted.draftFingerprint); setQuoteRequest(request);
      setStep("quote");
    } catch (caught) {
      setError(caught instanceof GroupBuyerError ? caught.message : GROUPS_QUOTE_ERROR);
    } finally { setBusy(null); }
  }

  async function handleRequote(): Promise<void> {
    if (busy || !order || !quoteRequest) return;
    setBusy("quote"); setError(""); setNotice("");
    try {
      const quoted = await quoteGroupOrder(getToken, order.id, order.groupId, quoteRequest);
      setQuote(quoted.quote); setDraftFingerprint(quoted.draftFingerprint);
      setNotice("We refreshed the quote.");
    } catch (caught) {
      setError(caught instanceof GroupBuyerError ? caught.message : GROUPS_QUOTE_ERROR);
    } finally { setBusy(null); }
  }

  async function handleConfirm(): Promise<void> {
    if (busy || !order || !quote || !draftFingerprint || !quoteRequest) return;
    if (Date.now() > Date.parse(quote.fingerprintInput.expiresAt)) { setError("This quote expired. Get a fresh quote."); return; }
    setBusy("confirm"); setError(""); setNotice("");
    try {
      const confirmed = await confirmGroupOrder(getToken, order.id, {
        groupId: order.groupId, expectedDraftFingerprint: draftFingerprint, request: quoteRequest,
        quoteId: quote.fingerprintInput.quoteId, issuedAt: quote.fingerprintInput.issuedAt, expiresAt: quote.fingerprintInput.expiresAt,
        confirmation: { quoteId: quote.fingerprintInput.quoteId, fingerprint: quote.fingerprint },
      });
      setOrder(confirmed.order); setStep("checkout");
    } catch (caught) {
      setError(caught instanceof GroupBuyerError ? caught.message : GROUPS_CONFIRM_ERROR);
    } finally { setBusy(null); }
  }

  function buildCheckoutInput(): GroupBuyerCheckoutInput | null {
    if (!order || !quote) return null;
    const origin = typeof window === "undefined" ? "https://skipwait.me" : window.location.origin;
    const returnUrl = `${origin}/groups?groupId=${encodeURIComponent(order.groupId)}&orderId=${encodeURIComponent(order.id)}`;
    const email = user?.primaryEmailAddress?.emailAddress;
    const fullName = user?.fullName?.trim() ?? "";
    const [firstName, ...rest] = fullName.split(/\s+/).filter(Boolean);
    const lastName = rest.join(" ");
    const customer: GroupBuyerCheckoutInput["customer"] = {
      id: String(userId ?? "buyer"),
      ...(email && email.length <= 70 ? { email } : {}),
      ...(firstName ? { firstName: firstName.slice(0, 150) } : {}),
      ...(lastName ? { lastName: lastName.slice(0, 150) } : {}),
    };
    return {
      checkoutIntentId: checkoutInput?.checkoutIntentId ?? newId(),
      quote,
      confirmation: { quoteId: quote.fingerprintInput.quoteId, fingerprint: quote.fingerprint },
      customer,
      redirectUrl: returnUrl,
      cancelUrl: returnUrl,
      billingCountry: currency === "INR" ? "IN" : "INTL",
    };
  }

  async function handleCheckout(): Promise<void> {
    if (busy || !order) return;
    const input = buildCheckoutInput();
    if (!input) { setError("We could not start the payment. Nothing was charged twice."); return; }
    setCheckoutInput(input);
    setBusy("checkout"); setError(""); setNotice("");
    try {
      setCheckout(await startGroupCheckout(getToken, order.id, input));
    } catch (caught) {
      setError(caught instanceof GroupBuyerError ? caught.message : "We could not start the payment. Nothing was charged twice.");
    } finally { setBusy(null); }
  }

  async function handleRecoverCheckout(): Promise<void> {
    if (busy || !order || !checkoutInput) return;
    setBusy("recover"); setError(""); setNotice("");
    try {
      setCheckout(await recoverGroupCheckout(getToken, order.id, checkoutInput));
    } catch (caught) {
      setError(caught instanceof GroupBuyerError ? caught.message : "We could not recover that checkout. Nothing was charged twice.");
    } finally { setBusy(null); }
  }

  async function loadProgress(orderId: string, groupIdValue: string, refresh: boolean): Promise<void> {
    const [orderResponse, recoveryResponse] = await Promise.all([
      readGroupOrder(getToken, orderId, groupIdValue),
      refresh ? recheckGroupRecovery(getToken, orderId) : readGroupRecovery(getToken, orderId),
    ]);
    setOrder(orderResponse.order); setGroupId(groupIdValue); setRecovery(recoveryResponse.order); setStep("progress");
  }

  async function handleViewProgress(): Promise<void> {
    if (busy || !order) return;
    setBusy("progress"); setError(""); setNotice("");
    try { await loadProgress(order.id, order.groupId, false); }
    catch (caught) { setError(caught instanceof GroupBuyerError ? caught.message : GROUPS_RECOVERY_ERROR); }
    finally { setBusy(null); }
  }

  async function handleRefreshProgress(): Promise<void> {
    if (busy || !order) return;
    setBusy("progress"); setError(""); setNotice("");
    try { await loadProgress(order.id, order.groupId, true); setNotice("Status refreshed."); }
    catch (caught) { setError(caught instanceof GroupBuyerError ? caught.message : GROUPS_RECOVERY_ERROR); }
    finally { setBusy(null); }
  }

  if (!isLoaded) return <Frame><LoadingStep reason="Checking your session…" /></Frame>;
  if (!isSignedIn) {
    return (
      <Frame>
        <GoalNextStep reason="Sign in to buy seats for your candidates and manage your group orders.">
          <div className="mt-3"><GoalButton variant="primary" onClick={() => openSignIn()}>Sign in</GoalButton></div>
        </GoalNextStep>
      </Frame>
    );
  }
  if (resumeLoading) return <Frame><LoadingStep reason="Loading your group order…" /></Frame>;
  if (resumeError) {
    return (
      <Frame>
        <div className="mt-6 grid gap-3">
          <GoalFieldError role="alert">{resumeError}</GoalFieldError>
          <GoalNextStep reason="We could not load that group order. Try again, or start a new group.">
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <GoalButton variant="primary" onClick={() => setResumeAttempt(value => value + 1)}>Try again</GoalButton>
              <GoalButton variant="ghost" onClick={() => { setResumeError(""); resetFlow("initial"); }}>Start a new group</GoalButton>
            </div>
          </GoalNextStep>
        </div>
      </Frame>
    );
  }

  return (
    <Frame>
      {offline ? <p role="status" className="mt-4 text-g-meta text-g-ink-2">{GROUPS_OFFLINE}</p> : null}
      {step === "recipients" ? (
        <GoalGroupRecipients
          recipientInput={recipientInput}
          onRecipientInputChange={value => { setRecipientInput(value); setError(""); }}
          parsed={parsed}
          diagnosticsReviewed={diagnosticsReviewed}
          onDiagnosticsReviewedChange={setDiagnosticsReviewed}
          busy={busy === "quote"}
          error={error}
          offline={offline}
          onContinue={handleRecipientsContinue}
        />
      ) : null}
      {step === "plans" ? (
        <GoalGroupPlans
          emails={emails}
          selections={selections}
          onPlanChange={handlePlanChange}
          onExtraChange={handleExtraChange}
          currency={currency}
          onCurrencyChange={setCurrency}
          mode={mode}
          busy={busy === "quote"}
          error={error}
          offline={offline}
          onBack={() => { setStep("recipients"); setError(""); }}
          onQuote={() => { void handleQuote(); }}
        />
      ) : null}
      {step === "quote" && quote ? (
        <GoalGroupQuote
          quote={quote}
          expired={quoteExpired}
          busy={busy === "confirm" || busy === "quote"}
          error={error}
          offline={offline}
          onBack={() => { setStep("plans"); setQuote(null); setError(""); setNotice(""); }}
          onRequote={() => { void handleRequote(); }}
          onConfirm={() => { void handleConfirm(); }}
        />
      ) : null}
      {step === "checkout" && order ? (
        <GoalGroupCheckout
          order={order}
          checkout={checkout}
          busy={busy === "checkout" || busy === "recover"}
          error={error}
          offline={offline}
          onCheckout={() => { void handleCheckout(); }}
          onRecover={() => { void handleRecoverCheckout(); }}
          onViewProgress={() => { void handleViewProgress(); }}
          onStartNew={() => resetFlow("initial")}
        />
      ) : null}
      {step === "progress" && order ? (
        <GoalGroupProgress
          order={order}
          recovery={recovery}
          busy={busy === "progress"}
          error={error}
          notice={notice}
          offline={offline}
          onRefresh={() => { void handleRefreshProgress(); }}
          onAddSeat={() => { if (groupId) resetFlow("addition", groupId); }}
          onStartNew={() => resetFlow("initial")}
        />
      ) : null}
    </Frame>
  );
}
