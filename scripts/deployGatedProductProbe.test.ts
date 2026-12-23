// DEPLOY-probe-companies-too (coordinator, 22:49 22 Dec 2026): the 22:41 cutover leaked 312 of 316 company
// pages, and four minutes later /api/company-seo/directory/sigmoid took 15.5s and returned 503 while
// /api/companies took 6.9s. The gate already probed the directory route, but it read /api/companies only to
// find a slug and never asserted that answer, so a container that could not serve the list still promoted.
// These assertions keep the list on the promotion path: both routes, through the version override, before any
// traffic moves.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const script = readFileSync("scripts/deploy-cloudflare-gated.sh", "utf8");

const indexOfMatch = (pattern: RegExp) => {
  const match = script.match(pattern);
  if (!match || match.index === undefined) throw new Error(`not found: ${pattern}`);
  return match.index;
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
    const failure = script.slice(indexOfMatch(/^\s*poll_product "https:\/\/skipwait\.me"/m));
    const firstLines = failure.split("\n").slice(0, 4).join("\n");
    expect(firstLines).toMatch(/rollback_to_current/);
    const rollback = script.slice(script.indexOf("rollback_to_current(){"));
    expect(rollback.split("\n").slice(0, 6).join("\n")).toMatch(/versions deploy "\$\{current\}@100%" -y/);
    expect(rollback).toMatch(/exit 1/);
  });
});
