#!/usr/bin/env node
// Week-one health check for the WhatsApp digest channel. Prints numbers, not impressions.
//
//   WHATSAPP_CLOUD_API_TOKEN=... WHATSAPP_BUSINESS_ACCOUNT_ID=... \
//   WHATSAPP_PHONE_NUMBER_ID=... node check-template-health.mjs
//
// Reports, for each of our two templates: status, category (the one to watch, because Meta
// silently re-categorises a utility template as marketing), and the quality score.
// Then the phone number's quality rating and display-name status.
//
// Exit code 1 if Meta holds the digest as anything other than utility, or if either template
// is not APPROVED. That makes it usable as a scheduled check that fails loudly.

const GRAPH = `https://graph.facebook.com/${process.env.GRAPH_VERSION ?? "v23.0"}`;
const token = process.env.WHATSAPP_CLOUD_API_TOKEN;
const accountId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

const NAMES = {
  digest: process.env.WHATSAPP_ALERT_TEMPLATE_NAME ?? "skipwait_alerts_digest",
  verify: process.env.WHATSAPP_VERIFY_TEMPLATE_NAME ?? "skipwait_verify_code",
};

if (!token || !accountId || !phoneNumberId) {
  console.log(
    "Nothing to report: set WHATSAPP_CLOUD_API_TOKEN, WHATSAPP_BUSINESS_ACCOUNT_ID and WHATSAPP_PHONE_NUMBER_ID first.",
  );
  console.log("This script reads Meta's own quality numbers. It never sends a message.");
  process.exit(0);
}

async function get(path) {
  const response = await fetch(`${GRAPH}/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${path} failed ${response.status}: ${JSON.stringify(body)}`);
  return body;
}

function score(value) {
  if (value === undefined || value === null) return "not rated yet";
  if (typeof value === "string") return value;
  return value.score ?? JSON.stringify(value);
}

/** The access token never reaches a log line: every message goes through here first (see submit-templates.mjs). */
function redact(value) {
  const secret = process.env.WHATSAPP_CLOUD_API_TOKEN ?? "";
  if (!secret) return value;
  return value.split(secret).join("<redacted>");
}

async function main() {
  let problems = 0;

  const templates = await get(
    `${accountId}/message_templates?fields=id,name,status,category,language,quality_score,rejected_reason&limit=200`,
  );
  const rows = templates.data ?? [];

  for (const [key, name] of Object.entries(NAMES)) {
    const row = rows.find(candidate => candidate.name === name);
    if (!row) {
      console.log(`${key} "${name}": NOT FOUND on this account`);
      problems += 1;
      continue;
    }
    const expected = key === "digest" ? "UTILITY" : "AUTHENTICATION";
    const categoryOk = String(row.category).toUpperCase() === expected;
    const approved = row.status === "APPROVED";
    if (!categoryOk || !approved) problems += 1;
    console.log(
      [
        `${key} "${row.name}"`,
        `status=${row.status}`,
        `category=${row.category}${categoryOk ? "" : ` (EXPECTED ${expected})`}`,
        `quality=${score(row.quality_score)}`,
        row.rejected_reason ? `rejected_reason=${row.rejected_reason}` : "",
      ]
        .filter(Boolean)
        .join("  "),
    );
  }

  const phone = await get(
    `${phoneNumberId}?fields=display_phone_number,verified_name,name_status,quality_rating`,
  );
  console.log(
    [
      `number ${phone.display_phone_number}`,
      `display_name=${phone.verified_name}`,
      `name_status=${phone.name_status ?? "unknown"}`,
      `quality_rating=${phone.quality_rating ?? "not rated yet"}`,
    ].join("  "),
  );

  if (problems > 0) {
    console.log(`\n${problems} problem(s) above. A digest held as MARKETING costs several times more per message.`);
    process.exitCode = 1;
    return;
  }
  console.log("\nboth templates approved, categories as submitted, quality readings above.");
}

main().catch(error => {
  // Redacted through the same helper shape the sibling scripts use: the token is read inside the helper, so nothing
  // derived from the environment reaches the log call itself (js/clear-text-logging flagged the inline form here).
  console.error(`failed: ${redact(error instanceof Error ? error.message : String(error))}`);
  process.exitCode = 1;
});
