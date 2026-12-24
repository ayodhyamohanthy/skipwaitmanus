// ALERTS-channels contracts (D-571, docs/plans/ALERTS-channels.md §3, §5, §7).
// Pure contracts only: validation, masked hints, switches and digest payload builders.
// Persistence, routes, delivery, webhooks and the UI land in the later ALERTS-channels rows.
import { z } from "zod";
import { MAX_DIGEST_JOB_ITEMS } from "./seekerJobAlerts";

// ALERTS-channels-release (D-571 (9), D-497): free Slack/Microsoft Teams channels are released;
// setting ALERTS_CHANNELS_ENABLED back to false is the one-line rollback (every route answers 404
// before body parsing or identity work and the settings section renders nothing). WhatsApp stays
// owner-gated behind WHATSAPP_ALERTS_ENABLED = false until ALERTS-whatsapp-release.
export const ALERTS_CHANNELS_ENABLED = true;
export const WHATSAPP_ALERTS_ENABLED = false;

export const ALERT_CHANNELS_PATH = "/api/alert-channels";
export const WHATSAPP_WEBHOOK_PATH = "/api/webhooks/whatsapp";
export const ALERT_CHANNELS_MAX_PER_PERSON_UTC_DAY = 1;

export const ALERT_CHANNELS_ORIGIN = "https://skipwait.me";
export const ALERT_CHANNELS_ALERTS_URL = `${ALERT_CHANNELS_ORIGIN}/alerts`;
export const ALERT_CHANNELS_SETTINGS_URL = `${ALERT_CHANNELS_ORIGIN}/settings?section=notifications`;

export const MAX_SLACK_WEBHOOK_URL_LENGTH = 512;
export const MAX_TEAMS_WEBHOOK_URL_LENGTH = 2048;
export const MAX_ALERT_CHANNEL_HINT_LENGTH = 120;
export const ALERT_CHANNEL_MAX_JOB_ITEMS = MAX_DIGEST_JOB_ITEMS;
export const ALERT_CHANNEL_MAX_COMPANY_ITEMS = 10;
export const MAX_ALERT_COMPANY_NAME_LENGTH = 120;
export const MAX_ALERT_JOB_TITLE_LENGTH = 160;
export const MAX_ALERT_LOCATION_LINE_LENGTH = 120;
export const MAX_ALERT_CHANNEL_URL_LENGTH = 1024;
const MAX_FALLBACK_TEXT_LENGTH = 3000;

// WhatsApp verification contract values (enforced by the ALERTS-channels backend row).
export const WHATSAPP_TEMPLATE_LANGUAGE = "en_US" as const;
export const WHATSAPP_TEMPLATE_PARAM_MAX_LENGTH = 1024;
export const WHATSAPP_VERIFY_CODE_LENGTH = 6;
export const WHATSAPP_VERIFY_CODE_TTL_MS = 10 * 60 * 1000;
export const WHATSAPP_VERIFY_MAX_ATTEMPTS = 5;
export const WHATSAPP_VERIFY_RESEND_INTERVAL_MS = 60 * 1000;
export const WHATSAPP_VERIFY_MAX_SENDS_PER_DAY = 3;

const PHONE_MESSAGE = "Enter a phone number in international format, like +14155550123.";
const SLACK_MESSAGE = "Paste a Slack incoming webhook URL that starts with https://hooks.slack.com/.";
const TEAMS_MESSAGE = "Paste a Microsoft Teams webhook URL from webhook.office.com or logic.azure.com.";
const CODE_MESSAGE = "Enter the 6-digit code we sent you.";

export const alertChannelSchema = z.enum(["slack", "teams", "whatsapp"]);
export type AlertChannel = z.infer<typeof alertChannelSchema>;
export const alertChannelDestinationStatusSchema = z.enum(["active", "pending_verification"]);
export type AlertChannelDestinationStatus = z.infer<typeof alertChannelDestinationStatusSchema>;

/** GET /api/alert-channels returns this masked status; an inactive row reads as `{ destination: null }`. */
export const alertChannelDestinationSchema = z.strictObject({
  channel: alertChannelSchema,
  status: alertChannelDestinationStatusSchema,
  hint: z.string().min(1).max(MAX_ALERT_CHANNEL_HINT_LENGTH),
});
export type AlertChannelDestination = z.infer<typeof alertChannelDestinationSchema>;
export const alertChannelStatusResponseSchema = z.strictObject({
  destination: alertChannelDestinationSchema.nullable(),
});
export type AlertChannelStatusResponse = z.infer<typeof alertChannelStatusResponseSchema>;
/** PUT slack/teams, POST whatsapp/start and POST whatsapp/verify return a non-null destination. */
export const alertChannelMutationResponseSchema = z.strictObject({
  destination: alertChannelDestinationSchema,
});
export type AlertChannelMutationResponse = z.infer<typeof alertChannelMutationResponseSchema>;

/** Slack: reuse the referrer validator's semantics, without accepting non-default ports. */
export function isValidSlackAlertWebhookUrl(value: string): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_SLACK_WEBHOOK_URL_LENGTH) return false;
  if (/[\u0000-\u001F\u007F\s]/.test(value)) return false;
  let parsed: URL;
  try { parsed = new URL(value); } catch { return false; }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.port) return false;
  const host = parsed.hostname.toLowerCase();
  return host === "hooks.slack.com" || host === "hooks.slack.com.";
}

/** Microsoft Teams: only the two Microsoft-published incoming webhook shapes (D-571 (3)). */
export function isValidTeamsAlertWebhookUrl(value: string): boolean {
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

export const slackChannelPutInputSchema = z.strictObject({
  webhookUrl: z.string().max(MAX_SLACK_WEBHOOK_URL_LENGTH, SLACK_MESSAGE).refine(isValidSlackAlertWebhookUrl, SLACK_MESSAGE),
});
export type SlackChannelPutInput = z.infer<typeof slackChannelPutInputSchema>;
export const teamsChannelPutInputSchema = z.strictObject({
  webhookUrl: z.string().max(MAX_TEAMS_WEBHOOK_URL_LENGTH, TEAMS_MESSAGE).refine(isValidTeamsAlertWebhookUrl, TEAMS_MESSAGE),
});
export type TeamsChannelPutInput = z.infer<typeof teamsChannelPutInputSchema>;

/** Normalizes formatting to E.164: optional leading +, digits only, 8-15 digits, no leading zero country code. */
export function normalizeWhatsAppPhone(value: string): string | null {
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

export const whatsappStartInputSchema = z.strictObject({
  phone: z.string().max(64, PHONE_MESSAGE)
    .transform(value => normalizeWhatsAppPhone(value) ?? "")
    .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/, PHONE_MESSAGE)),
});
export type WhatsappStartInput = z.infer<typeof whatsappStartInputSchema>;

export const whatsappVerifyInputSchema = z.strictObject({
  code: z.string().max(16, CODE_MESSAGE)
    .transform(value => value.trim())
    .pipe(z.string().regex(new RegExp(`^\\d{${WHATSAPP_VERIFY_CODE_LENGTH}}$`), CODE_MESSAGE)),
});
export type WhatsappVerifyInput = z.infer<typeof whatsappVerifyInputSchema>;

/** Masked hint stored in `destinationHint` and returned by GET: host only or the last two phone digits. */
export function maskAlertChannelDestination(channel: AlertChannel, destination: string): string {
  if (channel === "whatsapp") {
    const normalized = normalizeWhatsAppPhone(destination);
    const lastTwo = normalized === null ? "" : normalized.slice(-2);
    return truncate(`phone ending in ${lastTwo}`, MAX_ALERT_CHANNEL_HINT_LENGTH);
  }
  try {
    const parsed = new URL(destination);
    return truncate(`${parsed.protocol}//${parsed.hostname}/…`, MAX_ALERT_CHANNEL_HINT_LENGTH);
  } catch {
    return channel === "slack" ? "https://hooks.slack.com/…" : "https://…/…";
  }
}

export type AlertChannelCompanyFact = { companyName: string; companyUrl: string };
export type AlertChannelJobFact = { title: string; companyName: string; locationLine: string; url: string };
export type AlertChannelDigestFacts = { companyItems: AlertChannelCompanyFact[]; jobItems: AlertChannelJobFact[] };

/** Structural input: matches the sweep's digest item shapes, and extra fields are never copied out. */
export type AlertChannelDigestInput = {
  readonly companyItems?: readonly { readonly companyName?: string; readonly companyUrl?: string }[];
  readonly jobItems?: readonly {
    readonly title?: string; readonly companyName?: string; readonly locationLine?: string; readonly url?: string;
  }[];
};

function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  if (maxLength <= 1) return value.slice(0, Math.max(0, maxLength));
  return `${value.slice(0, maxLength - 1).trimEnd()}…`;
}

function cleanLine(value: string | undefined, maxLength: number): string {
  if (typeof value !== "string") return "";
  const collapsed = value.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim();
  return truncate(collapsed, maxLength);
}

function safeHttpsUrl(value: string | undefined): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_ALERT_CHANNEL_URL_LENGTH || /[\u0000-\u001F\u007F\s]/.test(trimmed)) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return "";
    return parsed.href.length <= MAX_ALERT_CHANNEL_URL_LENGTH ? parsed.href : "";
  } catch { return ""; }
}

/** Maps digest input to allowed channel facts only: names, titles, locations and HTTPS links. */
export function alertChannelDigestFacts(input: AlertChannelDigestInput): AlertChannelDigestFacts {
  const companyItems: AlertChannelCompanyFact[] = [];
  for (const item of input.companyItems ?? []) {
    const companyName = cleanLine(item.companyName, MAX_ALERT_COMPANY_NAME_LENGTH);
    if (companyName.length === 0) continue;
    companyItems.push({ companyName, companyUrl: safeHttpsUrl(item.companyUrl) });
    if (companyItems.length >= ALERT_CHANNEL_MAX_COMPANY_ITEMS) break;
  }
  const jobItems: AlertChannelJobFact[] = [];
  for (const item of input.jobItems ?? []) {
    const title = cleanLine(item.title, MAX_ALERT_JOB_TITLE_LENGTH);
    if (title.length === 0) continue;
    jobItems.push({
      title,
      companyName: cleanLine(item.companyName, MAX_ALERT_COMPANY_NAME_LENGTH),
      locationLine: cleanLine(item.locationLine, MAX_ALERT_LOCATION_LINE_LENGTH),
      url: safeHttpsUrl(item.url),
    });
    if (jobItems.length >= ALERT_CHANNEL_MAX_JOB_ITEMS) break;
  }
  return { companyItems, jobItems };
}

function summaryLine(companyCount: number, jobCount: number, prefix = "SkipWait daily alert: "): string {
  const parts: string[] = [];
  if (companyCount > 0) parts.push(`${companyCount} watched ${companyCount === 1 ? "company" : "companies"} with a verified insider`);
  if (jobCount > 0) parts.push(`${jobCount} new job ${jobCount === 1 ? "match" : "matches"}`);
  return `${prefix}${parts.join(" and ")}`;
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeSlack(value: string): string {
  return escapeHtmlText(value);
}

function escapeTeamsMarkdown(value: string): string {
  return value.replace(/[\\`*_~[\]()<>|#]/g, character => `\\${character}`);
}

function teamsLinkUrl(url: string): string {
  return url.replace(/[()[\]<>]/g, character => encodeURIComponent(character));
}

function jobDetail(companyName: string, locationLine: string): string {
  return [companyName, locationLine].filter(segment => segment.length > 0).join(" · ");
}

export type SlackDigestBlock =
  | { type: "header"; text: { type: "plain_text"; text: string; emoji: false } }
  | { type: "section"; text: { type: "mrkdwn"; text: string } }
  | { type: "context"; elements: { type: "mrkdwn"; text: string }[] };
export type SlackDigestMessage = { text: string; blocks: SlackDigestBlock[] };

/** Slack Block Kit digest with a plain-text fallback; null when there are zero real items. */
export function buildSlackDigestMessage(input: AlertChannelDigestInput): SlackDigestMessage | null {
  const { companyItems, jobItems } = alertChannelDigestFacts(input);
  if (companyItems.length === 0 && jobItems.length === 0) return null;
  const blocks: SlackDigestBlock[] = [
    { type: "header", text: { type: "plain_text", text: "SkipWait daily alert", emoji: false } },
  ];
  const textLines: string[] = [summaryLine(companyItems.length, jobItems.length)];
  if (companyItems.length > 0) {
    blocks.push({ type: "section", text: { type: "mrkdwn", text: "*New at companies you watch*" } });
    textLines.push("", "New at companies you watch:");
    for (const item of companyItems) {
      const name = escapeSlack(item.companyName);
      const label = item.companyUrl.length > 0 ? `<${escapeSlack(item.companyUrl)}|${name}>` : `*${name}*`;
      blocks.push({ type: "section", text: { type: "mrkdwn", text: `${label} — a verified insider can now review referral requests.` } });
      textLines.push(`- ${name}: a verified insider can now review referral requests.${item.companyUrl.length > 0 ? ` ${escapeSlack(item.companyUrl)}` : ""}`);
    }
  }
  if (jobItems.length > 0) {
    blocks.push({ type: "section", text: { type: "mrkdwn", text: "*New jobs matching your saved searches*" } });
    textLines.push("", "New jobs matching your saved searches:");
    for (const item of jobItems) {
      const title = escapeSlack(item.title);
      const label = item.url.length > 0 ? `<${escapeSlack(item.url)}|${title}>` : `*${title}*`;
      const detail = jobDetail(escapeSlack(item.companyName), escapeSlack(item.locationLine));
      blocks.push({ type: "section", text: { type: "mrkdwn", text: detail.length > 0 ? `${label} — ${detail}` : label } });
      textLines.push(`- ${title}${detail.length > 0 ? ` — ${detail}` : ""}${item.url.length > 0 ? ` ${escapeSlack(item.url)}` : ""}`);
    }
  }
  blocks.push({
    type: "context",
    elements: [{
      type: "mrkdwn",
      text: `You get at most one alert message a day, and only when something new matches. <${ALERT_CHANNELS_ALERTS_URL}|Open Alerts> · <${ALERT_CHANNELS_SETTINGS_URL}|Change or disconnect>.`,
    }],
  });
  textLines.push("", `You get at most one alert message a day, and only when something new matches. Open Alerts: ${ALERT_CHANNELS_ALERTS_URL} · Change or disconnect: ${ALERT_CHANNELS_SETTINGS_URL}`);
  return { text: truncate(textLines.join("\n"), MAX_FALLBACK_TEXT_LENGTH), blocks };
}

export type TeamsTextBlock = {
  type: "TextBlock"; text: string; wrap: true; weight?: "Bolder"; size?: "Medium"; isSubtle?: true;
};
export type TeamsAdaptiveCard = {
  type: "AdaptiveCard";
  $schema: "http://adaptivecards.io/schemas/adaptive-card.json";
  version: "1.4";
  fallbackText: string;
  body: TeamsTextBlock[];
  actions: { type: "Action.OpenUrl"; title: string; url: string }[];
};
export type TeamsDigestMessage = {
  type: "message";
  text: string;
  attachments: { contentType: "application/vnd.microsoft.card.adaptive"; content: TeamsAdaptiveCard }[];
};

/** Microsoft Teams Adaptive Card digest with a plain-text fallback; null when there are zero real items. */
export function buildTeamsDigestCard(input: AlertChannelDigestInput): TeamsDigestMessage | null {
  const { companyItems, jobItems } = alertChannelDigestFacts(input);
  if (companyItems.length === 0 && jobItems.length === 0) return null;
  const body: TeamsTextBlock[] = [
    { type: "TextBlock", text: "SkipWait daily alert", weight: "Bolder", size: "Medium", wrap: true },
  ];
  const textLines: string[] = [summaryLine(companyItems.length, jobItems.length)];
  if (companyItems.length > 0) {
    body.push({ type: "TextBlock", text: "New at companies you watch", weight: "Bolder", wrap: true });
    textLines.push("", "New at companies you watch:");
    for (const item of companyItems) {
      const name = escapeTeamsMarkdown(item.companyName);
      const label = item.companyUrl.length > 0 ? `[${name}](${teamsLinkUrl(item.companyUrl)})` : `**${name}**`;
      body.push({ type: "TextBlock", text: `${label} — a verified insider can now review referral requests.`, wrap: true });
      textLines.push(`- ${escapeHtmlText(item.companyName)}: a verified insider can now review referral requests.${item.companyUrl.length > 0 ? ` ${item.companyUrl}` : ""}`);
    }
  }
  if (jobItems.length > 0) {
    body.push({ type: "TextBlock", text: "New jobs matching your saved searches", weight: "Bolder", wrap: true });
    textLines.push("", "New jobs matching your saved searches:");
    for (const item of jobItems) {
      const title = escapeTeamsMarkdown(item.title);
      const label = item.url.length > 0 ? `[${title}](${teamsLinkUrl(item.url)})` : `**${title}**`;
      const detail = jobDetail(escapeTeamsMarkdown(item.companyName), escapeTeamsMarkdown(item.locationLine));
      body.push({ type: "TextBlock", text: detail.length > 0 ? `${label} — ${detail}` : label, wrap: true });
      textLines.push(`- ${escapeHtmlText(item.title)}${jobDetail(item.companyName, item.locationLine).length > 0 ? ` — ${escapeHtmlText(jobDetail(item.companyName, item.locationLine))}` : ""}${item.url.length > 0 ? ` ${item.url}` : ""}`);
    }
  }
  body.push({
    type: "TextBlock",
    text: "You get at most one alert message a day, and only when something new matches. Change or disconnect in Notification settings.",
    isSubtle: true,
    wrap: true,
  });
  textLines.push("", `Open Alerts: ${ALERT_CHANNELS_ALERTS_URL}`, `Notification settings: ${ALERT_CHANNELS_SETTINGS_URL}`);
  const fallback = truncate(textLines.join("\n"), MAX_FALLBACK_TEXT_LENGTH);
  return {
    type: "message",
    text: fallback,
    attachments: [{
      contentType: "application/vnd.microsoft.card.adaptive",
      content: {
        type: "AdaptiveCard",
        $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
        version: "1.4",
        fallbackText: fallback,
        body,
        actions: [
          { type: "Action.OpenUrl", title: "Open Alerts", url: ALERT_CHANNELS_ALERTS_URL },
          { type: "Action.OpenUrl", title: "Notification settings", url: ALERT_CHANNELS_SETTINGS_URL },
        ],
      },
    }],
  };
}

export type WhatsAppTemplateParameter = { type: "text"; text: string };
export type WhatsAppTemplateComponent =
  | { type: "body"; parameters: WhatsAppTemplateParameter[] }
  | { type: "button"; sub_type: "url"; index: "0"; parameters: WhatsAppTemplateParameter[] };
export type WhatsAppDigestTemplate = {
  language: { code: typeof WHATSAPP_TEMPLATE_LANGUAGE };
  components: WhatsAppTemplateComponent[];
};

/** WhatsApp digest template parameters from allowed facts only; null when there are zero real items. */
export function buildWhatsAppDigestTemplate(input: AlertChannelDigestInput): WhatsAppDigestTemplate | null {
  const { companyItems, jobItems } = alertChannelDigestFacts(input);
  if (companyItems.length === 0 && jobItems.length === 0) return null;
  const summary = truncate(summaryLine(companyItems.length, jobItems.length, ""), WHATSAPP_TEMPLATE_PARAM_MAX_LENGTH);
  const companyLines = companyItems.map(item =>
    `- ${item.companyName}: a verified insider can now review referral requests.${item.companyUrl.length > 0 ? ` ${item.companyUrl}` : ""}`);
  const companiesText = truncate(
    companyLines.length > 0 ? companyLines.join("\n") : "No watched-company updates today.",
    WHATSAPP_TEMPLATE_PARAM_MAX_LENGTH,
  );
  const jobLines = jobItems.map(item => {
    const detail = jobDetail(item.companyName, item.locationLine);
    return `- ${item.title}${detail.length > 0 ? ` — ${detail}` : ""}${item.url.length > 0 ? ` ${item.url}` : ""}`;
  });
  const jobsText = truncate(
    jobLines.length > 0 ? jobLines.join("\n") : "No new job matches today.",
    WHATSAPP_TEMPLATE_PARAM_MAX_LENGTH,
  );
  return {
    language: { code: WHATSAPP_TEMPLATE_LANGUAGE },
    components: [
      {
        type: "body",
        parameters: [
          { type: "text", text: summary },
          { type: "text", text: companiesText },
          { type: "text", text: jobsText },
          { type: "text", text: ALERT_CHANNELS_ALERTS_URL },
        ],
      },
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "/alerts" }] },
    ],
  };
}
