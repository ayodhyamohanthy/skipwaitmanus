// ALERTS-channels-contracts (D-571, docs/plans/ALERTS-channels.md §3, §7):
// strict destination validation, masked hints, switches and pure digest builders from allowed facts only.
import { describe, expect, it } from "vitest";
import {
  ALERT_CHANNELS_ALERTS_URL,
  ALERTS_CHANNELS_ENABLED,
  ALERT_CHANNELS_MAX_PER_PERSON_UTC_DAY,
  ALERT_CHANNELS_PATH,
  ALERT_CHANNELS_SETTINGS_URL,
  ALERT_CHANNEL_MAX_JOB_ITEMS,
  WHATSAPP_ALERTS_ENABLED,
  WHATSAPP_TEMPLATE_LANGUAGE,
  WHATSAPP_TEMPLATE_PARAM_MAX_LENGTH,
  WHATSAPP_VERIFY_CODE_LENGTH,
  WHATSAPP_VERIFY_CODE_TTL_MS,
  WHATSAPP_VERIFY_MAX_ATTEMPTS,
  WHATSAPP_VERIFY_MAX_SENDS_PER_DAY,
  WHATSAPP_VERIFY_RESEND_INTERVAL_MS,
  WHATSAPP_WEBHOOK_PATH,
  alertChannelDestinationSchema,
  alertChannelMutationResponseSchema,
  alertChannelStatusResponseSchema,
  buildSlackDigestMessage,
  buildTeamsDigestCard,
  buildWhatsAppDigestTemplate,
  isValidSlackAlertWebhookUrl,
  isValidTeamsAlertWebhookUrl,
  maskAlertChannelDestination,
  normalizeWhatsAppPhone,
  slackChannelPutInputSchema,
  teamsChannelPutInputSchema,
  whatsappStartInputSchema,
  whatsappVerifyInputSchema,
} from "./alertChannels";

const SLACK_URL = "https://hooks.slack.com/services/fixture/example/placeholder";
const TEAMS_WEBHOOK_URL = "https://contoso.webhook.office.com/webhookb2/12345678-1234-1234-1234-123456789012@1234/IncomingWebhook/abcdef012345/abcdef012345";
const FLOW_URL = "https://prod-27.westus.logic.azure.com:443/workflows/abc123/triggers/manual/paths/invoke?api-version=2016-06-01&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=abc";

const company = (index: number) => ({
  companyName: `Company ${index}`,
  companyUrl: `https://skipwait.me/companies/company-${index}`,
});
const job = (index: number) => ({
  title: `Role ${index}`,
  companyName: `Company ${index}`,
  locationLine: `Location ${index}`,
  url: `https://skipwait.me/jobs/role-${index}`,
});

/** Extra private fields a caller might pass; no builder may copy them into a payload. */
const leakyCompany = {
  watchId: 9001,
  companyName: "Acme <b>&</b>",
  companyUrl: "https://skipwait.me/companies/acme?ref=1&x=2",
  candidateName: "PRIVATE_CANDIDATE_NAME",
  email: "private.person@example.com",
  resumeText: "PRIVATE_RESUME_TEXT",
  requestText: "PRIVATE_REQUEST_TEXT",
  otp: "482913",
  sessionToken: "PRIVATE_SESSION_TOKEN",
  unsubscribeToken: "PRIVATE_UNSUBSCRIBE_TOKEN",
  reviewerNote: "PRIVATE_REVIEWER_NOTE",
  internalId: 777001,
};
const leakyJob = {
  jobId: 9002,
  alertIds: [11, 12],
  title: "Senior <script>alert(1)</script> & *Engineer*",
  companyName: "Acme <b>&</b>",
  locationLine: "Remote — <i>World</i>",
  url: "https://skipwait.me/jobs/42?token=ok&utm=x",
  candidateName: "PRIVATE_CANDIDATE_NAME",
  email: "private.person@example.com",
  resumeFileName: "PRIVATE_RESUME.pdf",
  requestText: "PRIVATE_REQUEST_TEXT",
  otp: "482913",
  sessionToken: "PRIVATE_SESSION_TOKEN",
  unsubscribeToken: "PRIVATE_UNSUBSCRIBE_TOKEN",
  reviewerNote: "PRIVATE_REVIEWER_NOTE",
  internalId: 777002,
};
const PRIVATE_VALUES = [
  "PRIVATE_CANDIDATE_NAME", "private.person@example.com", "PRIVATE_RESUME_TEXT", "PRIVATE_RESUME.pdf",
  "PRIVATE_REQUEST_TEXT", "482913", "PRIVATE_SESSION_TOKEN", "PRIVATE_UNSUBSCRIBE_TOKEN",
  "PRIVATE_REVIEWER_NOTE", "777001", "777002", "9001", "9002",
];

describe("ALERTS-channels contracts: released switches and constants", () => {
  it("pins free Slack/Teams on, WhatsApp off and the one-message-per-person-per-UTC-day cap", () => {
    expect(ALERTS_CHANNELS_ENABLED).toBe(true);
    expect(WHATSAPP_ALERTS_ENABLED).toBe(false);
    expect(ALERT_CHANNELS_PATH).toBe("/api/alert-channels");
    expect(WHATSAPP_WEBHOOK_PATH).toBe("/api/webhooks/whatsapp");
    expect(ALERT_CHANNELS_MAX_PER_PERSON_UTC_DAY).toBe(1);
    expect(ALERT_CHANNELS_ALERTS_URL).toBe("https://skipwait.me/alerts");
    expect(ALERT_CHANNELS_SETTINGS_URL).toBe("https://skipwait.me/settings?section=notifications");
    expect(ALERT_CHANNEL_MAX_JOB_ITEMS).toBe(10);
    expect(WHATSAPP_TEMPLATE_LANGUAGE).toBe("en_US");
    expect(WHATSAPP_TEMPLATE_PARAM_MAX_LENGTH).toBeGreaterThan(0);
    expect(WHATSAPP_VERIFY_CODE_LENGTH).toBe(6);
    expect(WHATSAPP_VERIFY_CODE_TTL_MS).toBe(10 * 60 * 1000);
    expect(WHATSAPP_VERIFY_MAX_ATTEMPTS).toBe(5);
    expect(WHATSAPP_VERIFY_RESEND_INTERVAL_MS).toBe(60 * 1000);
    expect(WHATSAPP_VERIFY_MAX_SENDS_PER_DAY).toBe(3);
  });
});

describe("ALERTS-channels contracts: Slack webhook allowlist", () => {
  it("accepts a real Slack incoming webhook URL, with or without a trailing dot host", () => {
    expect(isValidSlackAlertWebhookUrl(SLACK_URL)).toBe(true);
    expect(isValidSlackAlertWebhookUrl("https://hooks.slack.com./services/fixture/example")).toBe(true);
    expect(slackChannelPutInputSchema.safeParse({ webhookUrl: SLACK_URL }).success).toBe(true);
  });

  it.each([
    ["http", "http://hooks.slack.com/services/fixture/example"],
    ["other host", "https://hooks.slack.com.evil.example/services/fixture/example"],
    ["lookalike host", "https://evilhooks.slack.com/services/fixture/example"],
    ["unrelated host", "https://example.com/services/fixture/example"],
    ["credentials", "https://user:pass@hooks.slack.com/services/fixture/example"],
    ["query", "https://hooks.slack.com/services/fixture/example?x=1"],
    ["fragment", "https://hooks.slack.com/services/fixture/example#frag"],
    ["non-default port", "https://hooks.slack.com:8443/services/fixture/example"],
    ["overlong", `https://hooks.slack.com/services/${"a".repeat(600)}`],
    ["whitespace", " https://hooks.slack.com/services/fixture/example"],
    ["empty", ""],
  ])("rejects %s", (_name, value) => {
    expect(isValidSlackAlertWebhookUrl(value)).toBe(false);
    expect(slackChannelPutInputSchema.safeParse({ webhookUrl: value }).success).toBe(false);
  });

  it("rejects unknown or mistyped fields in the strict PUT input", () => {
    expect(slackChannelPutInputSchema.safeParse({ webhookUrl: SLACK_URL, extra: true }).success).toBe(false);
    expect(slackChannelPutInputSchema.safeParse({ webhookUrl: 42 }).success).toBe(false);
    expect(slackChannelPutInputSchema.safeParse({}).success).toBe(false);
  });
});

describe("ALERTS-channels contracts: Microsoft Teams webhook allowlist", () => {
  it("accepts both supported Microsoft webhook patterns", () => {
    expect(isValidTeamsAlertWebhookUrl(TEAMS_WEBHOOK_URL)).toBe(true);
    expect(isValidTeamsAlertWebhookUrl(FLOW_URL)).toBe(true);
    expect(teamsChannelPutInputSchema.safeParse({ webhookUrl: TEAMS_WEBHOOK_URL }).success).toBe(true);
    expect(teamsChannelPutInputSchema.safeParse({ webhookUrl: FLOW_URL }).success).toBe(true);
  });

  it.each([
    ["http", TEAMS_WEBHOOK_URL.replace("https:", "http:")],
    ["unrelated host", "https://example.com/webhookb2/abc"],
    ["lookalike suffix", "https://contoso.webhook.office.com.evil.example/webhookb2/abc"],
    ["bare suffix host", "https://webhook.office.com/webhookb2/abc"],
    ["IP literal", "https://203.0.113.10/webhookb2/abc"],
    ["credentials", TEAMS_WEBHOOK_URL.replace("https://", "https://user:pass@")],
    ["fragment", `${TEAMS_WEBHOOK_URL}#frag`],
    ["office webhook query", `${TEAMS_WEBHOOK_URL}?x=1`],
    ["office webhook wrong path", "https://contoso.webhook.office.com/other/abc"],
    ["flow host without prod digits", "https://prod.westus.logic.azure.com/workflows/abc/triggers/manual/paths/invoke?x=1"],
    ["flow host lettered prod", "https://prod-ab.westus.logic.azure.com/workflows/abc/triggers/manual/paths/invoke?x=1"],
    ["flow host wrong suffix", "https://prod-27.westus.logic.azure.com.evil.example/workflows/abc/triggers/manual/paths/invoke?x=1"],
    ["flow missing query", "https://prod-27.westus.logic.azure.com/workflows/abc/triggers/manual/paths/invoke"],
    ["flow wrong path", "https://prod-27.westus.logic.azure.com/other?x=1"],
    ["overlong", `${FLOW_URL}&pad=${"a".repeat(2100)}`],
    ["empty", ""],
  ])("rejects %s", (_name, value) => {
    expect(isValidTeamsAlertWebhookUrl(value)).toBe(false);
    expect(teamsChannelPutInputSchema.safeParse({ webhookUrl: value }).success).toBe(false);
  });

  it("rejects unknown fields in the strict PUT input", () => {
    expect(teamsChannelPutInputSchema.safeParse({ webhookUrl: TEAMS_WEBHOOK_URL, extra: 1 }).success).toBe(false);
  });
});

describe("ALERTS-channels contracts: WhatsApp E.164 normalization", () => {
  it("normalizes plain and formatted E.164 numbers", () => {
    expect(normalizeWhatsAppPhone("+14155550123")).toBe("+14155550123");
    expect(normalizeWhatsAppPhone("+1 (415) 555-0123")).toBe("+14155550123");
    expect(normalizeWhatsAppPhone(" +44 20 7946 0958 ")).toBe("+442079460958");
    expect(normalizeWhatsAppPhone("14155550123")).toBe("+14155550123");
  });

  it.each([
    ["letters", "+1415555CALL"],
    ["too short", "+1234567"],
    ["too long", "+1234567890123456"],
    ["leading zero", "+012345678"],
    ["double plus", "++14155550123"],
    ["plus in middle", "1415+5550123"],
    ["slash", "+1/415/555/0123"],
    ["empty", ""],
  ])("rejects %s", (_name, value) => {
    expect(normalizeWhatsAppPhone(value)).toBeNull();
    expect(whatsappStartInputSchema.safeParse({ phone: value }).success).toBe(false);
  });

  it("transforms the start input into the normalized phone and rejects unknown fields", () => {
    const parsed = whatsappStartInputSchema.safeParse({ phone: "+1 (415) 555-0123" });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.phone).toBe("+14155550123");
    expect(whatsappStartInputSchema.safeParse({ phone: "+14155550123", extra: true }).success).toBe(false);
  });
});

describe("ALERTS-channels contracts: masked hints and response schemas", () => {
  it("masks each destination down to its host or last two phone digits", () => {
    const slackHint = maskAlertChannelDestination("slack", SLACK_URL);
    expect(slackHint).toBe("https://hooks.slack.com/…");
    expect(slackHint).not.toContain("fixture");

    const teamsHint = maskAlertChannelDestination("teams", TEAMS_WEBHOOK_URL);
    expect(teamsHint).toContain("contoso.webhook.office.com");
    expect(teamsHint).not.toContain("abcdef012345");
    expect(teamsHint.length).toBeLessThanOrEqual(120);

    const flowHint = maskAlertChannelDestination("teams", FLOW_URL);
    expect(flowHint).toContain("prod-27.westus.logic.azure.com");
    expect(flowHint).not.toContain("sig=");

    const phoneHint = maskAlertChannelDestination("whatsapp", "+14155550123");
    expect(phoneHint).toContain("23");
    expect(phoneHint).not.toContain("+14155550123");
    expect(phoneHint).not.toContain("4155550123");
    expect(phoneHint.length).toBeLessThanOrEqual(120);
  });

  it("validates the strict GET/mutation envelopes", () => {
    expect(alertChannelDestinationSchema.safeParse({ channel: "slack", status: "active", hint: "https://hooks.slack.com/…" }).success).toBe(true);
    expect(alertChannelDestinationSchema.safeParse({ channel: "teams", status: "pending_verification", hint: "h" }).success).toBe(true);
    expect(alertChannelDestinationSchema.safeParse({ channel: "whatsapp", status: "active", hint: "phone ending in 23" }).success).toBe(true);

    expect(alertChannelStatusResponseSchema.safeParse({ destination: null }).success).toBe(true);
    expect(alertChannelStatusResponseSchema.safeParse({
      destination: { channel: "whatsapp", status: "active", hint: "phone ending in 23" },
    }).success).toBe(true);
    expect(alertChannelStatusResponseSchema.safeParse({ destination: null, extra: true }).success).toBe(false);
    expect(alertChannelStatusResponseSchema.safeParse({}).success).toBe(false);

    expect(alertChannelMutationResponseSchema.safeParse({
      destination: { channel: "slack", status: "active", hint: "https://hooks.slack.com/…" },
    }).success).toBe(true);
    expect(alertChannelMutationResponseSchema.safeParse({ destination: null }).success).toBe(false);

    expect(alertChannelDestinationSchema.safeParse({ channel: "sms", status: "active", hint: "x" }).success).toBe(false);
    expect(alertChannelDestinationSchema.safeParse({ channel: "slack", status: "unknown", hint: "x" }).success).toBe(false);
    expect(alertChannelDestinationSchema.safeParse({ channel: "slack", status: "active", hint: "" }).success).toBe(false);
    expect(alertChannelDestinationSchema.safeParse({ channel: "slack", status: "active", hint: "x".repeat(121) }).success).toBe(false);
    expect(alertChannelDestinationSchema.safeParse({ channel: "slack", status: "active", hint: "x", extra: true }).success).toBe(false);
  });

  it("validates and trims strict six-digit WhatsApp verification codes", () => {
    const parsed = whatsappVerifyInputSchema.safeParse({ code: " 123456 " });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.code).toBe("123456");
    for (const code of ["12345", "1234567", "12a456", "", 123456]) {
      expect(whatsappVerifyInputSchema.safeParse({ code }).success).toBe(false);
    }
    expect(whatsappVerifyInputSchema.safeParse({ code: "123456", extra: true }).success).toBe(false);
  });
});

describe("ALERTS-channels contracts: Slack Block Kit digest builder", () => {
  it("emits only allowed digest facts and links, never private or token fields", () => {
    const payload = buildSlackDigestMessage({ companyItems: [leakyCompany], jobItems: [leakyJob] });
    expect(payload).not.toBeNull();
    const json = JSON.stringify(payload);
    for (const secret of PRIVATE_VALUES) expect(json).not.toContain(secret);
    expect(json).toContain("Acme");
    expect(json).toContain("Senior");
    expect(json).toContain("Remote");
    expect(json).toContain("https://skipwait.me/jobs/42?token=ok&amp;utm=x");
    expect(json).toContain(ALERT_CHANNELS_ALERTS_URL);
    expect(json).toContain(ALERT_CHANNELS_SETTINGS_URL);
    expect(payload?.blocks[0]).toMatchObject({ type: "header", text: { type: "plain_text" } });
  });

  it("escapes Slack mrkdwn/HTML characters and drops unsafe links", () => {
    const payload = buildSlackDigestMessage({
      jobItems: [{ title: "<b>Hire & Fire</b>", companyName: "A < B", locationLine: "x", url: "javascript:alert(1)" }],
    });
    expect(payload).not.toBeNull();
    const json = JSON.stringify(payload);
    expect(json).not.toContain("<b>");
    expect(json).not.toContain("<script>");
    expect(json).not.toContain("javascript:");
    expect(json).toContain("&lt;b&gt;Hire &amp; Fire&lt;/b&gt;");
  });

  it("returns null when there are zero real items", () => {
    expect(buildSlackDigestMessage({ companyItems: [], jobItems: [] })).toBeNull();
    expect(buildSlackDigestMessage({})).toBeNull();
  });

  it("caps at 10 jobs and truncates overlong fields", () => {
    const jobs = Array.from({ length: 12 }, (_, index) => job(index));
    const payload = buildSlackDigestMessage({ jobItems: jobs });
    const json = JSON.stringify(payload);
    expect(json).toContain("Role 9");
    expect(json).not.toContain("Role 10");
    expect(json).not.toContain("Role 11");
    const long = buildSlackDigestMessage({
      companyItems: [{ companyName: "N".repeat(300), companyUrl: "https://skipwait.me/companies/x" }],
    });
    const longJson = JSON.stringify(long);
    expect(longJson).toContain("…");
    expect(longJson).not.toContain("N".repeat(300));
  });
});

describe("ALERTS-channels contracts: Microsoft Teams Adaptive Card digest builder", () => {
  it("emits an Adaptive Card with allowed facts, links and a plain-text fallback", () => {
    const payload = buildTeamsDigestCard({ companyItems: [leakyCompany], jobItems: [leakyJob] });
    expect(payload).not.toBeNull();
    expect(payload?.type).toBe("message");
    expect(payload?.attachments[0]?.contentType).toBe("application/vnd.microsoft.card.adaptive");
    expect(payload?.text).toContain("Acme");
    expect(payload?.attachments[0]?.content.$schema).toBe("http://adaptivecards.io/schemas/adaptive-card.json");
    expect(payload?.attachments[0]?.content.actions).toEqual([
      { type: "Action.OpenUrl", title: "Open Alerts", url: ALERT_CHANNELS_ALERTS_URL },
      { type: "Action.OpenUrl", title: "Notification settings", url: ALERT_CHANNELS_SETTINGS_URL },
    ]);
    const json = JSON.stringify(payload);
    for (const secret of PRIVATE_VALUES) expect(json).not.toContain(secret);
    expect(json).toContain("Senior");
    expect(json).toContain("Remote");
  });

  it("escapes markdown/HTML and drops unsafe URLs", () => {
    const payload = buildTeamsDigestCard({
      companyItems: [leakyCompany],
      jobItems: [{ title: "<script>alert(1)</script> [x](y)", companyName: "A *B*", locationLine: "Remote", url: "javascript:alert(1)" }],
    });
    const json = JSON.stringify(payload);
    expect(json).not.toContain("<script>");
    expect(json).not.toContain("javascript:");
    const bodyText = payload?.attachments[0]?.content.body.map(block => block.text).join("\n") ?? "";
    expect(bodyText).toContain("\\<script\\>");
  });

  it("returns null when there are zero real items and caps at 10 jobs", () => {
    expect(buildTeamsDigestCard({ companyItems: [], jobItems: [] })).toBeNull();
    const payload = buildTeamsDigestCard({ jobItems: Array.from({ length: 12 }, (_, index) => job(index)) });
    const json = JSON.stringify(payload);
    expect(json).toContain("Role 9");
    expect(json).not.toContain("Role 10");
    expect(json).not.toContain("Role 11");
  });
});

describe("ALERTS-channels contracts: WhatsApp digest template builder", () => {
  it("builds an en_US template with digest facts, the alerts link and a URL button parameter", () => {
    const payload = buildWhatsAppDigestTemplate({ companyItems: [leakyCompany], jobItems: [leakyJob] });
    expect(payload).not.toBeNull();
    expect(payload?.language).toEqual({ code: WHATSAPP_TEMPLATE_LANGUAGE });
    const body = payload?.components.find(component => component.type === "body");
    expect(body).toBeDefined();
    const button = payload?.components.find(component => component.type === "button");
    expect(button).toMatchObject({ type: "button", sub_type: "url", index: "0" });
    const json = JSON.stringify(payload);
    for (const secret of PRIVATE_VALUES) expect(json).not.toContain(secret);
    expect(json).toContain("https://skipwait.me/alerts");
    expect(json).toContain("Acme");
    expect(json).toContain("Senior");
    for (const component of payload?.components ?? []) {
      for (const parameter of component.parameters) {
        expect(parameter.text.length).toBeLessThanOrEqual(WHATSAPP_TEMPLATE_PARAM_MAX_LENGTH);
        expect(parameter.text).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/);
      }
    }
  });

  it("returns null for zero items and caps at 10 jobs with overlong text truncated", () => {
    expect(buildWhatsAppDigestTemplate({ companyItems: [], jobItems: [] })).toBeNull();
    const jobs = Array.from({ length: 12 }, (_, index) => job(index));
    const payload = buildWhatsAppDigestTemplate({ jobItems: jobs });
    const json = JSON.stringify(payload);
    expect(json).toContain("Role 9");
    expect(json).not.toContain("Role 10");
    expect(json).not.toContain("Role 11");
    const long = buildWhatsAppDigestTemplate({
      companyItems: [{ companyName: "N".repeat(3000), companyUrl: "https://skipwait.me/companies/x" }],
    });
    for (const component of long?.components ?? []) {
      for (const parameter of component.parameters) {
        expect(parameter.text.length).toBeLessThanOrEqual(WHATSAPP_TEMPLATE_PARAM_MAX_LENGTH);
      }
    }
  });
});
