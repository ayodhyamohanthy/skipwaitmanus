/// <reference types="vite/client" />
// ALERTS-channels (D-571): WhatsApp Business Cloud API transport contract. Proves the dark
// switch, missing/zero cap and missing provider keys refuse before any fetch, the provider
// payload carries only allowed digest facts and the verification code, and no secret or phone
// reaches the result. No live network call is made.
import { describe, expect, it } from "vitest";
import { createWhatsAppAlertTransport, readWhatsAppProviderConfig, WHATSAPP_HTTP_TIMEOUT_MS } from "./whatsappAlertDelivery";

const PHONE = "+14155550123";
const TOKEN = "fixture-token-value";
const PHONE_ID = "1234567890";
const CODE = "482913";

const FULL_ENV: Record<string, string | undefined> = {
  WHATSAPP_CLOUD_API_TOKEN: TOKEN,
  WHATSAPP_PHONE_NUMBER_ID: PHONE_ID,
  WHATSAPP_APP_SECRET: "fixture-app-secret",
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: "fixture-verify-token",
  WHATSAPP_ALERT_TEMPLATE_NAME: "skipwait_daily_alert",
  WHATSAPP_VERIFY_TEMPLATE_NAME: "skipwait_verify_code",
  WHATSAPP_MONTHLY_MESSAGE_CAP: "25",
};

type FetchCall = { url: string; init?: RequestInit };

function transportFixture(env: Record<string, string | undefined> = { ...FULL_ENV }, enabled = true) {
  const calls: FetchCall[] = [];
  let response: () => Promise<unknown> = async () => ({ ok: true, status: 200 });
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return await response();
  }) as unknown as typeof fetch;
  const transport = createWhatsAppAlertTransport({ env: () => env, fetchImpl, enabled: () => enabled });
  return { transport, calls, env, setResponse: (next: () => Promise<unknown>) => { response = next; } };
}

const FACTS = {
  companyItems: [{ companyName: "Acme Labs", companyUrl: "https://skipwait.me/explore/acme" }],
  jobItems: [{ title: "Senior Backend Engineer", companyName: "Acme Labs", locationLine: "Bengaluru · Hybrid", url: "https://skipwait.me/jobs?job=10" }],
};

describe("WhatsApp provider configuration", () => {
  it("reads provider keys and parses the monthly cap strictly", () => {
    const config = readWhatsAppProviderConfig({ ...FULL_ENV, WHATSAPP_MONTHLY_MESSAGE_CAP: " 25 " });
    expect(config).toEqual({
      token: TOKEN, phoneNumberId: PHONE_ID, appSecret: "fixture-app-secret",
      webhookVerifyToken: "fixture-verify-token", alertTemplateName: "skipwait_daily_alert",
      verifyTemplateName: "skipwait_verify_code", monthlyMessageCap: 25,
    });
    expect(readWhatsAppProviderConfig({ ...FULL_ENV, WHATSAPP_MONTHLY_MESSAGE_CAP: "" }).monthlyMessageCap).toBeNull();
    expect(readWhatsAppProviderConfig({ ...FULL_ENV, WHATSAPP_MONTHLY_MESSAGE_CAP: "abc" }).monthlyMessageCap).toBeNull();
    expect(readWhatsAppProviderConfig({ ...FULL_ENV, WHATSAPP_MONTHLY_MESSAGE_CAP: "0" }).monthlyMessageCap).toBe(0);
    expect(readWhatsAppProviderConfig({ ...FULL_ENV, WHATSAPP_MONTHLY_MESSAGE_CAP: "-4" }).monthlyMessageCap).toBeNull();
    expect(readWhatsAppProviderConfig({}).token).toBe("");
    expect(WHATSAPP_HTTP_TIMEOUT_MS).toBe(10_000);
  });
});

describe("WhatsApp alert transport", () => {
  it("refuses without calling fetch when disabled, misconfigured or capped off", async () => {
    const disabled = transportFixture({ ...FULL_ENV }, false);
    expect(await disabled.transport.sendVerificationCode({ phone: PHONE, code: CODE })).toEqual({ sent: false, reason: "disabled" });
    expect(await disabled.transport.sendDigest({ phone: PHONE, facts: FACTS })).toEqual({ sent: false, reason: "disabled" });

    const unconfigured = transportFixture({});
    expect(await unconfigured.transport.sendVerificationCode({ phone: PHONE, code: CODE })).toEqual({ sent: false, reason: "not_configured" });
    expect(await unconfigured.transport.sendDigest({ phone: PHONE, facts: FACTS })).toEqual({ sent: false, reason: "not_configured" });

    const blankCap = transportFixture({ ...FULL_ENV, WHATSAPP_MONTHLY_MESSAGE_CAP: "" });
    expect(await blankCap.transport.sendVerificationCode({ phone: PHONE, code: CODE })).toEqual({ sent: false, reason: "not_configured" });
    const zeroCap = transportFixture({ ...FULL_ENV, WHATSAPP_MONTHLY_MESSAGE_CAP: "0" });
    expect(await zeroCap.transport.sendVerificationCode({ phone: PHONE, code: CODE })).toEqual({ sent: false, reason: "budget_exhausted" });
    expect(await zeroCap.transport.sendDigest({ phone: PHONE, facts: FACTS })).toEqual({ sent: false, reason: "budget_exhausted" });

    const missingTemplate = transportFixture({ ...FULL_ENV, WHATSAPP_VERIFY_TEMPLATE_NAME: "" });
    expect(await missingTemplate.transport.sendVerificationCode({ phone: PHONE, code: CODE })).toEqual({ sent: false, reason: "not_configured" });
    const missingToken = transportFixture({ ...FULL_ENV, WHATSAPP_CLOUD_API_TOKEN: "" });
    expect(await missingToken.transport.sendDigest({ phone: PHONE, facts: FACTS })).toEqual({ sent: false, reason: "not_configured" });
    const missingPhoneId = transportFixture({ ...FULL_ENV, WHATSAPP_PHONE_NUMBER_ID: "" });
    expect(await missingPhoneId.transport.sendVerificationCode({ phone: PHONE, code: CODE })).toEqual({ sent: false, reason: "not_configured" });

    for (const fixture of [disabled, unconfigured, blankCap, zeroCap, missingTemplate, missingToken, missingPhoneId]) {
      expect(fixture.calls).toEqual([]);
    }
  });

  it("sends one verification template with the code only in the provider call and a bounded timeout", async () => {
    const f = transportFixture();
    expect(await f.transport.sendVerificationCode({ phone: PHONE, code: CODE })).toEqual({ sent: true, reason: "sent" });
    expect(f.calls).toHaveLength(1);
    const call = f.calls[0]!;
    expect(call.url).toBe(`https://graph.facebook.com/v21.0/${PHONE_ID}/messages`);
    expect(call.init?.method).toBe("POST");
    expect(call.init?.signal).toBeDefined();
    const headers = call.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(headers["Content-Type"]).toBe("application/json");
    const body = JSON.parse(String(call.init?.body)) as {
      messaging_product: string; recipient_type: string; to: string; type: string;
      template: { name: string; language: { code: string }; components: Array<{ type: string; sub_type?: string; index?: string; parameters: Array<{ type: string; text: string }> }> };
    };
    expect(body.messaging_product).toBe("whatsapp");
    expect(body.recipient_type).toBe("individual");
    expect(body.to).toBe("14155550123");
    expect(body.type).toBe("template");
    expect(body.template.name).toBe("skipwait_verify_code");
    expect(body.template.language.code).toBe("en_US");
    expect(body.template.components.map(component => component.type)).toEqual(["body", "button"]);
    expect(body.template.components[0]!.parameters).toEqual([{ type: "text", text: CODE }]);
    expect(body.template.components[1]!.sub_type).toBe("url");
    expect(body.template.components[1]!.parameters).toEqual([{ type: "text", text: CODE }]);
    // The code and phone never appear in the result the route sees.
    expect(JSON.stringify({ sent: true, reason: "sent" })).not.toContain(CODE);
  });

  it("builds the digest template from allowed facts only and rejects zero real items before fetch", async () => {
    const f = transportFixture();
    const privateInput = {
      companyItems: [{ ...FACTS.companyItems[0]!, email: "seeker@example.test", resume: "resume.pdf", note: "private request text" }],
      jobItems: [{ ...FACTS.jobItems[0]!, candidateName: "Asha", token: "unsub-token" }],
    };
    expect(await f.transport.sendDigest({ phone: PHONE, facts: { companyItems: [], jobItems: [] } })).toEqual({ sent: false, reason: "empty" });
    expect(f.calls).toHaveLength(0);

    expect(await f.transport.sendDigest({ phone: PHONE, facts: privateInput })).toEqual({ sent: true, reason: "sent" });
    const body = JSON.parse(String(f.calls[0]!.init?.body)) as {
      template: { name: string; language: { code: string }; components: Array<{ type: string; parameters: Array<{ text: string }> }> };
    };
    expect(body.template.name).toBe("skipwait_daily_alert");
    expect(body.template.language.code).toBe("en_US");
    const serialized = JSON.stringify(body);
    expect(serialized).toContain("Acme Labs");
    expect(serialized).toContain("Senior Backend Engineer");
    expect(serialized).toContain("https://skipwait.me/alerts");
    for (const secret of ["seeker@example.test", "resume.pdf", "private request text", "Asha", "unsub-token"]) {
      expect(serialized).not.toContain(secret);
    }
    expect(f.calls[0]!.init?.redirect).toBeUndefined();
  });

  it("classifies provider HTTP errors as definite failures and thrown network errors as uncertain", async () => {
    const failing = transportFixture();
    failing.setResponse(async () => ({ ok: false, status: 400 }));
    expect(await failing.transport.sendVerificationCode({ phone: PHONE, code: CODE })).toEqual({ sent: false, reason: "delivery_failed" });

    const network = transportFixture();
    network.setResponse(async () => { throw new Error("timeout"); });
    expect(await network.transport.sendDigest({ phone: PHONE, facts: FACTS })).toEqual({ sent: false, reason: "uncertain" });
  });
});
