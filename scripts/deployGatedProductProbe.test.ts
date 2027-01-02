// DEPLOY-probe-companies-too (coordinator, 22:49 22 Dec 2026): the 22:41 cutover leaked 312 of 316 company
// pages, and four minutes later /api/company-seo/directory/sigmoid took 15.5s and returned 503 while
// /api/companies took 6.9s. The gate already probed the directory route, but it read /api/companies only to
// find a slug and never asserted that answer, so a container that could not serve the list still promoted.
// These assertions keep the list on the promotion path: both routes, through the version override, before any
// traffic moves.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const script = readFileSync("scripts/deploy-cloudflare-gated.sh", "utf8");

const indexOfMatch = (pattern: RegExp) => {
  const match = script.match(pattern);
  if (!match || match.index === undefined) throw new Error(`not found: ${pattern}`);
  return match.index;
};

// DEPLOY-gate-poll-backoff (D-1332): the product probe waits while the new container warms. Those waits
// used to be a fixed 10 s at both branches, about 60 reads of each probed route over the ten-minute budget.
// The block is the one function whose wait schedule changes; nothing else in the script is sliced here.
const pollProductBlock = () => {
  const start = indexOfMatch(/poll_product\(\)\{/);
  const end = script.indexOf("\n}", start);
  if (end < 0) throw new Error("poll_product closing brace not found");
  return script.slice(start, end + 2);
};

describe("gated deploy product probe", () => {
  it("requires the company list to answer 200 with rows, not just to yield a slug", () => {
    expect(script).toMatch(/\$base\/api\/companies/);
    expect(script).toMatch(/"\$ccode" != 200 \|\| "\$\{rows:-0\}" == 0/);
  });

  it("probes the list and a real directory route before promotion and after the warm step", () => {
    const warm = indexOfMatch(/poll_cloudflare_readiness "\$READY_URL" "\$EXPECTED_SHA" "Cloudflare-Workers-Version-Overrides/);
    const product = indexOfMatch(/^\s*poll_product "https:\/\/skipwait\.me" "Cloudflare-Workers-Version-Overrides/m);
    const promote = indexOfMatch(/versions deploy "\$\{new\}@100%" "\$\{current\}@0%"/);
    expect(warm).toBeLessThan(product);
    expect(product).toBeLessThan(promote);
  });

  it("sends both probes through the new version, so a 200 is the new release answering", () => {
    const call = script.slice(indexOfMatch(/^\s*poll_product "https:\/\/skipwait\.me"/m));
    expect(call.split("\n")[0]).toMatch(/Cloudflare-Workers-Version-Overrides: \$\{WORKER_NAME\}=\\"\$\{new\}\\"/);
    expect(script).toMatch(/--max-time 30 \$\{hdr:\+-H "\$hdr"\} "\$base\/api\/companies"/);
  });

  it("leaves the old version at 100% when the product probe fails", () => {
    // DEPLOY-container-image-needs-deploy: the rollback moved into one function that re-states the previous version
    // and then proves production answers the sha it answered before the run, so the assertion follows it there.
    // DEPLOY-incident-8031: the image-change path no longer issues a versions-only rollout, so that re-state lives
    // in rollback_to_current's versions-path branch (image_changes=0) rather than the first lines of the function.
    const failure = script.slice(indexOfMatch(/^\s*poll_product "https:\/\/skipwait\.me"/m));
    const firstLines = failure.split("\n").slice(0, 4).join("\n");
    expect(firstLines).toMatch(/rollback_to_current/);
    const rollback = script.slice(script.indexOf("rollback_to_current(){"));
    expect(rollback).toMatch(/versions deploy "\$\{current\}@100%" -y/);
    expect(rollback).toMatch(/exit 1/);
  });
});

describe("deploy gate product probe wait schedule (DEPLOY-gate-poll-backoff)", () => {
  it("replaces the fixed 10 s sleeps with a local delay that starts at 10 s", () => {
    const block = pollProductBlock();
    expect(block).not.toMatch(/^\s*sleep 10\s*$/m);
    expect(block).toMatch(/^\s*local\b[^\n]*\bdelay=10\b/m);
  });

  it("sleeps the delay at both wait points and doubles it under a 60 s ceiling", () => {
    const block = pollProductBlock();
    expect(block.match(/sleep "\$delay"/g) ?? []).toHaveLength(2);
    const schedule = block.match(/^\s*delay=\$\(\(.*\)\)\s*$/gm) ?? [];
    expect(schedule).toHaveLength(2);
    expect(new Set(schedule.map(line => line.trim())).size).toBe(1);
    expect(schedule[0]).toMatch(/\b60\b/);
  });

  it("executes the script's own delay line from 10 s for five waits as 10 20 40 60 60", () => {
    const block = pollProductBlock();
    const scheduleLine = block.match(/^\s*delay=\$\(\(.*\)\)\s*$/m)?.[0];
    if (!scheduleLine) throw new Error("delay schedule line not found in poll_product");
    const run = spawnSync(
      "bash",
      ["-c", `delay=10; for _ in 1 2 3 4 5; do printf '%s ' "$delay"; ${scheduleLine.trim()}; done`],
      { encoding: "utf8" },
    );
    expect(run.status).toBe(0);
    expect(run.stdout.trim().split(/\s+/)).toEqual(["10", "20", "40", "60", "60"]);
  });
});
