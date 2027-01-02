// BUG-8037: the gated deploy's post-promotion page read was one curl, and a single 503 while the promoted container
// converged rolled production back. Five Deploy API runs in four days ended that way (52345162378, 52541399508,
// 52590641181, 52746053695, 53185752612): production was ready on the promoted sha each time, the Worker-only
// rollback did not take, and a false "Deploy failed" incident held every landing. These tests run the script's own
// probe_live_page with curl and sleep stubbed, so the retry schedule and the verdict are executed, not read.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const script = readFileSync("scripts/deploy-cloudflare-gated.sh", "utf8");

const probeBlock = () => {
  const start = script.indexOf("probe_live_page(){");
  if (start < 0) throw new Error("probe_live_page not found");
  const end = script.indexOf("\n}\n", start);
  if (end < 0) throw new Error("probe_live_page closing brace not found");
  return script.slice(start, end + 2);
};

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

// Each read answers the next "<code> <stale|fresh>" entry; curl writes the stale marker into its -D file only when
// the entry says so, exactly as the edge's stale fallback would.
const runProbe = (reads: string[], attempts?: number) => {
  const dir = mkdtempSync(path.join(tmpdir(), "page-probe-"));
  dirs.push(dir);
  const harness = [
    "set -euo pipefail",
    `secrets_dir=${JSON.stringify(dir)}`,
    `reads=(${reads.map(r => JSON.stringify(r)).join(" ")})`,
    // curl runs inside $(...), a subshell, so the read counter lives in a file rather than a shell variable.
    `counter=${JSON.stringify(path.join(dir, "reads"))}; echo 0 > "$counter"; slept=()`,
    "curl(){ local h=''; while (( $# )); do [[ $1 == -D ]] && { h=$2; shift; }; shift; done;",
    "  local n; n=$(<\"$counter\"); echo $((n+1)) > \"$counter\";",
    "  local entry=${reads[$n]}; [[ ${entry#* } == stale ]] && printf 'x-skipwait-stale: 1\\r\\n' > \"$h\";",
    "  [[ ${entry%% *} == 000 ]] && return 7; printf '%s' \"${entry%% *}\"; }",
    "sleep(){ slept+=(\"$1\"); }",
    probeBlock(),
    attempts === undefined ? "" : `PAGE_PROBE_ATTEMPTS=${attempts}`,
    "set +e; probe_live_page https://skipwait.me/explore/stripe; rc=$?; set -e",
    "echo \"rc=$rc attempts=$page_attempts code=$page_code stale=${page_stale:-} slept=${slept[*]:-}\"",
  ].join("\n");
  const run = spawnSync("bash", ["-c", harness], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`harness failed: ${run.stderr}`);
  const lines = run.stdout.trim().split("\n");
  return { verdict: lines[lines.length - 1], log: lines.slice(0, -1) };
};

describe("post-promotion page probe (BUG-8037)", () => {
  it("passes on the first fresh 200 without waiting", () => {
    expect(runProbe(["200 fresh"]).verdict).toBe("rc=0 attempts=1 code=200 stale= slept=");
  });

  it("rides out a converging container: 503, 503, then 200 passes on the third read", () => {
    const { verdict, log } = runProbe(["503 fresh", "503 fresh", "200 fresh"]);
    expect(verdict).toBe("rc=0 attempts=3 code=200 stale= slept=10 20");
    expect(log).toEqual([
      "page probe: https://skipwait.me/explore/stripe answered 503 on read 1 of 5",
      "page probe: https://skipwait.me/explore/stripe answered 503 on read 2 of 5",
      "page probe: https://skipwait.me/explore/stripe answered 200 on read 3 of 5",
    ]);
  });

  it("still fails a release that never serves the page, after five reads and four waits, with no wait after the last", () => {
    expect(runProbe(Array(5).fill("503 fresh")).verdict).toBe("rc=1 attempts=5 code=503 stale= slept=10 20 40 60");
  });

  it("does not count the edge's stale fallback as a pass, and passes once the page is fresh", () => {
    expect(runProbe(["200 stale", "200 fresh"]).verdict).toBe("rc=0 attempts=2 code=200 stale= slept=10");
    expect(runProbe(Array(5).fill("200 stale")).verdict).toBe("rc=1 attempts=5 code=200 stale=1 slept=10 20 40 60");
  });

  it("never carries an earlier read's stale marker into a read whose connection failed", () => {
    const { log } = runProbe(["200 stale", "000 fresh", "200 fresh"]);
    expect(log[1]).toBe("page probe: https://skipwait.me/explore/stripe answered 000 on read 2 of 5");
  });

  it("honours PAGE_PROBE_ATTEMPTS", () => {
    expect(runProbe(Array(2).fill("503 fresh"), 2).verdict).toBe("rc=1 attempts=2 code=503 stale= slept=10");
  });

  it("is the only page read on the promotion path, and its failure still rolls back", () => {
    const gate = script.slice(script.indexOf('if (( ready_status == 0 )); then'));
    expect(gate).toMatch(/if ! probe_live_page "https:\/\/skipwait\.me\/explore\/\$\{PRODUCT_SLUG:-stripe\}"; then\n\s+rollback_to_current /);
    expect(gate).not.toMatch(/page_code=\$\(curl/);
    expect(script.match(/page_code=\$\(curl/g) ?? []).toHaveLength(1);
  });
});
