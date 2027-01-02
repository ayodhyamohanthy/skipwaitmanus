// DEPLOY-container-image-needs-deploy (23 Dec 2026): the 19:54 run for ee6a703ec spent its full 30-minute window
// proving that a versions-based rollout cannot roll a container image. 91 readiness attempts, every 200 carrying
// the sha production already served, every other answer HTTP 500, and production left where it was. Wrangler says
// it plainly at upload time: "Container configuration changes (such as image, max_instances, etc.) will not be
// gradually rolled out with versions. These changes will only take effect after running `deploy`."
//
// These cases run the real script against a stubbed wrangler and a stubbed Cloudflare, so the choice of path, the
// gate and the rollback are executed rather than read off the source.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = process.cwd();
const OLD_SHA = "a4f3ebfaa83e6cc5d57f6919ad0aabb23cfee618";
const OTHER_SHA = "cccccccccccccccccccccccccccccccccccccccc";
const OLD_VERSION = "11111111-1111-1111-1111-111111111111";

const WRANGLER_STUB = `#!/usr/bin/env bash
echo "WRANGLER $*" >> "$WRANGLER_LOG"
case "$*" in
  "deployments status"*) printf '%s' '{"versions":[{"version_id":"${OLD_VERSION}","percentage":100}]}' ;;
  "versions upload"*) printf 'Version ID: 22222222-2222-2222-2222-222222222222\\n' ;;
  "versions deploy ${OLD_VERSION}@100% -y") touch "$WRANGLER_STATE/rolled-back" ;;
  "deploy --secrets-file"*)
    n=$(cat "$WRANGLER_STATE/deploy-calls" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$WRANGLER_STATE/deploy-calls"
    case "$SCENARIO" in
      rollout-retry) if [ "$n" -eq 1 ]; then echo '✘ [ERROR] Error rolling out application "skipwaitmanus-api": APPLICATION_NOT_FOUND' >&2; exit 1; fi ;;
      rollout-exhausted) echo '✘ [ERROR] Error rolling out application "skipwaitmanus-api": APPLICATION_NOT_FOUND' >&2; exit 1 ;;
      rollout-other-fail) echo '✘ [ERROR] Authentication error [code: 10000]' >&2; exit 1 ;;
    esac ;;
  *) : ;;
esac
exit 0
`;

const CURL_STUB = `#!/usr/bin/env bash
out=""; hdr=""; wfmt=""; url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out=$2; shift 2 ;;
    -D) hdr=$2; shift 2 ;;
    -w) wfmt=$2; shift 2 ;;
    -H) shift 2 ;;
    --max-time) shift 2 ;;
    *) url=$1; shift ;;
  esac
done
status=200
case "$url" in
  *workers.dev*) status=404; body="not found" ;;
  *api/health/ready*)
    if [ "\${SCENARIO}" = "fail" ] || [ "\${SCENARIO}" = "rollout-exhausted" ]; then
      body="{\\"service\\":\\"skipwait-api\\",\\"commitSha\\":\\"\${OLD_SHA}\\",\\"state\\":\\"ready\\"}"
    elif [ "\${SCENARIO}" = "rollback-other" ]; then
      body="{\\"service\\":\\"skipwait-api\\",\\"commitSha\\":\\"\${OTHER_SHA}\\",\\"state\\":\\"ready\\"}"
    elif [ "\${SCENARIO}" = "versions-rollback" ]; then
      if [ -f "\$WRANGLER_STATE/rolled-back" ]; then
        body="{\\"service\\":\\"skipwait-api\\",\\"commitSha\\":\\"\${EXPECTED_SHA}\\",\\"state\\":\\"ready\\"}"
      else
        body="{\\"service\\":\\"skipwait-api\\",\\"commitSha\\":\\"\${OTHER_SHA}\\",\\"state\\":\\"ready\\"}"
      fi
    else
      body="{\\"service\\":\\"skipwait-api\\",\\"commitSha\\":\\"\${EXPECTED_SHA}\\",\\"state\\":\\"ready\\"}"
    fi ;;
  *api/health*)
    if [ "\${SCENARIO}" = "samerelease" ] || [ "\${SCENARIO}" = "versions-rollback" ]; then
      body="{\\"service\\":\\"skipwait-api\\",\\"commitSha\\":\\"\${EXPECTED_SHA}\\",\\"state\\":\\"ready\\"}"
    else
      body="{\\"service\\":\\"skipwait-api\\",\\"commitSha\\":\\"\${OLD_SHA}\\",\\"state\\":\\"ready\\"}"
    fi ;;
  *api/companies*) body='[{"slug":"stripe"}]' ;;
  *company-seo/directory*) body='{"slug":"stripe","jobs":[]}' ;;
  *explore/*) if [ "\${SCENARIO}" = "rollback-no-take" ]; then status=503; fi; body="<html></html>" ;;
  *) body="{}" ;;
esac
if [ -n "$hdr" ]; then printf 'HTTP/1.1 %s\\r\\ncontent-type: application/json\\r\\n\\r\\n' "$status" > "$hdr"; fi
if [ -n "$out" ] && [ "$out" != "/dev/null" ]; then printf '%s' "$body" > "$out"; fi
if [ -z "$out" ] && [ -z "$wfmt" ]; then printf '%s' "$body"; fi
if [ -n "$wfmt" ]; then printf '%s' "$status"; fi
exit 0
`;

function runDeploy(
  scenario: "success" | "fail" | "samerelease" | "rollback-no-take" | "rollback-other" | "versions-rollback" | "rollout-retry" | "rollout-exhausted" | "rollout-other-fail",
) {
  const dir = mkdtempSync(join(tmpdir(), `deploy-path-${scenario}-`));
  mkdirSync(join(dir, "scripts"), { recursive: true });
  mkdirSync(join(dir, "bin"), { recursive: true });
  for (const file of ["deploy-cloudflare-gated.sh", "poll-cloudflare-readiness.sh", "build-deploy-secrets.mjs"]) {
    writeFileSync(join(dir, "scripts", file), readFileSync(join(REPO, "scripts", file)));
  }
  writeFileSync(join(dir, "wrangler.jsonc"), '{ "name": "skipwaitmanus", "vars": { "API_RELEASE": "placeholder" } }\n');
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=a@b.c", "-c", "user.name=t", ...args], { cwd: dir, encoding: "utf8" });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "fixture");
  const sha = git("rev-parse", "HEAD").trim();
  // The workflow stamps the release sha into wrangler.jsonc before it builds the image (deploy-api.yml).
  writeFileSync(join(dir, "wrangler.jsonc"), `{ "name": "skipwaitmanus", "workers_dev": false, "routes": [ { "pattern": "skipwait.me/api/*" } ], "vars": { "API_RELEASE": "${sha}" } }\n`);

  const log = join(dir, "wrangler.log");
  writeFileSync(log, "");
  const state = join(dir, "state");
  mkdirSync(state, { recursive: true });
  writeFileSync(join(dir, "bin", "wrangler"), WRANGLER_STUB, { mode: 0o755 });
  writeFileSync(join(dir, "bin", "curl"), CURL_STUB, { mode: 0o755 });

  let code = 0;
  let out = "";
  try {
    out = execFileSync("bash", [join(dir, "scripts", "deploy-cloudflare-gated.sh")], {
      cwd: dir,
      encoding: "utf8",
      stdio: "pipe",
      env: {
        ...process.env,
        PATH: `${join(dir, "bin")}:${process.env.PATH}`,
        WRANGLER: join(dir, "bin", "wrangler"),
        WRANGLER_LOG: log,
        WRANGLER_STATE: state,
        SCENARIO: scenario,
        OLD_SHA,
        OTHER_SHA,
        EXPECTED_SHA: sha,
        CLOUDFLARE_API_TOKEN: "test-token",
        CLOUDFLARE_ACCOUNT_ID: "test-account",
        READY_TIMEOUT_SECONDS: "6",
        READY_INTERVAL_SECONDS: "1",
        WARM_TIMEOUT_SECONDS: "4",
        ROLLBACK_TIMEOUT_SECONDS: "6",
        PRODUCT_TIMEOUT_SECONDS: "4",
        // BUG-8037: the post-promotion page read retries before it rolls back; two reads, no wait, keep the run short.
        PAGE_PROBE_ATTEMPTS: "2",
        PAGE_PROBE_DELAY_SECONDS: "0",
        DEPLOY_ROLLOUT_ATTEMPTS: "3",
        DEPLOY_ROLLOUT_RETRY_SECONDS: "0",
      },
    });
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    code = failure.status ?? 1;
    out = `${failure.stdout ?? ""}${failure.stderr ?? ""}`;
  }
  return { code, out, log: readFileSync(log, "utf8"), sha };
}

describe("gated deploy chooses the path a container image change needs", () => {
  it("takes the full deploy when production does not answer the release's own sha", () => {
    const { code, out, log } = runDeploy("success");
    expect(log).toMatch(/^WRANGLER deploy --secrets-file \S+ --containers-rollout immediate$/m);
    expect(log).not.toMatch(/^WRANGLER versions upload/m);
    expect(out).toContain("this release changes the container image; it needs a full deploy");
    expect(code).toBe(0);
  });

  it("keeps the versions path for a release production already serves, where the image is the one that is live", () => {
    const { code, log, out } = runDeploy("samerelease");
    expect(log).toMatch(/^WRANGLER versions upload --secrets-file /m);
    expect(log).not.toMatch(/^WRANGLER deploy --secrets-file/m);
    expect(out).toContain("the versions path can carry this release");
    expect(code).toBe(0);
  });

  // DEPLOY-incident-8031: a versions rollout cannot move a container image. On the image-change path the deploy
  // must not run one or announce a rollback it cannot perform; it reads what production answers and states that.
  it("issues no versions-only rollback on the image-change path when the release never answers its sha; states the previous release still answers", () => {
    const { code, out, log } = runDeploy("fail");
    expect(code).toBe(1);
    expect(log).toMatch(/^WRANGLER deploy --secrets-file \S+ --containers-rollout immediate$/m);
    expect(log).not.toMatch(/^WRANGLER versions deploy/m);
    expect(out).toContain(`production is still answering the previous release ${OLD_SHA} (state ready)`);
    expect(out).toContain("no rollback was issued");
    expect(out).not.toContain("Rollback verified");
  });

  // The versions path (image unchanged) keeps its rollback: re-state the previous version at 100% and call it
  // verified only when production answers the pre-deploy sha again.
  it("still rolls back on the versions path (image unchanged) and verifies only when production answers the old sha again", () => {
    const { code, out, log, sha } = runDeploy("versions-rollback");
    expect(code).toBe(1);
    expect(log).not.toMatch(/^WRANGLER deploy --secrets-file/m);
    expect(log).toMatch(new RegExp(`^WRANGLER versions deploy ${OLD_VERSION}@100% -y$`, "m"));
    expect(out).toContain(`Rollback verified: production answers ${sha} again on version ${OLD_VERSION}`);
  });

  it("reads the pre-deploy sha before it deploys anything, so the rollback has something to prove", () => {
    const script = readFileSync(join(REPO, "scripts", "deploy-cloudflare-gated.sh"), "utf8");
    const read = script.indexOf("before_sha=$(production_sha)");
    const deploy = script.indexOf("deploy_full_path(){");
    expect(read).toBeGreaterThan(0);
    expect(deploy).toBeGreaterThan(read);
  });

  // DEPLOY-rollback-outcome-truth (D-170000, incidents #6845/#6911), DEPLOY-incident-8031: when the page probe
  // exhausts its retries and production is still answering the promoted EXPECTED_SHA state ready, the run reports
  // that truthfully and issues no versions-only rollback (which cannot move the container image back).
  it("reports the promoted release still serving, with no versions-only rollback and no rollback.yml guidance", () => {
    const { code, out, log, sha } = runDeploy("rollback-no-take");
    expect(code).toBe(1);
    expect(log).not.toMatch(/^WRANGLER versions deploy/m);
    expect(out).toContain(`production is still serving the promoted release ${sha} (state ready)`);
    expect(out).toContain("no rollback was issued");
    expect(out).not.toContain("did not take");
    expect(out).not.toContain("Re-deploy the previous release with rollback.yml");
  });

  it("keeps the guidance for an unknown state on the image-change path and reports what production actually answers", () => {
    const { code, out, log } = runDeploy("rollback-other");
    expect(code).toBe(1);
    expect(log).not.toMatch(/^WRANGLER versions deploy/m);
    expect(out).toContain(`production answers HTTP 200 sha ${OTHER_SHA} state ready`);
    expect(out).toContain("no rollback was issued");
    expect(out).toContain("Re-deploy the previous release with rollback.yml");
  });

  // DEPLOY-incident-8218 (incident #8218): wrangler's full-deploy roll-out can answer APPLICATION_NOT_FOUND once
  // after the partial config edit while the deployment is updated. The full-deploy path retries that exact
  // failure a bounded number of times; any other wrangler failure is the run's own, once.
  it("retries a transient roll-out APPLICATION_NOT_FOUND on the full-deploy path and still lands on the new release", () => {
    const { code, out, log, sha } = runDeploy("rollout-retry");
    expect(code).toBe(0);
    expect(log.match(/^WRANGLER deploy --secrets-file \S+ --containers-rollout immediate$/gm)).toHaveLength(2);
    expect(log).not.toMatch(/^WRANGLER versions deploy/m);
    expect(out).toContain("APPLICATION_NOT_FOUND");
    expect(out).toContain("attempt 1 of 3");
    expect(out).toContain(`Release ${sha} is live`);
  });

  it("fails the run after bounded retries when the roll-out APPLICATION_NOT_FOUND never clears, naming the error and the old sha/state with no rollback claimed", () => {
    const { code, out, log } = runDeploy("rollout-exhausted");
    expect(code).toBe(1);
    expect(log.match(/^WRANGLER deploy --secrets-file \S+ --containers-rollout immediate$/gm)).toHaveLength(3);
    expect(log).not.toMatch(/^WRANGLER versions deploy/m);
    expect(out).toContain("APPLICATION_NOT_FOUND");
    expect(out).toContain("after 3 attempt(s)");
    expect(out).toContain(`production answers HTTP 200 sha ${OLD_SHA} state ready`);
    expect(out).toContain("no rollback was issued");
    expect(out).not.toContain("Rollback verified");
  });

  it("does not retry a wrangler deploy failure that is not the roll-out APPLICATION_NOT_FOUND", () => {
    const { code, out, log } = runDeploy("rollout-other-fail");
    expect(code).toBe(1);
    expect(log.match(/^WRANGLER deploy --secrets-file \S+ --containers-rollout immediate$/gm)).toHaveLength(1);
    expect(out).toContain("Authentication error");
    expect(out).not.toContain("attempt 1 of 3");
  });
});
