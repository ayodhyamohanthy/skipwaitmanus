// PUSH-web (D-427/D-435/D-489): the one quiet Settings device control and the
// success-moment offer. Plain goal-token controls (no goal primitive import, so
// the goal boundary stays intact); permission is only requested from an
// explicit tap and browser permission alone never counts as saved consent.
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/_core/auth";
import { InlineError, Section } from "@/pages/goal/settings/settingsParts";
import { INSTALL_SUCCESS_EVENT } from "@/lib/appBadge";
import { trackClarityEvent } from "@/lib/clarity";
import {
  DEFAULT_QUIET_END_MINUTE, DEFAULT_QUIET_START_MINUTE,
  detectPushCapability, enableDevicePush, installedOpenEligibility, isStandaloneDisplay, loadPushState,
  markFirstOpenSeen, offerDecision, offerRoleFor, readDevicePushBinding, readPushOfferRecord,
  recordOfferBlocked, recordOfferDismissal, savePushPreferences, turnOffDevicePush,
  type DevicePushBinding, type OfferRole,
} from "@/lib/webPush";

const BLOCKED_MESSAGE = "Notifications are blocked in this browser. Allow them in your browser settings to turn them on.";
const UNSUPPORTED_MESSAGE = "This browser doesn't support device notifications.";
const INSECURE_MESSAGE = "Notifications need a secure connection to skipwait.me.";
const IOS_NOT_INSTALLED_MESSAGE = "On iPhone and iPad, notifications work only in the SkipWait app added to your Home Screen.";
const OFFLINE_REASON = "Reconnect to change notifications on this device.";
const STACKING_SELECTOR = '[role="dialog"], [role="alertdialog"], [data-testid="install-bar"]';
const EQUAL_QUIET_MESSAGE = "Choose different quiet-hour start and end times.";

type TokenSource = () => Promise<string | null | undefined>;
type SettingsView =
  | { phase: "loading" }
  | { phase: "hidden" }
  | { phase: "error"; message: string }
  | { phase: "unavailable"; message: string }
  | { phase: "ready"; binding: DevicePushBinding | null };

function messageForCapability(reason: "unsupported" | "insecure_context" | "ios_not_installed"): string {
  if (reason === "insecure_context") return INSECURE_MESSAGE;
  if (reason === "ios_not_installed") return IOS_NOT_INSTALLED_MESSAGE;
  return UNSUPPORTED_MESSAGE;
}

function permissionNow(): NotificationPermission {
  try { return typeof Notification === "undefined" ? "default" : Notification.permission; } catch { return "default"; }
}

function deviceKind(): "installed" | "phone" | "desktop" {
  if (isStandaloneDisplay()) return "installed";
  try { return /Mobi|Android|iPhone|iPad|iPod/.test(navigator.userAgent) ? "phone" : "desktop"; } catch { return "desktop"; }
}

function timeLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

function parseTime(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function browserTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone) return zone;
  } catch { /* fall back to UTC */ }
  return "UTC";
}

function timeZoneChoices(current: string): string[] {
  let zones: string[] = [];
  try {
    const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
    if (typeof intl.supportedValuesOf === "function") zones = intl.supportedValuesOf("timeZone");
  } catch { zones = []; }
  return Array.from(new Set<string>(["UTC", current, "Asia/Kolkata", "America/New_York", ...zones])).sort((left, right) => left.localeCompare(right));
}

function ActionButton({ children, onClick, busy, blocked, tone = "outline" }: {
  children: string; onClick: () => void; busy: boolean; blocked: boolean; tone?: "outline" | "primary";
}) {
  const inert = busy || blocked;
  return (
    <button
      type="button"
      aria-disabled={inert ? "true" : undefined}
      aria-busy={busy ? "true" : undefined}
      onClick={inert ? undefined : onClick}
      className={`inline-flex min-h-11 shrink-0 items-center justify-center rounded-g-control px-3 text-g-label transition-colors duration-(--g-dur-hover) ease-g-out ${
        tone === "primary"
          ? "bg-g-primary font-semibold text-g-on-primary hover:bg-g-primary-hover"
          : "border border-g-control-edge text-g-ink hover:bg-g-surface-hover"
      }${inert ? " cursor-not-allowed" : ""}`}
    >
      {busy ? "Saving…" : children}
    </button>
  );
}

/** Settings > Notifications: one flat "Updates on this device" row, its quiet hours and honest states. */
export function WebPushSettings({ getToken, online }: { getToken: TokenSource; online: boolean }) {
  const [view, setView] = useState<SettingsView>({ phase: "loading" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [quietError, setQuietError] = useState("");
  const [quietStart, setQuietStart] = useState(timeLabel(DEFAULT_QUIET_START_MINUTE));
  const [quietEnd, setQuietEnd] = useState(timeLabel(DEFAULT_QUIET_END_MINUTE));
  const [timeZone, setTimeZone] = useState(browserTimeZone());

  // The device's saved quiet hours reach the fields in the same render that shows its controls.
  // A later effect could land after the person's first edit and silently overwrite it.
  const showReady = useCallback((binding: DevicePushBinding | null) => {
    setView({ phase: "ready", binding });
    if (binding?.state === "enabled") {
      setQuietStart(timeLabel(binding.quietStartMinute));
      setQuietEnd(timeLabel(binding.quietEndMinute));
      setTimeZone(binding.timeZone);
    }
  }, []);

  const load = useCallback(async () => {
    if (!online) {
      const binding = readDevicePushBinding();
      if (binding) { showReady(binding); return; }
    }
    setView({ phase: "loading" });
    const result = await loadPushState({ getToken });
    if (!result.ok) { setView({ phase: "error", message: result.message }); return; }
    if (result.state.state === "unavailable") {
      if (result.state.reason === "disabled") { setView({ phase: "hidden" }); return; }
      const message = result.state.reason === "configuration_unavailable"
        ? "Notifications aren't ready right now. Try again later."
        : result.state.reason === "permission_denied" ? BLOCKED_MESSAGE
          : result.state.reason === "insecure_context" ? INSECURE_MESSAGE : UNSUPPORTED_MESSAGE;
      setView({ phase: "unavailable", message });
      return;
    }
    const capability = detectPushCapability({ getToken });
    if (!capability.ok) { setView({ phase: "unavailable", message: messageForCapability(capability.reason) }); return; }
    if (permissionNow() === "denied") {
      const binding = readDevicePushBinding();
      // One-tap off must stay reachable even after the browser permission is blocked.
      if (binding?.state === "enabled") { showReady(binding); return; }
      setView({ phase: "unavailable", message: BLOCKED_MESSAGE });
      return;
    }
    showReady(readDevicePushBinding());
  }, [getToken, online, showReady]);

  useEffect(() => { void load(); }, [load]);

  const binding = view.phase === "ready" ? view.binding : null;

  async function enable() {
    if (busy || !online) return;
    setBusy(true); setMessage(""); setError(""); setQuietError("");
    trackClarityEvent(`push_enable_tapped_settings_${deviceKind()}`);
    const result = await enableDevicePush({ getToken });
    setBusy(false);
    if (result.ok) {
      trackClarityEvent(`push_browser_granted_settings_${deviceKind()}`);
      showReady(result.binding);
      setMessage(result.previewReady ? "Notifications are on for this device." : "Notifications are on for this device. This browser can only show a general update.");
      return;
    }
    if (result.reason === "permission_denied") {
      trackClarityEvent(`push_blocked_settings_${deviceKind()}`);
      recordOfferBlocked();
      setView({ phase: "unavailable", message: BLOCKED_MESSAGE });
      return;
    }
    if (result.reason === "disabled") { setView({ phase: "hidden" }); return; }
    if (result.reason === "unsupported" || result.reason === "insecure_context" || result.reason === "ios_not_installed") {
      setView({ phase: "unavailable", message: result.message });
      return;
    }
    setError(result.message);
  }

  async function disable() {
    if (busy || !online) return;
    setBusy(true); setMessage(""); setError(""); setQuietError("");
    const result = await turnOffDevicePush({ getToken });
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    showReady(readDevicePushBinding());
    setMessage(result.browserCleared ? "Updates are off for this device." : result.message ?? "Updates are off for this device.");
  }

  async function saveQuietHours() {
    setQuietError(""); setMessage(""); setError("");
    const start = parseTime(quietStart);
    const end = parseTime(quietEnd);
    if (start === null || end === null || start === end) { setQuietError(EQUAL_QUIET_MESSAGE); return; }
    if (busy || !online) return;
    setBusy(true);
    const result = await savePushPreferences({ timeZone, quietStartMinute: start, quietEndMinute: end }, { getToken });
    setBusy(false);
    if (result.ok) { showReady(result.binding); setMessage("Quiet hours saved."); }
    else setQuietError(result.message);
  }

  if (view.phase === "hidden" || view.phase === "loading") return null;
  if (view.phase === "error") {
    return (
      <Section title="Updates on this device">
        <p role="alert" className="mt-2 text-g-meta text-g-ink-2">{view.message}</p>
        <div className="mt-2"><ActionButton busy={false} blocked={!online} onClick={() => { void load(); }}>Check again</ActionButton></div>
      </Section>
    );
  }
  if (view.phase === "unavailable") {
    return (
      <Section title="Updates on this device">
        <p className="mt-2 text-g-meta text-g-ink-2">{view.message}</p>
      </Section>
    );
  }
  const enabled = binding?.state === "enabled";
  const blockedPermission = permissionNow() === "denied";
  const zoneChoices = timeZoneChoices(timeZone);
  return (
    <Section title="Updates on this device">
      {/* The section heading is the only label: repeating it as the row's own title read as an
          unfinished page (23 Dec 2026). The row starts with what the control does. */}
      <div className="flex min-h-14 items-center justify-between gap-4 border-b border-g-hairline py-3 last:border-0">
        <p className="min-w-0 text-pretty text-g-meta text-g-ink-2">Get a notification when a referrer answers or someone asks for a referral. At most one a day, quiet at night.</p>
        <span className="shrink-0">
          {enabled
            ? <ActionButton busy={busy} blocked={!online} onClick={() => { void disable(); }}>Turn off notifications</ActionButton>
            : <ActionButton busy={busy} blocked={!online} onClick={() => { void enable(); }}>Turn on notifications</ActionButton>}
        </span>
      </div>
      {!online ? <p className="mt-2 text-g-meta text-g-ink-3">{OFFLINE_REASON}</p> : null}
      {enabled && blockedPermission ? <p className="mt-2 text-g-meta text-g-ink-2">{BLOCKED_MESSAGE} You can still turn notifications off for this account here.</p> : null}
      {enabled ? (
        <div className="mt-3 rounded-g-tile border border-g-hairline p-3">
          <p className="text-g-meta text-g-ink-2">Quiet hours use this device's time zone. No update is sent during them.</p>
          <div className="mt-3 grid gap-3 max-gdesk:grid-cols-1 gdesk:grid-cols-[1fr_1fr_1.4fr]">
            <label className="flex flex-col gap-1 text-g-meta text-g-ink-2">
              Quiet start
              <input
                aria-label="Quiet start" type="time" value={quietStart}
                onChange={event => setQuietStart(event.target.value)}
                className="min-h-11 rounded-g-control border border-g-control-edge bg-g-surface px-2 text-g-label text-g-ink"
              />
            </label>
            <label className="flex flex-col gap-1 text-g-meta text-g-ink-2">
              Quiet end
              <input
                aria-label="Quiet end" type="time" value={quietEnd}
                onChange={event => setQuietEnd(event.target.value)}
                className="min-h-11 rounded-g-control border border-g-control-edge bg-g-surface px-2 text-g-label text-g-ink"
              />
            </label>
            <label className="flex flex-col gap-1 text-g-meta text-g-ink-2">
              Time zone
              <select
                aria-label="Time zone" value={timeZone}
                onChange={event => setTimeZone(event.target.value)}
                className="min-h-11 rounded-g-control border border-g-control-edge bg-g-surface px-2 text-g-label text-g-ink"
              >
                {zoneChoices.map(zone => <option key={zone} value={zone}>{zone}</option>)}
              </select>
            </label>
          </div>
          <div className="mt-3">
            <ActionButton busy={busy} blocked={!online} onClick={() => { void saveQuietHours(); }}>Save quiet hours</ActionButton>
          </div>
          {quietError ? <InlineError>{quietError}</InlineError> : null}
        </div>
      ) : null}
      {message ? <p role="status" className="mt-3 text-g-meta text-g-ink">{message}</p> : null}
      {error ? <InlineError>{error}</InlineError> : null}
    </Section>
  );
}

function offerCopy(role: OfferRole, companyName: string | null): string {
  if (role === "referrer") {
    return companyName
      ? `Know when someone asks for a referral at ${companyName}. At most one a day.`
      : "Know when someone asks for a referral at your company. At most one a day.";
  }
  if (role === "seeker") return "Get a ping when a referrer answers. At most one a day, quiet at night.";
  return "Get a notification when there's an update for you. At most one a day, quiet at night.";
}

/** D-489 offer: one per real moment, never on a first visit, never stacked or auto-prompting. */
export function WebPushOffer() {
  const auth = useAuth();
  const [offer, setOffer] = useState<{ role: OfferRole; companyName: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    if (!auth.isLoaded || !auth.isSignedIn) { setOffer(null); return; }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let observer: MutationObserver | null = null;
    const getToken = auth.getToken;
    const show = (roleInfo: { role: OfferRole; companyName: string | null }) => {
      if (cancelled) return;
      setOffer(roleInfo); setError(""); setBlocked(false);
      const role = roleInfo.role === "unknown" ? "seeker" : roleInfo.role;
      trackClarityEvent(`push_offer_shown_${role}_${deviceKind()}`);
    };
    const tryOffer = async (source: "success" | "installed-open" | "work-email") => {
      if (cancelled || busyRef.current) return;
      if (document.querySelector('[data-skipwait-push-offer="open"]')) return;
      const record = readPushOfferRecord();
      if (source === "installed-open") {
        if (record.firstOpenSeen) return;
        markFirstOpenSeen();
      }
      const capability = detectPushCapability({ getToken });
      if (!capability.ok) return;
      const binding = readDevicePushBinding();
      const online = typeof navigator === "undefined" ? true : navigator.onLine !== false;
      if (offerDecision(record, { now: Date.now(), permission: permissionNow(), enabled: binding?.state === "enabled", online }) !== "offer") return;
      const stateResult = await loadPushState({ getToken });
      if (cancelled || !stateResult.ok || stateResult.state.state !== "available") return;
      let roleInfo: { role: OfferRole; companyName: string | null };
      if (source === "installed-open") {
        const eligibility = await installedOpenEligibility({ getToken });
        if (cancelled || !eligibility.eligible) return;
        roleInfo = { role: eligibility.role ?? "unknown", companyName: eligibility.companyName };
      } else {
        roleInfo = await offerRoleFor({ getToken });
        // D-489: the work-email verification moment is for a verified referrer only.
        if (source === "work-email") {
          if (roleInfo.role !== "referrer") return;
          try { window.sessionStorage.setItem("skipwait:push-work-email-offer-v1", "1"); } catch { /* memory only */ }
        }
      }
      if (cancelled) return;
      if (document.querySelector(STACKING_SELECTOR)) {
        observer = new MutationObserver(() => {
          if (document.querySelector(STACKING_SELECTOR)) return;
          observer?.disconnect(); observer = null;
          show(roleInfo);
        });
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["role"] });
        return;
      }
      show(roleInfo);
    };
    const onSuccess = () => {
      if (timer !== null) clearTimeout(timer);
      // Let the existing install offer open first; never stack on the same win.
      timer = setTimeout(() => { timer = null; void tryOffer("success"); }, 300);
    };
    window.addEventListener(INSTALL_SUCCESS_EVENT, onSuccess);
    if (isStandaloneDisplay()) {
      if (!readPushOfferRecord().firstOpenSeen) void tryOffer("installed-open");
    } else {
      // WorkEmailSignIn sets this session key before verifying, then reloads;
      // one offer after that verification, never again in the same session.
      try {
        const workEmailKey = "skipwait:employee-sign-in-email";
        const offeredKey = "skipwait:push-work-email-offer-v1";
        if (window.sessionStorage.getItem(workEmailKey) && !window.sessionStorage.getItem(offeredKey)) {
          void tryOffer("work-email");
        }
      } catch { /* session storage unavailable: no offer */ }
    }
    return () => {
      cancelled = true;
      window.removeEventListener(INSTALL_SUCCESS_EVENT, onSuccess);
      if (timer !== null) clearTimeout(timer);
      observer?.disconnect();
    };
  }, [auth.isLoaded, auth.isSignedIn, auth.getToken]);

  if (!offer) return null;
  const roleKey = offer.role === "unknown" ? "seeker" : offer.role;
  async function enableFromOffer() {
    if (busy || !offer) return;
    setBusy(true); busyRef.current = true; setError("");
    trackClarityEvent(`push_enable_tapped_${roleKey}_${deviceKind()}`);
    const result = await enableDevicePush({ getToken: auth.getToken });
    setBusy(false); busyRef.current = false;
    if (result.ok) {
      trackClarityEvent(`push_browser_granted_${roleKey}_${deviceKind()}`);
      trackClarityEvent(`push_saved_${roleKey}_${deviceKind()}`);
      setOffer(null);
      return;
    }
    if (result.reason === "permission_denied") {
      trackClarityEvent(`push_blocked_${roleKey}_${deviceKind()}`);
      recordOfferBlocked();
      setBlocked(true);
      setError(result.message);
      return;
    }
    setError(result.message);
  }
  function dismiss() {
    recordOfferDismissal();
    trackClarityEvent(`push_offer_dismissed_${roleKey}_${deviceKind()}`);
    setOffer(null);
  }
  return (
    <div
      role="region"
      aria-label="Turn on notifications"
      data-skipwait-push-offer="open"
      className="g-scope fixed inset-x-3 bottom-3 z-30 mx-auto max-w-md rounded-g-tile border border-g-hairline bg-g-surface p-4 text-g-ink shadow-g-popover max-gdesk:pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <p className="text-g-label font-semibold text-g-ink">{offerCopy(offer.role, offer.companyName)}</p>
      {error ? <p role="alert" className="mt-2 text-g-meta text-g-ink-2">{error}</p> : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!blocked
          ? <ActionButton tone="primary" busy={busy} blocked={false} onClick={() => { void enableFromOffer(); }}>Turn on</ActionButton>
          : null}
        <ActionButton busy={false} blocked={false} onClick={dismiss}>Not now</ActionButton>
      </div>
    </div>
  );
}
