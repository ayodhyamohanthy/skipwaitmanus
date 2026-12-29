#!/usr/bin/env node
// Submit the two SkipWait WhatsApp templates to Meta. One command, no repo build needed.
//
//   node submit-templates.mjs                 # dry run: validates and prints the exact JSON
//   node submit-templates.mjs --apply         # creates anything missing, then prints status
//
// Required for --apply (never printed, never logged):
//   WHATSAPP_CLOUD_API_TOKEN        permanent system-user token
//   WHATSAPP_BUSINESS_ACCOUNT_ID    the Messaging account ID (the waba_id the code calls WABA)
// Optional:
//   GRAPH_VERSION                   default v23.0
//
// Idempotent: a template that already exists in the same name+language is reported and left
// alone, so a re-run after a partial failure is safe.

import { createRequest, TEMPLATES, validateTemplate } from "./meta-templates.mjs";

const GRAPH = `https://graph.facebook.com/${process.env.GRAPH_VERSION ?? "v23.0"}`;
const apply = process.argv.includes("--apply");

function redact(value) {
  const token = process.env.WHATSAPP_CLOUD_API_TOKEN ?? "";
  if (!token) return value;
  return value.split(token).join("<redacted>");
}

async function graph(path, init = {}) {
  const token = process.env.WHATSAPP_CLOUD_API_TOKEN;
  const response = await fetch(`${GRAPH}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  return { ok: response.ok, status: response.status, body };
}

async function listExisting(accountId) {
  const result = await graph(
    `${accountId}/message_templates?fields=id,name,status,language,category&limit=200`,
  );
  if (!result.ok) {
    throw new Error(`could not list templates: ${result.status} ${redact(JSON.stringify(result.body))}`);
  }
  return result.body.data ?? [];
}

async function main() {
  let failed = 0;

  for (const [key, template] of Object.entries(TEMPLATES)) {
    const errors = validateTemplate(template);
    console.log(`\n=== ${key}: ${template.name} (${template.category}, ${template.language}) ===`);
    if (errors.length > 0) {
      failed += 1;
      console.log("INVALID, not submitting:");
      for (const error of errors) console.log(`  - ${error}`);
      continue;
    }
    console.log("valid against Meta's documented rules");

    const request = createRequest(template);
    console.log("POST body:");
    console.log(JSON.stringify(request, null, 2));

    if (!apply) continue;

    const token = process.env.WHATSAPP_CLOUD_API_TOKEN;
    const accountId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
    if (!token || !accountId) {
      failed += 1;
      console.log("SKIPPED: WHATSAPP_CLOUD_API_TOKEN and WHATSAPP_BUSINESS_ACCOUNT_ID are both required for --apply");
      continue;
    }

    const existing = (await listExisting(accountId)).find(
      row => row.name === template.name && row.language === template.language,
    );
    if (existing) {
      console.log(`already exists: id ${existing.id}, status ${existing.status}, category ${existing.category}`);
      if (existing.category && existing.category.toUpperCase() !== template.category.toUpperCase()) {
        console.log(`  WARNING: Meta holds this template as ${existing.category}, not ${template.category}`);
      }
      continue;
    }

    const result = await graph(`${accountId}/message_templates`, {
      method: "POST",
      body: JSON.stringify(request),
    });
    if (!result.ok) {
      failed += 1;
      console.log(`REJECTED ${result.status}: ${redact(JSON.stringify(result.body))}`);
      continue;
    }
    console.log(`created: id ${result.body.id}, status ${result.body.status}, category ${result.body.category}`);
    console.log("review usually lands within the hour and can take up to 24");
  }

  if (failed > 0) {
    console.log(`\n${failed} template(s) need attention`);
    process.exitCode = 1;
    return;
  }
  console.log(
    apply
      ? "\ndone. Set WHATSAPP_ALERT_TEMPLATE_NAME / WHATSAPP_VERIFY_TEMPLATE_NAME to the names above, then flip WHATSAPP_ALERTS_ENABLED."
      : "\ndry run only. Nothing was sent to Meta. Re-run with --apply once the token exists.",
  );
}

main().catch(error => {
  console.error(`failed: ${redact(error instanceof Error ? error.message : String(error))}`);
  process.exitCode = 1;
});
