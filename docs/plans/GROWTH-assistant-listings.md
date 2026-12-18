# Assistant-directory listing artifact

## Receipt, person and acceptance boundary

Preparation only for `GROWTH-assistant-listings-draft`, session `GPT-6.1 Sol · 9489`, draft PR #2246. Repo-safe receipt: main `951b873b`; source checkout `ef073feac`; governing decisions D-451, D-475(4), D-478. The takeover PR contained only status markers, no listing artifact. This document supplies the artifact; it claims no submission, acceptance, growth or completed release.

Goal / growth loop L1: public assistant discovery → company/jobs and request-page links → a person chooses whether to sign in and make a private referral request. Human: a seeker using an assistant wants useful company/jobs facts and a clear next link, fears accidental sends or charges, and expects control. Employees expect privacy and free choice. [PSYCHOLOGY.md](../PSYCHOLOGY.md#principles-we-use-and-what-each-means-here) cites effort reduction (Fogg Behavior Model) and autonomy (Ryan & Deci, 2000): reduce search effort, preserve the person's approval and the employee's decision. They should thank us for a useful link without a hidden action.

10/10 precheck before publication: truthful public facts and working links; usable read tools; accessible text/links for keyboard and screen-reader users on desktop and phone; supported-language and Unicode queries preserved without promising translation; location uncertainty stated; honest empty/missing-company and unavailable-job states; slow, error and offline cases never fabricated as results or success. No hidden expansion of privacy, account access, money or employee obligations. These are acceptance checks to prove, not results established by this document.

## Common copy and connection contract

Display name: **SkipWait**

Short description (also the Registry description):

> Read-only company and job discovery, referral guidance, and request-page links on SkipWait.

Complete paragraph, unchanged across directories:

> Search public company information and open jobs from company careers sites, and find the SkipWait page where a person can request a private referral. This public MCP server does not sign in, send requests, spend money, or read private accounts. The employee decides and is never paid. No referral or interview is guaranteed. Current prices: https://skipwait.me/pricing.

No employer names, endorsements, outcome statistics or hardcoded prices belong in listing copy. Name and resume stay hidden until acceptance. The public tools cannot draft, send, withdraw or pay; private account actions require the person's own sign-in and the existing grant/current flow. This listing does not enable an action API.

These normalized copy fields are an internal handoff, **not a vendor import schema**. Copy the fields a current form actually requests.

```json
{
  "displayName": "SkipWait",
  "shortDescription": "Read-only company and job discovery, referral guidance, and request-page links on SkipWait.",
  "description": "Search public company information and open jobs from company careers sites, and find the SkipWait page where a person can request a private referral. This public MCP server does not sign in, send requests, spend money, or read private accounts. The employee decides and is never paid. No referral or interview is guaranteed. Current prices: https://skipwait.me/pricing.",
  "homepage": "https://skipwait.me",
  "documentation": "https://skipwait.me/llms.txt",
  "endpoint": "https://skipwait.me/api/mcp/public",
  "transport": "streamable-http",
  "authentication": "none",
  "version": "1.0.0",
  "protocolVersion": "2025-03-26"
}
```

Source contract: stateless JSON over POST only; no authentication, authorization headers, cookies or secrets to configure. Ordinary HTTP content-negotiation headers appear below. GET is expected to return **405 with `Allow: POST`**; do not advertise SSE. Source rate limit: 60 requests/client/minute; do not exercise the quota. Exactly these three tools are public:

| Tool | Arguments | Read-only result |
|---|---|---|
| `search_referrals` | `query`, optional `location` | Public company/job discovery and request-page links |
| `get_company` | `slug` obtained from search | Public company facts, jobs and request-page link |
| `how_it_works` | No arguments (`{}`) | Privacy, costs link, employee choice and assistant limits |

## Official MCP Registry: real `server.json`

The following is the Registry descriptor, not the normalized handoff above. Description is below the Registry's 100-character limit. No packages, npm deployment, proxy or authentication headers are needed.

```json
{
  "$schema": "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
  "name": "io.github.ayodhyamohanthy/skipwait-public",
  "title": "SkipWait",
  "description": "Read-only company and job discovery, referral guidance, and request-page links on SkipWait.",
  "version": "1.0.0",
  "websiteUrl": "https://skipwait.me",
  "repository": {
    "url": "https://github.com/ayodhyamohanthy/skipwaitmanus",
    "source": "github"
  },
  "remotes": [
    { "type": "streamable-http", "url": "https://skipwait.me/api/mcp/public" }
  ]
}
```

Official references supplied by the parent research report: [quickstart and CLI installation guide](https://modelcontextprotocol.io/registry/quickstart), [remote servers](https://modelcontextprotocol.io/registry/remote-servers), [authentication](https://modelcontextprotocol.io/registry/authentication). The personal GitHub-owner namespace needs no DNS, npm or package publication. Registry authentication proves the namespace, **not ownership of the remote URL**; multiple names may reference one URL. Optional `me.skipwait/skipwait-public` requires founder DNS/HTTP proof and is not configured here.

Founder only, after a per-item yes: follow the official CLI installation guide (nothing installed here), save the descriptor as `server.json` in a new private empty directory, then run `mcp-publisher validate`, `mcp-publisher login github` (device flow), and finally `mcp-publisher publish`. Inspect the installed CLI's help first if its version requires options. Login, account registration, publication and any reserved public statement remain founder actions; this document provides no approval or instant-acceptance promise.

Before publication, GET [the exact-name Registry search](https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.ayodhyamohanthy%2Fskipwait-public), inspect the returned exact name/version/remote (search results alone are not an exact match), and resolve any existing version. Never blindly reuse `1.0.0`. Re-run the public smoke below and verify the descriptor against the official schema before publishing.

## Current directory matrix

Research receipt: parent-supplied verified research report, session date **2026-12-07**; UTC test times fell on **2026-12-06**. Facts below are dated research, not new submission attempts by this worker. Shared copy and endpoint fields above are ready for all three directories; unavailable actions remain unavailable.

| Directory and official sources | Current route and prepared fields | Unavailable action / acceptance limit |
|---|---|---|
| Smithery — [shutdown notice](https://www.smithery.ai/future) | Accounts, API, CLI, SDKs and proxy shut down October 31, 2026; curated direct-URL directory remains. Copy and endpoint are prepared. | No replacement submission route verified; `/docs` and `/llms.txt` returned 404. Founder rechecks the notice and awaits an actual route. No old CLI/deploy flow or invented accepted manifest. |
| Glama — [connectors](https://glama.ai/mcp/connectors), [official llms.txt](https://glama.ai/llms.txt), [submission FAQ](https://glama.ai/mcp/faq#faq-submit-mcp-connector) | **Add Server → Hosted endpoint**: name, short description, HTTPS Streamable HTTP server URL. Remote-only/source-private is supported; no repository needed. Use the exact common fields above. Manual submissions receive review, then an approval email if approved. | Published Official Registry Streamable HTTP endpoints sync hourly without separate manual-submission review. Neither route is proof of Glama acceptance here. No Glama JSON import schema is claimed. Fees/quotas are not established by the hosted docs; no paid boosts. |
| PulseMCP — [submit page](https://www.pulsemcp.com/submit) | Page says “Apologies, submissions and changes are temporarily paused” (last updated September 3, 2026). It recommends the Official MCP Registry for autodiscovery once submissions return. | Neither new servers/clients nor listing changes accepted. No active form, JSON schema, fees or reopening date verified. Registry publication does not establish PulseMCP acceptance. |

Glama's [connector claim-token schema](https://glama.ai/mcp/schemas/connector.json) and [GitHub-maintainer schema](https://glama.ai/mcp/schemas/server.json) are **ownership proofs**, not submission manifests. A linked matching GitHub identity can separately claim the `io.github` personal namespace. No claim token, proof file or DNS record was created. The named initial hosted fields do not mandate a screenshot; an optional thumbnail is separate. If a future form requires an image, the founder uploads an actual public capture only; no screenshot is attached or claimed as form proof here.

## Read-only connection checks

Run each example separately; neither publishes or signs in. A 429 means stop and honor `Retry-After` before a later manual run; never automatically retry or flood. No quota test, private route, sending route or payment route is called. A manual `search_referrals` call may use `{"query":"SkipWait"}`; that example establishes no live catalog result or count.

Standalone initialize (20-second deadline; no curl config, credentials, redirects or payload logging):

```bash
curl --disable --proto '=https' --connect-timeout 5 --max-time 20 \
  --max-redirs 0 --silent --show-error --fail --request POST \
  'https://skipwait.me/api/mcp/public' \
  --header 'Content-Type: application/json' \
  --header 'Accept: application/json, text/event-stream' \
  --data-raw '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"skipwait-listing-smoke","version":"1.0.0"}}}' \
  --output /dev/null --write-out 'initialize HTTP %{http_code}\n'
```

POSIX Python 3 smoke (stdlib only, stdin-safe `-I` heredoc). Each request has a 20-second wall-clock deadline and 128 KiB response limit, sequential with no redirects, proxies, credentials, cookies or retries. Output is closed check/status text, never response payloads or private fields. The request sends an explicit honest `User-Agent` (`skipwait-listing-smoke/1.0.0`): on 2026-12-18 the edge answered Python's default `Python-urllib` signature with Cloudflare `403 Error 1010`, while the same request with this header passed.

```bash
python3 -I - <<'PY'
import json
import signal
import sys
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from urllib import error, request

URL = "https://skipwait.me/api/mcp/public"
PROTOCOL = "2025-03-26"
LIMIT = 128 * 1024

class Stop(Exception):
    pass

class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

opener = request.build_opener(request.ProxyHandler({}), NoRedirect())

def require(condition, code):
    if not condition:
        raise Stop(code)

def expired(signum, frame):
    raise Stop("deadline_20s")

signal.signal(signal.SIGALRM, expired)

def rate_stop(value):
    delay = "missing_or_invalid"
    if len(value) <= 128:
        try:
            if value.isascii() and value.isdecimal():
                delay = str(int(value))
            else:
                at = parsedate_to_datetime(value)
                require(at.tzinfo is not None, "retry_after_invalid")
                delay = str(max(0, int((at - datetime.now(timezone.utc)).total_seconds()) + 1))
        except (ValueError, TypeError, OverflowError, Stop):
            pass
    raise Stop("rate_limited HTTP=429 retry_after_seconds=" + delay + " stop_no_retry")

def fetch(payload=None, expected=200):
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    req = request.Request(URL, data=data, method="GET" if payload is None else "POST",
        headers={"Content-Type": "application/json", "Accept": "application/json, text/event-stream",
                 "MCP-Protocol-Version": PROTOCOL, "User-Agent": "skipwait-listing-smoke/1.0.0"})
    signal.setitimer(signal.ITIMER_REAL, 20)
    try:
        try:
            response = opener.open(req, timeout=20)
        except error.HTTPError as exc:
            response = exc
        with response:
            status = response.code
            if status == 429:
                rate_stop(response.headers.get("Retry-After", "").strip())
            require(not 300 <= status < 400, "redirect_refused")
            require(status == expected, "unexpected_http_status=" + str(status))
            body = response.read(LIMIT + 1)
            require(len(body) <= LIMIT, "response_too_large")
            return response.headers, body
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)

def rpc(ident, method, params):
    headers, body = fetch({"jsonrpc": "2.0", "id": ident, "method": method, "params": params})
    require(headers.get_content_type() == "application/json", "json_content_type")
    value = json.loads(body)
    require(isinstance(value, dict) and value.get("jsonrpc") == "2.0"
            and value.get("id") == ident and "error" not in value, "rpc_envelope")
    result = value.get("result")
    require(isinstance(result, dict), "rpc_result")
    return result

try:
    initialized = rpc(1, "initialize", {"protocolVersion": PROTOCOL, "capabilities": {},
        "clientInfo": {"name": "skipwait-listing-smoke", "version": "1.0.0"}})
    require(initialized.get("protocolVersion") == PROTOCOL, "protocol_version")
    require(initialized.get("serverInfo") == {"name": "skipwait-public", "version": "1.0.0"}, "server_info")
    print("PASS initialize HTTP=200 protocol_server_info")
    _, body = fetch({"jsonrpc": "2.0", "method": "notifications/initialized"}, expected=202)
    require(body == b"", "notification_empty_body")
    print("PASS initialized_notification HTTP=202 empty_body")
    tools = rpc(2, "tools/list", {}).get("tools")
    require(isinstance(tools, list) and len(tools) == 3
            and all(isinstance(tool, dict) for tool in tools), "tools_shape")
    require({tool.get("name") for tool in tools} == {"search_referrals", "get_company", "how_it_works"}, "tool_names")
    for tool in tools:
        annotation = tool.get("annotations")
        require(isinstance(annotation, dict) and annotation.get("readOnlyHint") is True
                and annotation.get("destructiveHint") is False, "readonly_annotations")
    print("PASS tools_list HTTP=200 exact_three_readonly_nondestructive")
    result = rpc(3, "tools/call", {"name": "how_it_works", "arguments": {}})
    content = result.get("content")
    require(result.get("isError", False) is False and isinstance(content, list) and len(content) == 1
            and isinstance(content[0], dict) and content[0].get("type") == "text"
            and isinstance(content[0].get("text"), str), "tool_content")
    facts = json.loads(content[0]["text"])
    require(isinstance(facts, dict), "guidance_json")
    require(facts.get("guarantees") == "No referral or interview is guaranteed.", "no_guarantee")
    require(facts.get("privacy") == "Your name and resume stay hidden until an employee accepts.", "privacy_boundary")
    boundary = facts.get("assistants")
    require(isinstance(boundary, str) and "This public server only reads." in boundary
            and "person's own signed-in account" in boundary
            and "A public agent API for acting is not open yet." in boundary, "private_account_boundary")
    print("PASS how_it_works HTTP=200 json_no_guarantee_private_boundary")
    headers, _ = fetch(expected=405)
    require(headers.get("Allow", "").strip() == "POST", "get_allow_post")
    print("PASS get HTTP=405 Allow=POST")
except Stop as exc:
    print("FAIL " + str(exc), file=sys.stderr)
    sys.exit(1)
except (error.URLError, OSError, ValueError, TypeError, KeyError, AttributeError):
    print("FAIL transport_or_response_contract", file=sys.stderr)
    sys.exit(1)
PY
```

## Evidence and founder publication checklist

### Dated live verification, 2026-12-18

Read-only checks by `new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 7c02` on branch `agent/queue/growth-assistant-listings` (build-ahead preparation only; no submission or founder action):

- `GET https://skipwait.me/api/health` answered HTTP 200 with `commitSha` `8bd500659e3abbf7b5028f2a39c9ed2fda1e4c4f` and `schemaReconcileState: "ready"`.
- `GET https://skipwait.me/llms.txt` answered HTTP 200; its public MCP line names `POST https://skipwait.me/api/mcp/public` with `search_referrals`, `get_company` and `how_it_works`.
- The POSIX Python smoke with `User-Agent: skipwait-listing-smoke/1.0.0` passed all five printed checks: `initialize HTTP=200 protocol_server_info`, `initialized_notification HTTP=202 empty_body`, `tools_list HTTP=200 exact_three_readonly_nondestructive`, `how_it_works HTTP=200 json_no_guarantee_private_boundary`, `get HTTP=405 Allow=POST`. Before adding the header, the same script failed on the first request with Cloudflare `403 Error 1010` because it used the default `Python-urllib` signature; the standalone `curl` initialize returned HTTP 200. The smoke snippet above now sends the explicit header.
- The official `$schema` URL returned HTTP 200 (22,090 bytes); the descriptor above carries every required `ServerDetail` field (`name`, `description`, `version`), matches the `name` pattern, uses only known properties, has a 91-character description, and its `repository` (`url`, `source: "github"`) and `remotes` entry (`type: "streamable-http"`, `url`) satisfy their definitions' required fields.
- `GET https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.ayodhyamohanthy%2Fskipwait-public` returned HTTP 200 with `{"servers":[],"metadata":{"count":0}}`: the name is not currently registered. This is an observation, not a reservation or ownership claim.
- Focused suites `server/publicMcp.test.ts` and `server/mcpRoutes.test.ts` passed 40/40 tests (`pnpm vitest run`).

No account, install, login, submission, approval, capture or metric exists from these checks. Directory routes, moderator review and publication states remain for the founder checklist below.

Source claims above were checked against `server/publicMcp.ts`, `server/mcpServer.ts` and `client/public/llms.txt` at `ef073feac`. The dated live checks above verify the deployed endpoint contract and official-schema shape; they are not Registry acceptance. No Registry acceptance, directory submission, screenshot, growth result or signed-in/device journey is verified here.

- [ ] Obtain a per-item founder yes before any install/login, account registration, reserved public statement or actual submission/publication in his name. Use public/free routes only; stop on any paid prompt, boost or credit spend.
- [ ] Recheck the current official routes and notices; verify exact Registry name, version and remote, official-schema validity, and a successful dated public smoke. Do not treat source agreement as deployment proof.
- [ ] Founder performs the actual approved Registry publication; use Glama's verified hosted route or observed Registry sync. Smithery awaits a verified route; PulseMCP remains paused. Do not claim either action was completed.
- [ ] Save the resulting public listing URL, approval/pending/rejected state and observation date. Record an actual public capture only if a future form requires one; never invent an initial-field screenshot requirement.
- [ ] Leave playbook item 10 unchecked until publication evidence and a dated metric exist. Weekly public MCP calls baseline: **unmeasured**; uplift: **unmeasured**, not zero. No analytics implementation belongs to this docs row; no growth/acceptance claim follows from this artifact.
