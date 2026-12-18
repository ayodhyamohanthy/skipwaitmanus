// ALERTS-channels (D-571): WhatsApp Business Cloud API transport for the two owner-approved
// message templates. Native fetch only, bounded timeout, app-side hard cap that fails closed
// (blank cap = not configured, 0 = budget exhausted) before any HTTP call, and no logging of
// provider keys, phone numbers or verification codes.
import {
  WHATSAPP_ALERTS_ENABLED, WHATSAPP_TEMPLATE_LANGUAGE, buildWhatsAppDigestTemplate,
  type AlertChannelDigestInput,
} from "../shared/alertChannels";

export type WhatsAppProviderConfig = {
  token: string;
  phoneNumberId: string;
  appSecret: string;
  webhookVerifyToken: string;
  alertTemplateName: string;
  verifyTemplateName: string;
  /** Positive integer cap, 0 when explicitly zero, or null when blank/invalid (refuses sends). */
  monthlyMessageCap: number | null;
};

export function readWhatsAppProviderConfig(env: Record<string, string | undefined> = process.env): WhatsAppProviderConfig {
  const read = (key: string) => (env[key] ?? "").trim();
  const capRaw = read("WHATSAPP_MONTHLY_MESSAGE_CAP");
  let monthlyMessageCap: number | null = null;
  if (/^\d+$/.test(capRaw)) {
    const parsed = Number(capRaw);
    monthlyMessageCap = Number.isSafeInteger(parsed) ? parsed : null;
  }
  return {
    token: read("WHATSAPP_CLOUD_API_TOKEN"),
    phoneNumberId: read("WHATSAPP_PHONE_NUMBER_ID"),
    appSecret: read("WHATSAPP_APP_SECRET"),
    webhookVerifyToken: read("WHATSAPP_WEBHOOK_VERIFY_TOKEN"),
    alertTemplateName: read("WHATSAPP_ALERT_TEMPLATE_NAME"),
    verifyTemplateName: read("WHATSAPP_VERIFY_TEMPLATE_NAME"),
    monthlyMessageCap,
  };
}

export type WhatsAppSendFailureReason =
  | "disabled" | "not_configured" | "budget_exhausted" | "empty" | "delivery_failed" | "uncertain";
export type WhatsAppSendResult =
  | { sent: true; reason: "sent" }
  | { sent: false; reason: WhatsAppSendFailureReason };

export type WhatsAppAlertTransportDeps = {
  env?: () => Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  enabled?: () => boolean;
  graphBaseUrl?: string;
  timeoutMs?: number;
};

export const WHATSAPP_HTTP_TIMEOUT_MS = 10_000;
const DEFAULT_GRAPH_BASE_URL = "https://graph.facebook.com/v21.0";

function configRefusal(config: WhatsAppProviderConfig, templateName: string): WhatsAppSendFailureReason | null {
  if (!config.token || !config.phoneNumberId || !templateName) return "not_configured";
  if (config.monthlyMessageCap === null) return "not_configured";
  if (config.monthlyMessageCap <= 0) return "budget_exhausted";
  return null;
}

export function createWhatsAppAlertTransport(deps: WhatsAppAlertTransportDeps = {}) {
  const envOf = deps.env ?? (() => process.env);
  const fetchImpl = deps.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const enabled = deps.enabled ?? (() => WHATSAPP_ALERTS_ENABLED);
  const graphBaseUrl = (deps.graphBaseUrl ?? DEFAULT_GRAPH_BASE_URL).replace(/\/+$/, "");
  const timeoutMs = deps.timeoutMs ?? WHATSAPP_HTTP_TIMEOUT_MS;

  async function sendTemplate(input: {
    config: WhatsAppProviderConfig;
    phone: string;
    templateName: string;
    languageCode: string;
    components: readonly unknown[];
  }): Promise<WhatsAppSendResult> {
    const url = `${graphBaseUrl}/${encodeURIComponent(input.config.phoneNumberId)}/messages`;
    const body = JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: input.phone.replace(/^\+/, ""),
      type: "template",
      template: {
        name: input.templateName,
        language: { code: input.languageCode },
        components: input.components,
      },
    });
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${input.config.token}`, "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) return { sent: false, reason: "delivery_failed" };
      return { sent: true, reason: "sent" };
    } catch {
      return { sent: false, reason: "uncertain" };
    }
  }

  return {
    async sendVerificationCode(input: { phone: string; code: string }): Promise<WhatsAppSendResult> {
      if (!enabled()) return { sent: false, reason: "disabled" };
      const config = readWhatsAppProviderConfig(envOf());
      const refusal = configRefusal(config, config.verifyTemplateName);
      if (refusal) return { sent: false, reason: refusal };
      return sendTemplate({
        config,
        phone: input.phone,
        templateName: config.verifyTemplateName,
        languageCode: WHATSAPP_TEMPLATE_LANGUAGE,
        components: [
          { type: "body", parameters: [{ type: "text", text: input.code }] },
          { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: input.code }] },
        ],
      });
    },

    async sendDigest(input: { phone: string; facts: AlertChannelDigestInput }): Promise<WhatsAppSendResult> {
      if (!enabled()) return { sent: false, reason: "disabled" };
      const template = buildWhatsAppDigestTemplate(input.facts);
      if (!template) return { sent: false, reason: "empty" };
      const config = readWhatsAppProviderConfig(envOf());
      const refusal = configRefusal(config, config.alertTemplateName);
      if (refusal) return { sent: false, reason: refusal };
      return sendTemplate({
        config,
        phone: input.phone,
        templateName: config.alertTemplateName,
        languageCode: template.language.code,
        components: template.components,
      });
    },
  };
}

export type WhatsAppAlertTransport = ReturnType<typeof createWhatsAppAlertTransport>;
export const whatsAppAlertTransport = createWhatsAppAlertTransport();

/** Production verification-code send using the process environment and native fetch. */
export async function sendWhatsAppVerificationCode(phone: string, code: string): Promise<WhatsAppSendResult> {
  return whatsAppAlertTransport.sendVerificationCode({ phone, code });
}
