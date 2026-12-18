// Goal /settings > Notifications: "Alerts beyond email" (D-571, packet
// docs/plans/ALERTS-channels.md). Slack and Microsoft Teams incoming webhooks
// are free; WhatsApp sits behind its own switch and verifies the number with a
// six-digit code. The section hides while ALERTS_CHANNELS_ENABLED is false and
// never redraws a saved webhook URL, phone number or code.
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GoalButton, GoalErrorState } from "@/components/goal";
import {
  ALERT_CHANNELS_CONNECT_ERROR, ALERT_CHANNELS_DISCONNECT_ERROR,
  ALERT_CHANNELS_WHATSAPP_START_ERROR, ALERT_CHANNELS_WHATSAPP_VERIFY_ERROR,
  connectAlertChannel, disconnectAlertChannel, fetchAlertChannel, settingsKeys,
  startWhatsAppAlertChannel, verifyWhatsAppAlertChannel,
  type AlertChannelDestination, type AlertChannelKind, type AlertChannelLookup, type TokenSource,
} from "@/components/settings/settingsApi";
import { DoneNote, InlineError, Section } from "./settingsParts";

// Mirrors shared/alertChannels.ts switches and validators until the
// ALERTS-channels-contracts dependency lands on main (D-315, D-571). At
// adaptation, import these names from "@shared/alertChannels" so the release
// rows flip the same constants the UI reads.
export const ALERTS_CHANNELS_ENABLED = false;
export const WHATSAPP_ALERTS_ENABLED = false;

export type AlertChannelFlags = { channels: boolean; whatsapp: boolean };

const SLACK_ERROR = "Slack incoming webhooks start with https://hooks.slack.com/";
const TEAMS_ERROR = "Use a Microsoft Teams webhook URL from webhook.office.com or logic.azure.com.";
const PHONE_ERROR = "Enter a phone number in international format, like +14155550123.";
const CODE_ERROR = "Enter the 6 digits from your WhatsApp message.";
const OFFLINE_REASON = "Reconnect to change your alert channel.";
const MAX_SLACK_WEBHOOK_URL_LENGTH = 512;
const MAX_TEAMS_WEBHOOK_URL_LENGTH = 2048;

function isValidSlackAlertWebhookUrl(value: string): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_SLACK_WEBHOOK_URL_LENGTH) return false;
  if (/[\u0000-\u001F\u007F\s]/.test(value)) return false;
  let parsed: URL;
  try { parsed = new URL(value); } catch { return false; }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.port) return false;
  const host = parsed.hostname.toLowerCase();
  return host === "hooks.slack.com" || host === "hooks.slack.com.";
}

function isValidTeamsAlertWebhookUrl(value: string): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_TEAMS_WEBHOOK_URL_LENGTH) return false;
  if (/[\u0000-\u001F\u007F\s]/.test(value)) return false;
  let parsed: URL;
  try { parsed = new URL(value); } catch { return false; }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash || parsed.port) return false;
  const host = parsed.hostname.toLowerCase();
  if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.webhook\.office\.com$/.test(host)) {
    return parsed.search === "" && /^\/webhookb2\/[^/]+(?:\/.*)?$/.test(parsed.pathname);
  }
  if (/^prod-\d+\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.logic\.azure\.com$/.test(host)) {
    return parsed.search.length > 1 && /^\/workflows\/[^/]+\/triggers\/manual\/paths\/invoke$/.test(parsed.pathname);
  }
  return false;
}

function normalizeWhatsAppPhone(value: string): string | null {
  if (typeof value !== "string" || value.length > 64) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  let digits = "";
  for (let index = 0; index < trimmed.length; index += 1) {
    const character = trimmed[index];
    if (character >= "0" && character <= "9") { digits += character; continue; }
    if (character === "+") { if (index !== 0) return null; continue; }
    if (character === " " || character === "-" || character === "(" || character === ")" || character === ".") continue;
    return null;
  }
  if (digits.length < 8 || digits.length > 15 || digits[0] === "0") return null;
  return `+${digits}`;
}

const CHANNEL_LABELS: Record<AlertChannelKind, string> = { slack: "Slack", teams: "Microsoft Teams", whatsapp: "WhatsApp" };
type ConnectChoice = "slack" | "teams" | "whatsapp";
type FieldCopy = { label: string; hint: string; placeholder: string; inputMode: "url" | "tel"; button: string; error: string; empty: string };

const FIELDS: Record<ConnectChoice, FieldCopy> = {
  slack: { label: "Slack incoming-webhook URL", hint: "Create an incoming webhook in your Slack workspace and paste its URL here.", placeholder: "https://hooks.slack.com/services/…", inputMode: "url", button: "Connect Slack", error: SLACK_ERROR, empty: "Paste your Slack webhook URL first." },
  teams: { label: "Microsoft Teams webhook URL", hint: "Use the incoming webhook URL from your Teams channel.", placeholder: "https://…webhook.office.com/webhookb2/…", inputMode: "url", button: "Connect Microsoft Teams", error: TEAMS_ERROR, empty: "Paste your Microsoft Teams webhook URL first." },
  whatsapp: { label: "WhatsApp phone number", hint: "International format with country code, like +14155550123.", placeholder: "+14155550123", inputMode: "tel", button: "Send verification code", error: PHONE_ERROR, empty: "Enter your WhatsApp phone number first." },
};

const messageOf = (reason: unknown, fallback: string) => (reason instanceof Error && reason.message ? reason.message : fallback);

export function AlertsBeyondEmail({ getToken, online, flags }: { getToken: TokenSource; online: boolean; flags: AlertChannelFlags }) {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: settingsKeys.alertChannels,
    enabled: flags.channels && online,
    queryFn: () => fetchAlertChannel(getToken),
  });
  const [choice, setChoice] = useState<ConnectChoice>("slack");
  const [value, setValue] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  const begin = () => { setNotice(""); setActionError(""); };
  const setLookup = (destination: AlertChannelDestination | null) =>
    queryClient.setQueryData<AlertChannelLookup>(settingsKeys.alertChannels, { state: "ready", destination });

  const connect = useMutation({
    mutationFn: (input: { channel: "slack" | "teams"; webhookUrl: string }) => connectAlertChannel(input.channel, input.webhookUrl, getToken),
    onMutate: begin,
    onSuccess: destination => { setLookup(destination); setValue(""); setShowForm(false); setNotice(`${CHANNEL_LABELS[destination.channel]} is connected.`); },
    onError: error => setActionError(messageOf(error, ALERT_CHANNELS_CONNECT_ERROR)),
  });
  const disconnect = useMutation({
    mutationFn: () => disconnectAlertChannel(getToken),
    onMutate: begin,
    onSuccess: () => { setLookup(null); setCode(""); setValue(""); setShowForm(false); setNotice("Your alert channel is disconnected."); },
    onError: error => setActionError(messageOf(error, ALERT_CHANNELS_DISCONNECT_ERROR)),
  });
  const start = useMutation({
    mutationFn: (phone: string) => startWhatsAppAlertChannel(phone, getToken),
    onMutate: begin,
    onSuccess: destination => { setLookup(destination); setValue(""); setShowForm(false); setNotice("We sent a 6-digit code to your WhatsApp number."); },
    onError: error => setActionError(messageOf(error, ALERT_CHANNELS_WHATSAPP_START_ERROR)),
  });
  const verify = useMutation({
    mutationFn: (verificationCode: string) => verifyWhatsAppAlertChannel(verificationCode, getToken),
    onMutate: begin,
    onSuccess: destination => { setLookup(destination); setCode(""); setNotice("WhatsApp is verified and connected."); },
    onError: error => setActionError(messageOf(error, ALERT_CHANNELS_WHATSAPP_VERIFY_ERROR)),
  });

  if (!flags.channels) return null;
  const shell = (children: ReactNode) => (
    <Section title="Alerts beyond email">
      <div data-skipwait-screen="alert-channels">{children}</div>
    </Section>
  );
  if (!online && !status.data) return shell(<p role="status" className="mt-2 text-g-meta text-g-ink-2">You're offline. Reconnect to see or change your alert channel.</p>);
  if (status.isPending) return shell(<p role="status" className="mt-2 text-g-meta text-g-ink-3">Checking your alert channel…</p>);
  if (status.isError) return shell(<GoalErrorState className="mt-3 px-0" title="We could not load your alert channel." body="Nothing was changed. Check your connection and try again." retry={{ label: "Try again", onClick: () => { void status.refetch(); } }} />);
  if (status.data.state === "unavailable") return null;
  if (status.data.state === "signed_out") return shell(<p role="status" className="mt-2 text-g-meta text-g-ink-2">Sign in to connect an alert channel.</p>);

  const destination = status.data.destination;
  const activeChoice: ConnectChoice = choice === "whatsapp" && !flags.whatsapp ? "slack" : choice;
  const field = FIELDS[activeChoice];
  const trimmed = value.trim();
  const normalizedPhone = normalizeWhatsAppPhone(trimmed);
  const validValue = activeChoice === "slack" ? isValidSlackAlertWebhookUrl(trimmed)
    : activeChoice === "teams" ? isValidTeamsAlertWebhookUrl(trimmed)
      : normalizedPhone !== null;
  const valueError = trimmed && !validValue ? field.error : "";
  const codeDigits = code.trim();
  const codeValid = /^\d{6}$/.test(codeDigits);
  const saving = connect.isPending || disconnect.isPending || start.isPending || verify.isPending;
  const connectReason = !online ? OFFLINE_REASON : trimmed.length === 0 ? field.empty : !validValue ? field.error : undefined;
  const verifyReason = !online ? OFFLINE_REASON : codeDigits.length === 0 ? "Enter the 6-digit code first." : !codeValid ? CODE_ERROR : undefined;
  const channelChoices: { value: ConnectChoice; label: string; hint: string }[] = [
    { value: "slack", label: "Slack", hint: "Post to a Slack channel with an incoming webhook." },
    { value: "teams", label: "Microsoft Teams", hint: "Post to a Teams channel with a webhook." },
    ...(flags.whatsapp ? [{ value: "whatsapp" as const, label: "WhatsApp", hint: "Get a text on WhatsApp after you verify your number." }] : []),
  ];

  const submitConnect = () => {
    if (connectReason !== undefined || saving) return;
    if (activeChoice === "whatsapp") {
      if (normalizedPhone !== null) start.mutate(normalizedPhone);
      return;
    }
    connect.mutate({ channel: activeChoice, webhookUrl: trimmed });
  };
  const toggleReplace = () => {
    begin();
    if (!showForm) {
      if (destination?.channel === "whatsapp" && flags.whatsapp) setChoice("whatsapp");
      else if (destination?.channel === "teams") setChoice("teams");
      else setChoice("slack");
      setValue("");
    }
    setShowForm(open => !open);
  };

  return shell(
    <>
      <p className="mt-2 text-g-meta text-g-ink-2">Send your daily SkipWait alert to one connected channel. At most one channel message a day, and only when something new matches. Email stays on and keeps the full record.</p>
      {!online ? <p role="status" className="mt-2 text-g-meta text-g-ink-3">{OFFLINE_REASON}</p> : null}
      {actionError ? <InlineError>{actionError}</InlineError> : null}
      {notice ? <DoneNote>{notice}</DoneNote> : null}
      {destination ? (
        destination.status === "pending_verification" ? (
          <div className="mt-3 rounded-g-tile border border-g-hairline p-3">
            <p className="text-g-label text-g-ink">WhatsApp verification pending</p>
            <p className="mt-1 break-words text-g-meta text-g-ink-2">We sent a 6-digit code to your WhatsApp number ({destination.hint}). Enter it to finish connecting.</p>
            <label htmlFor="goal-alert-whatsapp-code" className="mt-3 block text-g-label text-g-ink">6-digit verification code</label>
            <input id="goal-alert-whatsapp-code" name="whatsappCode" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={event => setCode(event.target.value)}
              className="mt-2 flex min-h-11 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-label text-g-ink" />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <GoalButton variant="outline" busy={verify.isPending} busyLabel="Verifying…" disabledReason={verifyReason} onClick={() => { if (verifyReason === undefined) verify.mutate(codeDigits); }}>Verify code</GoalButton>
              <GoalButton variant="ghost" busy={disconnect.isPending} busyLabel="Disconnecting…" disabledReason={!online ? OFFLINE_REASON : undefined} onClick={() => { if (online) disconnect.mutate(); }}>Disconnect alert channel</GoalButton>
            </div>
          </div>
        ) : (
          <div className="mt-3 rounded-g-tile border border-g-hairline p-3">
            <p className="text-g-label text-g-ink">{CHANNEL_LABELS[destination.channel]} connected</p>
            <p className="mt-1 break-words text-g-meta text-g-ink-3">{destination.hint}</p>
            <p className="mt-1 text-g-meta text-g-ink-2">Your daily alert goes here when there is something new. Email stays on.</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <GoalButton variant="outline" busy={disconnect.isPending} busyLabel="Disconnecting…" disabledReason={!online ? OFFLINE_REASON : undefined} onClick={() => { if (online) disconnect.mutate(); }}>Disconnect alert channel</GoalButton>
              <GoalButton variant="ghost" onClick={toggleReplace}>{showForm ? "Cancel replace" : "Replace channel"}</GoalButton>
            </div>
          </div>
        )
      ) : null}
      {!destination || showForm ? (
        <form className="mt-3" onSubmit={event => { event.preventDefault(); submitConnect(); }}>
          <fieldset>
            <legend className="text-g-label text-g-ink">Channel</legend>
            <div className="mt-2 grid gap-2">
              {channelChoices.map(option => (
                <label key={option.value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-g-label text-g-ink">
                  <input type="radio" name="alert-channel" value={option.value} checked={activeChoice === option.value} onChange={() => { begin(); setChoice(option.value); setValue(""); }} className="size-4 shrink-0" />
                  <span className="min-w-0"><strong className="block">{option.label}</strong><small className="block text-g-meta text-g-ink-3">{option.hint}</small></span>
                </label>
              ))}
            </div>
          </fieldset>
          <label htmlFor="goal-alert-channel-value" className="mt-3 block text-g-label text-g-ink">{field.label}</label>
          <p className="mt-1 text-g-meta text-g-ink-3">{field.hint}</p>
          <input id="goal-alert-channel-value" name="alertChannelValue" type={activeChoice === "whatsapp" ? "tel" : "url"} inputMode={field.inputMode} autoComplete="off" placeholder={field.placeholder} value={value} onChange={event => setValue(event.target.value)}
            className="mt-2 flex min-h-11 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-label text-g-ink" />
          {valueError ? <InlineError>{valueError}</InlineError> : null}
          <GoalButton type="submit" className="mt-3" variant="outline" busy={connect.isPending || start.isPending} busyLabel={activeChoice === "whatsapp" ? "Sending code…" : "Connecting…"} disabledReason={connectReason}>{field.button}</GoalButton>
        </form>
      ) : null}
      <p className="mt-3 text-g-meta text-g-ink-3">Messages carry only what the email digest shows: company names, job titles, locations and links. They never include your resume, requests or sign-in links. Disconnect any time; it takes effect for the next alert.</p>
    </>,
  );
}

export default function AlertChannelsSettings({ getToken, online }: { getToken: TokenSource; online: boolean }) {
  if (!ALERTS_CHANNELS_ENABLED) return null;
  return <AlertsBeyondEmail getToken={getToken} online={online} flags={{ channels: ALERTS_CHANNELS_ENABLED, whatsapp: WHATSAPP_ALERTS_ENABLED }} />;
}
