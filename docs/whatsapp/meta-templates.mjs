// Meta-side definitions for the two WhatsApp templates the skipwait.me code already sends.
//
// These are the source of truth for what gets submitted to Meta. They are written to match,
// exactly, the send payloads built by shared/alertChannels.ts (buildWhatsAppDigestTemplate)
// and server/whatsappAlertDelivery.ts (sendVerificationCode):
//
//   digest : body 4 positional text params [summary, companies, jobs, alertsUrl]
//            button 0 (url) 1 param ["/alerts"]
//   verify : body 1 positional text param [code]
//            button 0 (url) 1 param [code]        <- the code appears twice, per Meta's docs
//
// Language is en_US and comes from WHATSAPP_TEMPLATE_LANGUAGE in shared/alertChannels.ts.
// Changing a variable count or order here without changing the code (or the reverse) breaks
// every send, so parity.test.mjs pins the two together.

export const ALERTS_ORIGIN = "https://skipwait.me";

/** Name of the env var that supplies each template's name at runtime. */
export const TEMPLATES = {
  digest: {
    envVar: "WHATSAPP_ALERT_TEMPLATE_NAME",
    name: "skipwait_alerts_digest",
    language: "en_US",
    category: "utility",
    /** Send-time contract the code produces. */
    send: { bodyParams: 4, buttonParams: 1, buttonValue: "/alerts" },
    components: [
      {
        type: "body",
        text:
          "Today on SkipWait: {{1}}\n\nWatched companies:\n{{2}}\n\nNew job matches:\n{{3}}\n\nOpen {{4}} to see everything and change your settings.",
        example: {
          body_text: [
            "2 watched companies with a verified insider and 3 new job matches",
            "- Wipro: a verified insider can now review referral requests. https://skipwait.me/explore/wipro\n- Merkle: a verified insider can now review referral requests. https://skipwait.me/explore/merkle",
            "- Product Designer — Wipro · Bengaluru https://skipwait.me/jobs/123\n- Data Analyst — Merkle · Remote https://skipwait.me/jobs/456",
            "https://skipwait.me/alerts",
          ],
        },
      },
      { type: "footer", text: "skipwait.me · Reply STOP to opt out" },
      {
        type: "buttons",
        buttons: [
          {
            type: "url",
            text: "Open alerts",
            url: `${ALERTS_ORIGIN}{{1}}`,
            example: ["/alerts"],
          },
        ],
      },
    ],
  },

  verify: {
    envVar: "WHATSAPP_VERIFY_TEMPLATE_NAME",
    name: "skipwait_verify_code",
    language: "en_US",
    // An OTP is an authentication message, not a utility one. Meta fixes the body text for
    // authentication templates, so there is no copy to write: it renders
    // "<code> is your verification code." with the security recommendation and expiry footer.
    category: "authentication",
    send: { bodyParams: 1, buttonParams: 1 },
    components: [
      { type: "body", add_security_recommendation: true },
      // WHATSAPP_VERIFY_CODE_TTL_MS is 10 minutes in shared/alertChannels.ts.
      { type: "footer", code_expiration_minutes: 10 },
      {
        type: "buttons",
        buttons: [{ type: "otp", otp_type: "COPY_CODE", text: "Copy code", autofill_text: "Autofill" }],
      },
    ],
  },
};

const NAME_PATTERN = /^[a-z0-9_]{1,512}$/;
const PARAM_PATTERN = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
const CATEGORIES = new Set(["utility", "authentication", "marketing"]);

function paramsIn(text) {
  return [...text.matchAll(PARAM_PATTERN)].map(match => match[1]);
}

/**
 * Meta's documented creation rules, checked locally so a rejection costs a round trip and a
 * day rather than a fix. Returns an array of human-readable problems; empty means clean.
 */
export function validateTemplate(template) {
  const errors = [];
  if (!NAME_PATTERN.test(template.name)) {
    errors.push(`name "${template.name}" must be lowercase letters, digits and underscores only`);
  }
  if (!CATEGORIES.has(template.category)) {
    errors.push(`category "${template.category}" must be utility, authentication or marketing`);
  }
  if (!template.language) errors.push("language is required");

  const components = template.components ?? [];
  const bodies = components.filter(c => String(c.type).toLowerCase() === "body");
  if (bodies.length !== 1) errors.push(`exactly one body component is required, found ${bodies.length}`);

  const headers = components.filter(c => String(c.type).toLowerCase() === "header");
  if (headers.length > 1) errors.push("at most one header component is allowed");
  for (const header of headers) {
    if (header.format === "text" && String(header.text ?? "").length > 60) {
      errors.push("text header must be 60 characters or fewer");
    }
  }

  const footers = components.filter(c => String(c.type).toLowerCase() === "footer");
  if (footers.length > 1) errors.push("at most one footer component is allowed");
  for (const footer of footers) {
    if (typeof footer.text === "string" && footer.text.length > 60) {
      errors.push("footer text must be 60 characters or fewer");
    }
  }

  if (template.category === "authentication") {
    const buttons = components.find(c => String(c.type).toLowerCase() === "buttons");
    const otp = (buttons?.buttons ?? []).find(b => String(b.type).toLowerCase() === "otp");
    if (!otp) errors.push("an authentication template needs an OTP button");
    const body = bodies[0];
    if (body && typeof body.text === "string") {
      errors.push("authentication bodies are fixed by Meta; do not supply body text");
    }
    if (footers[0] && footers[0].code_expiration_minutes !== undefined) {
      const minutes = footers[0].code_expiration_minutes;
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 90) {
        errors.push("code_expiration_minutes must be an integer from 1 to 90");
      }
    }
  } else {
    const body = bodies[0];
    const text = String(body?.text ?? "");
    if (text.length === 0) errors.push("body text is required");
    if (text.length > 1024) errors.push("body text must be 1024 characters or fewer");

    const params = paramsIn(text);
    if (params.length > 0) {
      if (/^\s*\{\{/.test(text)) errors.push("body must not start with a parameter");
      if (/\}\}\s*$/.test(text)) errors.push("body must not end with a parameter");
      const expected = params.map((_, index) => String(index + 1));
      if (params.join(",") !== expected.join(",")) {
        errors.push(`parameters must be sequential from 1; found ${params.join(", ")}`);
      }
      const examples = body?.example?.body_text ?? [];
      if (examples.length !== params.length) {
        errors.push(`body needs ${params.length} example value(s), found ${examples.length}`);
      }
    }
  }

  const buttonGroups = components.filter(c => String(c.type).toLowerCase() === "buttons");
  for (const group of buttonGroups) {
    const buttons = group.buttons ?? [];
    if (buttons.length > 10) errors.push("at most 10 buttons are allowed");
    const urlButtons = buttons.filter(b => String(b.type).toLowerCase() === "url");
    if (urlButtons.length > 2) errors.push("at most 2 URL buttons are allowed");
    for (const button of urlButtons) {
      if (String(button.text ?? "").length > 25) errors.push(`button label "${button.text}" exceeds 25 characters`);
      const url = String(button.url ?? "");
      if (url.length > 2000) errors.push("button URL must be 2000 characters or fewer");
      const urlParams = paramsIn(url);
      if (urlParams.length > 1) errors.push(`button URL "${url}" supports only one variable`);
      if (urlParams.length === 1) {
        if (!/\}\}\s*$/.test(url)) errors.push(`button URL "${url}" must end with its variable`);
        if (urlParams[0] !== "1") errors.push(`button URL "${url}" must use {{1}}`);
        const examples = button.example ?? [];
        if (examples.length !== 1) errors.push(`button "${button.text}" needs exactly one example value`);
      }
    }
  }

  return errors;
}

/** The POST body for POST /<WHATSAPP_BUSINESS_ACCOUNT_ID>/message_templates. */
export function createRequest(template) {
  return {
    name: template.name,
    language: template.language,
    category: template.category,
    components: template.components,
  };
}
