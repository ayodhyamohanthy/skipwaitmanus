// The e2e base schema and deploy-owned tables (BUG-2366 follow-up after #2371).
// drizzle/schema.ts value-imports ../shared/reasonsCoachBudget, so a base schema written alone under
// e2e/.results could not resolve it and every base push fell back to the head schema; that pushed copy of
// the reasons-coach tables was then refused by 0138's strict compatibility guard. These pins keep both fixed.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type Exports = { deployOwned: string[]; dirs: Record<string, string[]> };

/** Loads the CLI module in a child process, so its own argv never selects a mode. */
function load(samples: Record<string, string>): Exports {
  const script = `
    const m = await import("./scripts/e2e-server.mjs");
    let input = "";
    for await (const chunk of process.stdin) input += chunk;
    const samples = JSON.parse(input);
    const dirs = Object.fromEntries(Object.entries(samples).map(([key, source]) => [key, m.baseSchemaValueImportDirs(source)]));
    console.log(JSON.stringify({ deployOwned: [...m.DEPLOY_OWNED_TABLES], dirs }));
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: process.cwd(), encoding: "utf8", input: JSON.stringify(samples),
  });
  expect(child.status, child.stderr).toBe(0);
  return JSON.parse(child.stdout.trim().split("\n").pop() ?? "{}") as Exports;
}

/** Tables a deploy migration creates, and each child's referenced parents. */
function migrationTables(file: string): { tables: string[]; parents: Map<string, string[]> } {
  const sql = readFileSync(file, "utf8");
  const tables: string[] = [];
  const parents = new Map<string, string[]>();
  for (const block of sql.split(/(?=CREATE TABLE IF NOT EXISTS )/)) {
    const name = /^CREATE TABLE IF NOT EXISTS `?(\w+)`?/.exec(block)?.[1];
    if (!name) continue;
    tables.push(name);
    const body = block.slice(0, block.indexOf(";"));
    parents.set(name, Array.from(body.matchAll(/REFERENCES (\w+)/g), match => match[1]).filter(parent => parent !== name));
  }
  return { tables, parents };
}

describe("e2e migration base (BUG-2366, #2371 follow-up)", () => {
  it("names only the directories a base schema imports values from", () => {
    const { dirs } = load({
      real: readFileSync("drizzle/schema.ts", "utf8"),
      typeOnly: 'import type { A } from "../server/x";\nimport type { B } from "../shared/y";\n',
      multiline: 'import {\n  REASONS,\n  type Policy,\n} from "../shared/reasonsCoachBudget";\nimport { sql } from "drizzle-orm";\n',
      none: "// lane fake base schema.ts\n",
    });
    expect(dirs.real).toContain("shared");
    expect(dirs.real).not.toContain("server");
    expect(dirs.typeOnly).toEqual([]);
    expect(dirs.multiline).toEqual(["shared"]);
    expect(dirs.none).toEqual([]);
  });

  it.each([
    "drizzle/deploy/0137_board_discovery.sql",
    "drizzle/deploy/0138_reasons_coach_budget.sql",
    "drizzle/deploy/0139_referral_drives.sql",
    "drizzle/deploy/0141_supply_reward_grants.sql",
    "drizzle/deploy/0143_browser_push.sql",
    "drizzle/deploy/0145_referral_outcomes.sql",
    "drizzle/deploy/0162_pre_accept_questions.sql",
    "drizzle/deploy/0165_referral_circles.sql",
    "drizzle/deploy/0170_referral_proof_links.sql",
    "drizzle/deploy/0172_alert_channels.sql",
    "drizzle/deploy/0173_vouch_evidence.sql",
    "drizzle/deploy/0174_ats_employer_submit.sql",
    "drizzle/deploy/0175_ask_reconfirm_email_outbox.sql",
  ])(
    "leaves every table %s creates for the migration itself, children before parents",
    file => {
      const { deployOwned } = load({});
      const { tables, parents } = migrationTables(file);
      expect(tables.length).toBeGreaterThan(0);
      for (const table of tables) expect(deployOwned).toContain(table);
      for (const [child, referenced] of Array.from(parents)) {
        for (const parent of referenced.filter(name => deployOwned.includes(name))) {
          expect(deployOwned.indexOf(child), `${child} drops before ${parent}`).toBeLessThan(deployOwned.indexOf(parent));
        }
      }
    },
  );
});
