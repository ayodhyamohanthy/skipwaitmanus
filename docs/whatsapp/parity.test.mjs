// Pins the Meta template definitions to the code that sends them.
//
// The failure this prevents is the expensive one: a template whose variable count or order
// drifts from buildWhatsAppDigestTemplate / sendVerificationCode. Meta approves the template,
// then every send fails with a parameter error, and a URL button cannot be edited without
// resubmitting for review.
//
// The digest check runs the shipping shared/alertChannels.ts itself (zod stubbed), not a copy
// rather than a copy of its logic, so it fails if the code changes and the template does not.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { TEMPLATES, validateTemplate } from "./meta-templates.mjs";

// De-vendored (owner, 24 Dec 2026): these point at the files that ship, so this guards the code that runs
// rather than a copy that can drift from it. `docs/whatsapp` is two levels below the repo root.
const HERE = import.meta.dirname;
const REPO_ROOT = join(HERE, "..", "..");
const ALERT_CHANNELS = join(REPO_ROOT, "shared", "alertChannels.ts");
const DELIVERY = join(REPO_ROOT, "server", "whatsappAlertDelivery.ts");

/** Load the repo module with its two imports stubbed, so the pure builders can run here. */
async function loadAlertChannels() {
  const source = readFileSync(ALERT_CHANNELS, "utf8");
  const stub = [
    "const zStub = new Proxy(function () {}, {",
    '  get: (_t, key) => (key === Symbol.toPrimitive || key === "toString" ? () => "" : zStub),',
    "  apply: () => zStub,",
    "  construct: () => zStub,",
    "});",
    "const z = zStub;",
    "const MAX_DIGEST_JOB_ITEMS = 5;",
  ].join("\n");

  const patched = source
    .replace(/^import \{ z \} from "zod";$/m, stub)
    .replace(/^import \{ MAX_DIGEST_JOB_ITEMS \} from "\.\/seekerJobAlerts";$/m, "");

  assert.notEqual(patched, source, "expected both imports to be found and stubbed");
  assert.ok(!/^import /m.test(patched), "no imports may remain in the patched module");

  // Written outside the repo: the patched copy is a build artefact of the test, not a file anyone keeps.
  const target = join(tmpdir(), `alertChannels.run.${process.pid}.ts`);
  writeFileSync(target, patched);
  return import(pathToFileURL(target).href);
}

const SAMPLE_FACTS = {
  companyItems: [
    { companyName: "Wipro", companyUrl: "https://skipwait.me/explore/wipro" },
    { companyName: "Merkle", companyUrl: "https://skipwait.me/explore/merkle" },
  ],
  jobItems: [
    { title: "Product Designer", companyName: "Wipro", locationLine: "Bengaluru", url: "https://skipwait.me/jobs/123" },
  ],
};

test("both templates pass Meta's documented creation rules", () => {
  for (const [key, template] of Object.entries(TEMPLATES)) {
    assert.deepEqual(validateTemplate(template), [], `${key} should be valid`);
  }
});

test("the validator rejects the mistakes Meta actually rejects", () => {
  const dangling = {
    ...TEMPLATES.digest,
    components: [{ type: "body", text: "Hello {{1}}", example: { body_text: ["Ayu"] } }],
  };
  assert.match(validateTemplate(dangling).join(" "), /must not end with a parameter/);

  const notSequential = {
    ...TEMPLATES.digest,
    components: [{ type: "body", text: "Hi {{1}} and {{3}}.", example: { body_text: ["a", "b"] } }],
  };
  assert.match(validateTemplate(notSequential).join(" "), /sequential/);

  const midUrl = {
    ...TEMPLATES.digest,
    components: [
      { type: "body", text: "Hello. {{1}}", example: { body_text: ["a"] } },
      { type: "buttons", buttons: [{ type: "url", text: "Open", url: "https://skipwait.me/{{1}}/alerts", example: ["x"] }] },
    ],
  };
  assert.match(validateTemplate(midUrl).join(" "), /must end with its variable/);
});

test("digest template matches what the real builder sends", async () => {
  const mod = await loadAlertChannels();
  const payload = mod.buildWhatsAppDigestTemplate(SAMPLE_FACTS);
  assert.ok(payload, "builder should produce a payload for non-empty facts");

  const template = TEMPLATES.digest;
  assert.equal(payload.language.code, template.language, "language must match");

  const body = payload.components[0];
  assert.equal(body.type, "body");
  assert.equal(
    body.parameters.length,
    template.send.bodyParams,
    "body parameter count must equal the template's variable count",
  );
  // Last body parameter is the alerts URL, which the template renders as {{4}}.
  assert.equal(body.parameters.at(-1).text, "https://skipwait.me/alerts");

  const button = payload.components[1];
  assert.equal(button.type, "button");
  assert.equal(button.sub_type, "url");
  assert.equal(button.index, "0");
  assert.equal(button.parameters.length, template.send.buttonParams);
  assert.equal(
    button.parameters[0].text,
    template.send.buttonValue,
    "button value must equal the URL suffix the template appends to https://skipwait.me",
  );
});

test("digest template variables are exactly the four the builder fills", () => {
  const source = readFileSync(ALERT_CHANNELS, "utf8");
  const builder = source.slice(source.indexOf("export function buildWhatsAppDigestTemplate"));
  const bodyBlock = builder.slice(builder.indexOf('type: "body"'), builder.indexOf('type: "button"'));
  const bodyParams = [...bodyBlock.matchAll(/type: "text"/g)].length;
  assert.equal(bodyParams, TEMPLATES.digest.send.bodyParams, "body params in code vs template");

  assert.match(
    builder,
    /type: "button",\s*sub_type: "url",\s*index: "0",\s*parameters: \[\{ type: "text", text: "\/alerts" \}\]/,
    "the builder must send /alerts as the URL button value",
  );
});

test("verification template matches what sendVerificationCode sends", () => {
  const source = readFileSync(DELIVERY, "utf8");
  const fn = source.slice(source.indexOf("async sendVerificationCode"));
  const body = fn.slice(fn.indexOf('type: "body"'), fn.indexOf('type: "button"'));
  assert.equal([...body.matchAll(/type: "text"/g)].length, TEMPLATES.verify.send.bodyParams);
  assert.match(
    fn,
    /type: "button",\s*sub_type: "url",\s*index: "0",\s*parameters: \[\{ type: "text", text: input\.code \}\]/,
    "the code must be sent as the button parameter too, which is what a copy-code template expects",
  );
  assert.equal(TEMPLATES.verify.category, "authentication", "an OTP is an authentication message, not utility");
});

test("the digest body opens on fixed text and the summary no longer repeats the brand", async () => {
  const mod = await loadAlertChannels();
  const payload = mod.buildWhatsAppDigestTemplate(SAMPLE_FACTS);
  const summary = payload.components[0].parameters[0].text;
  assert.doesNotMatch(summary, /^SkipWait daily alert/, "patches/0001 removes the prefix for WhatsApp only");
  assert.equal(summary.includes("SkipWait"), false);

  const text = TEMPLATES.digest.components.find(c => c.type === "body").text;
  assert.ok(text.startsWith("Today on SkipWait: {{1}}"), "the body must not start with a parameter");
  // Rendered, the brand is named once: "Today on SkipWait: 2 watched companies ...".
  assert.equal(text.split("SkipWait").length - 1, 1);
});

test("the released Slack and Teams messages keep their prefix", async () => {
  const mod = await loadAlertChannels();
  const slack = mod.buildSlackDigestMessage(SAMPLE_FACTS);
  const teams = mod.buildTeamsDigestCard(SAMPLE_FACTS);
  assert.ok(slack && teams, "both builders should produce output");
  const rendered = JSON.stringify(slack) + JSON.stringify(teams);
  assert.match(rendered, /SkipWait daily alert: 2 watched companies/, "the default prefix must survive the patch");
});

test("template names are valid and distinct", () => {
  const names = Object.values(TEMPLATES).map(template => template.name);
  assert.equal(new Set(names).size, names.length);
  for (const name of names) assert.match(name, /^[a-z0-9_]{1,512}$/);
});
