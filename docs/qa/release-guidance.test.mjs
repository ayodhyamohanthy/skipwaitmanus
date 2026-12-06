import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

// node --test docs/qa/release-guidance.test.mjs
// RELEASE_GUIDANCE_REF=<commit> reads guidance/source from an immutable baseline.
const root = fileURLToPath(new URL("../../", import.meta.url));
const ref = process.env.RELEASE_GUIDANCE_REF;
const read = file => ref
  ? execFileSync("git", ["show", `${ref}:${file}`], { cwd: root, encoding: "utf8" })
  : readFileSync(path.join(root, file), "utf8");
const guidance = ["docs/BRIEF.md", "AGENTS.md", "docs/PRD.md"];

function sourceBoolean(name, file) {
  const match = new RegExp(`export const ${name}(?:: boolean)? = (true|false);`).exec(read(file));
  assert.ok(match, `${file} must define ${name} as a literal boolean`);
  return match[1];
}

const settings = [
  ["CREDIT_PACKS_ON_SALE", "shared/planCatalog.ts"],
  ["PASS_SALES_ENABLED", "shared/planCatalog.ts"],
  ["ASK_NO_EXPIRY_ENABLED", "shared/askNoExpiry.ts"],
  ["ASK_RECONFIRM_ENABLED", "shared/askReconfirm.ts"],
];

for (const [name, source] of settings) {
  test(`current guidance matches ${name} in ${source}`, () => {
    const value = sourceBoolean(name, source);
    for (const file of guidance) {
      assert.ok(read(file).includes(`${name}=${value}`), `${file} must state ${name}=${value}`);
    }
  });
}

test("current guidance matches the banded release configuration", () => {
  const match = /"BANDED_SALES_ENABLED"\s*:\s*"(true|false)"/.exec(read("wrangler.jsonc"));
  assert.ok(match, "wrangler.jsonc must declare BANDED_SALES_ENABLED");
  for (const file of guidance) {
    assert.ok(read(file).includes(`BANDED_SALES_ENABLED=${match[1]}`), `${file} must match banded configuration`);
  }
});

test("no-expiry still requires reconfirmation", () => {
  const noExpiry = sourceBoolean("ASK_NO_EXPIRY_ENABLED", "shared/askNoExpiry.ts");
  const reconfirm = sourceBoolean("ASK_RECONFIRM_ENABLED", "shared/askReconfirm.ts");
  assert.ok(noExpiry !== "true" || reconfirm === "true", "no-expiry requires reconfirmation");
});

test("brief remains within its existing 10 KB limit", () => {
  const bytes = ref ? Buffer.byteLength(read("docs/BRIEF.md")) : statSync(path.join(root, "docs/BRIEF.md")).size;
  assert.ok(bytes <= 10 * 1024, `brief is ${bytes} bytes`);
});
