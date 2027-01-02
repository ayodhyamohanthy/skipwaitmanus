// D-443: /llms.txt tells AI agents what skipwait.me is. It must stay true and public-only:
// no prices (the owner states live prices, D-434), no private surfaces, no employer named.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_ERROR_CODE, AGENT_ROUTE_ERROR_CODES } from "../shared/seekerAgents";

const text = readFileSync(path.join(__dirname, "..", "client/public/llms.txt"), "utf8");
// D-1367: /llms-full.txt is the long companion file served at the site root; it states the same live truth.
const fullText = readFileSync(path.join(__dirname, "..", "client/public/llms-full.txt"), "utf8");
const robots = readFileSync(path.join(__dirname, "..", "client/public/robots.txt"), "utf8");
const links = Array.from(text.matchAll(/\]\((https:\/\/skipwait\.me[^)]*)\)/g), match => new URL(match[1]).pathname);

describe("agent pitch-card documentation (D-49000)", () => {
  it.each([["llms.txt", text], ["llms-full.txt", fullText]])("documents the owned read and its limits in %s", (_name, body) => {
    const acting = body.split("\n").find(line => line.includes("Acting for a person"));
    expect(acting).toContain("reading that person's own pitch-card prefill through the grant surface");
    const routes = body.split("\n").find(line => line.includes("authenticated REST surface"));
    expect(routes?.split("). Each request")[0]).toContain("/pitch-card");
    const rule = body.split("\n").find(line => line.startsWith("- Pitch-card prefill (D-49000):"));
    expect(rule).toBeDefined();
    for (const detail of ["GET /api/agent/v1/pitch-card", "any live grant", "read-only", "grant owner's own", "skills, current company, target roles and location", "same shaped prefill", "card stays on the device", "60 calls", "404", "503", "outcome only"]) {
      expect(rule).toContain(detail);
    }
  });
});

// D-443 (2), AGENT-CODE: the agent API error envelope, its stable codes and Retry-After on 429.
describe("agent error code documentation (D-443 (2), AGENT-CODE)", () => {
  it.each([["llms.txt", text], ["llms-full.txt", fullText]])("documents the { code, error } envelope, every stable code and Retry-After on 429 in %s", (_name, body) => {
    const line = body.split("\n").find(entry => entry.startsWith("- Agent API errors (D-443 (2), AGENT-CODE):"));
    expect(line).toBeDefined();
    if (!line) return;
    expect(line).toContain('{ "code": "bad_key", "error": "This agent key is not valid" }');
    expect(line).toContain("Retry-After");
    expect(line).toContain("never on the English sentence");
    expect(line).toContain("`bad_key`");
    expect(line).toContain("`unknown_key`");
    expect(line).toContain("`rate_limited`");
    const stable = new Set<string>([...Object.values(AGENT_ERROR_CODE), ...AGENT_ROUTE_ERROR_CODES]);
    for (const code of stable) expect(line, code).toContain(`\`${code}\``);
  });
});

// This single-group source uses prefix rules and $ for an exact request target.
function crawlerMayRead(target: string): boolean {
  const matches = Array.from(robots.matchAll(/^(Allow|Disallow):\s*(\S+)/gm)).flatMap(match => {
    const pattern = match[2] ?? "";
    const exact = pattern.endsWith("$");
    const prefix = exact ? pattern.slice(0, -1) : pattern;
    if (exact ? target !== prefix : !target.startsWith(prefix)) return [];
    return [{ allow: match[1] === "Allow", specificity: prefix.length }];
  });
  const longest = Math.max(0, ...matches.map(rule => rule.specificity));
  return matches.length === 0 || matches.some(rule => rule.allow && rule.specificity === longest);
}

describe("llms.txt (D-443)", () => {
  it("follows the llms.txt shape: one H1 title and a blockquote summary", () => {
    expect(text.startsWith("# skipwait.me\n")).toBe(true);
    expect(text).toMatch(/\n> .+/);
  });

  it("states no price or currency amount and points to the pricing page instead", () => {
    expect(text).not.toMatch(/(₹|Rs\.?\s?\d|\$\s?\d|USD|INR)/i);
    // D-160000: a monthly free-referral count is a plan fact, stated only with production's card condition.
    for (const line of text.split("\n").filter(entry => /\d+\s*(free )?referrals? (a|per|every) month/i.test(entry))) {
      expect(line).toContain("no card");
      expect(line).toContain("no carry-forward");
    }
    expect(links).toContain("/pricing");
  });

  it("links only public pages, never a surface robots.txt keeps private", () => {
    const privatePrefixes = Array.from(robots.matchAll(/^Disallow:\s*(\S+)/gm), match => match[1]);
    expect(links.length).toBeGreaterThan(5);
    for (const link of links) for (const prefix of privatePrefixes) expect(link.startsWith(prefix)).toBe(false);
  });

  it("links the public developers and account-deletion pages in both agent briefs (D-48000)", () => {
    for (const brief of [text, fullText]) {
      expect(brief).toContain("- [Developers](https://skipwait.me/developers): connect an AI assistant with MCP or build with the skipwait.me API; personal tokens, your approval on every request, same rules and costs as people");
      expect(brief).toContain("- [Delete your account](https://skipwait.me/account-deletion): delete your SkipWait account and its data yourself from Settings; what is deleted, what is kept, and where to get help if you cannot sign in");
    }
  });

  it("never claims a guaranteed or bought referral, and says an assistant acts only under the person's own live grant", () => {
    expect(text).toContain("No referral or interview is guaranteed.");
    expect(text).toContain("only under that person's own live grant");
    expect(text).not.toMatch(/guaranteed referral|buy a referral|paid referral/i);
  });

  it("robots.txt opens only the public read endpoints to agents and keeps the rest of /api private (D-443)", () => {
    const allows = Array.from(robots.matchAll(/^Allow:\s*(\S+)/gm), match => match[1]);
    expect(allows.filter(path => path.startsWith("/api/")).sort()).toEqual([
      "/api/careers-site$",
      "/api/careers-site?",
      "/api/chargebee/banded/offer$",
      "/api/companies",
      "/api/company-bonuses",
      "/api/company-demand",
      "/api/company-seo/directory/",
      "/api/company-seo/publications$",
      "/api/company-seo/publications?",
      "/api/company-seo/worldwide/",
      "/api/discovered-companies/jobs$",
      "/api/drives$",
      "/api/giving-card/link/",
      "/api/giving-card/profile/",
      "/api/giving-card/vanity/",
      "/api/jobs",
      "/api/landing/wordmarks$",
      "/api/locations$",
      "/api/locations/default$",
      "/api/locations/near$",
      "/api/locations?",
      "/api/mcp/public$",
      "/api/opportunities$",
      "/api/public-proof$",
      "/api/referral-impact$",
      "/api/safety-report-reasons$",
      "/api/search",
      "/api/wall/job-markers$",
      "/api/wall/job-markers?",
    ]);
    expect(robots).toMatch(/^Disallow: \/api\/$/m);
    for (const path of ["/api/admin", "/api/auth", "/api/company-referrals", "/api/credits", "/api/agent", "/api/documents"]) {
      expect(allows.filter(allow => allow.startsWith("/api/")).some(allow => path.startsWith(allow))).toBe(false);
    }
  });

  it("documents the live OAuth/MCP acting surface truthfully under the person's approval (D-178, D-444)", () => {
    expect(text).not.toContain("A public agent API for acting is not open yet");
    const line = text.split("\n").find(entry => entry.includes("POST https://skipwait.me/api/mcp") && entry.includes("propose_ask"));
    expect(line).toBeDefined();
    expect(line).toContain("nothing is sent or spent until the person approves it");
    expect(line).toContain("auto-send within that grant's limits");
    expect(line).toContain("never acts as a referrer");
    for (const body of [text, fullText]) {
      const mcpLine = body.split("\n").find(entry => entry.includes("POST https://skipwait.me/api/mcp") && entry.includes("propose_ask"));
      expect(mcpLine).toBeDefined();
      for (const tool of ["search_jobs", "list_my_requests", "list_my_alerts", "list_my_resumes", "get_my_allowance", "get_my_profile", "list_my_notifications", "list_my_job_alerts", "list_my_saved_roles", "propose_ask"]) {
        expect(mcpLine).toContain(`\`${tool}\``);
      }
      expect(mcpLine).toContain("same data the member's own pages show");
      expect(mcpLine).toContain("never another person's data");
    }
    expect(text).toContain("only under that person's own live grant");
    expect(text).not.toContain("only inside that person's own signed-in account");
  });

  it("states the founder-locked referrer sign-in rule and the real grant scope names (D-780)", () => {
    const referrer = text.split("\n").find(entry => entry.includes('Employees ("referrers")'));
    expect(referrer).toBeDefined();
    expect(referrer).toContain("sign in only with their work email");
    expect(referrer).toContain("one-time code");
    expect(referrer).toContain("one-click sign-in link");
    expect(referrer).toContain("work-email passkey");
    expect(referrer).toContain("work-email password set after the first sign-in");
    expect(referrer).toContain("never a personal email or a social login");
    expect(referrer).toContain("Referring is free");
    expect(text).not.toContain("sign in only with a one-time code sent to their work email");
    const grant = text.split("\n").find(entry => entry.includes("A grant has scopes"));
    expect(grant).toBeDefined();
    expect(grant).toContain("`lookup`, `draft` and `send`");
    expect(grant).toContain("OAuth-connected assistant starts with `lookup` and `draft`");
    expect(grant).toContain("personal grant key created under `/agents` can include `send`");
    expect(grant).toContain("expiry (7 days by default, 30 at most)");
    expect(grant).toContain("call caps and per-grant limits");
    expect(text).not.toContain("read, draft and send");
  });

  it("documents the agent withdraw route on the grant REST surface and the corrected acting sentence (D-443, D-620)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("only under that person's own live grant");
    expect(acting).toContain("sending and withdrawing referral requests, reading and replying in their accepted referral conversations, and reading and answering their \"Interested in you\" inbox through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/withdraw"));
    expect(line).toBeDefined();
    expect(line).toContain("`/requests/<id>/withdraw`");
    expect(line).toContain("needs the `send` scope");
    expect(line).toContain("same rules as the person's own withdraw");
  });

  it("documents the agent reconfirm and clarification routes and the truthful acting sentence (D-443, D-627)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("only under that person's own live grant");
    expect(acting).toContain("pause or revoke it under /agents");
    expect(acting).toContain("sending and withdrawing referral requests, reading and replying in their accepted referral conversations, and reading and answering their \"Interested in you\" inbox through the grant surface");
    expect(acting).toContain("confirming a held request and reading, asking or answering its one anonymous pre-accept question on the same rules as the person");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/reconfirm"));
    expect(line).toBeDefined();
    expect(line).toContain("`/requests/<id>/reconfirm`");
    expect(line).toContain("`/requests/<id>/pre-accept-question`");
    expect(line).toContain("`/requests/<id>/pre-accept-question/reply`");
    expect(line).toContain("needs the `send` scope");
    expect(line).toContain("claim window is open");
    expect(line).toContain("The pre-accept question ask route covers");
    expect(line).not.toContain("An agent never asks a pre-accept question");
    expect(line).toContain("awaitingReconfirm");
  });

  it("documents the agent pre-accept question ask route and the truthful read rule in both briefs (D-443, AGENT-ACT-pre-accept-question-ask)", () => {
    for (const [name, body] of [["llms.txt", text], ["llms-full.txt", fullText]] as const) {
      expect(body, name).not.toContain("An agent never asks a pre-accept question");
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting, name).toBeDefined();
      expect(acting, name).toContain("confirming a held request and reading, asking or answering its one anonymous pre-accept question on the same rules as the person");
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/reconfirm"));
      expect(line, name).toBeDefined();
      expect(line, name).toContain("`/requests/<id>/pre-accept-question`");
      expect(line, name).toContain("The pre-accept question ask route covers `POST /api/agent/v1/requests/<id>/pre-accept-question`");
      expect(line, name).toContain("a live grant for the claiming verified referrer asks the one anonymous question while the claim window is open");
      expect(line, name).toContain("needs the `send` scope and a verified work email");
      expect(line, name).toContain("reads the same exchange or the `can_ask` state (with the current `claimEventId` and `replyDeadlineAt`)");
      expect(line, name).toContain("unverified grant owner or a non-claimant keeps the closed `unavailable` state");
      expect(line, name).toContain("same one-question, one-reply, deadline, anonymity and idempotent replay rules as the person's panel");
      expect(line, name).toContain("the audit log records only the outcome and the request id, never the question text");
    }
  });

  it("documents the agent interests routes on the grant REST surface and their scope and auto-send rules (D-443, D-629)", () => {
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/interests/<ref>/decision"));
    expect(line).toBeDefined();
    expect(line).toContain("`/interests`");
    expect(line).toContain("`/interests/<ref>/quote`");
    expect(line).toContain("`/interests/<ref>/decision`");
    expect(line).toContain("same \"Interested in you\" inbox and banded quote");
    expect(line).toContain("any live grant may read the inbox and quote its own open interests");
    expect(line).toContain("answering an interest needs the `send` scope");
    expect(line).toContain("accepting one also needs the grant's auto-send opt-in and stays inside its limits");
  });

  it("documents the agent conversation routes on the grant REST surface and their scope, idempotency and limits (D-443, D-634)", () => {
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("GET /api/agent/v1/requests/<id>/conversation"));
    expect(line).toBeDefined();
    expect(line).toContain("`/requests/<id>/conversation`");
    expect(line).toContain("POST /api/agent/v1/requests/<id>/conversation");
    expect(line).toContain("isMine relative to the grant owner");
    expect(line).toContain("progressStatus and referenceId");
    expect(line).toContain("any live grant may read it");
    expect(line).toContain("needs the `send` scope and an `Idempotency-Key` header");
    expect(line).toContain("replays the same message instead of sending twice");
    expect(line).toContain("3,000-character, 30-per-hour and block rules");
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toContain("reading and replying in their accepted referral conversations");
  });

  it("documents the agent job-alert routes on the grant REST surface and the truthful acting sentence (D-443, D-640)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("saving and managing that person's own job-search alerts");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/job-alerts/<id>"));
    expect(line).toBeDefined();
    expect(line).toContain("`/job-alerts`");
    expect(line).toContain("`/job-alerts/<id>`");
    expect(line).toContain("same saved-search fields and `idempotencyKey`");
    expect(line).toContain("duplicate and saved-search cap rules");
    expect(line).toContain("at most one email a day");
    expect(line).toContain("any live grant may list the grant owner's own alerts");
    expect(line).toContain("saving, pausing/resuming or removing one needs the `draft` scope");
  });

  it("documents the agent company-alert routes on the grant REST surface and the truthful acting sentence (D-443, D-734)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("adding, pausing and removing that person's own watched-company alerts through the grant surface");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/company-alerts/<id>"));
    expect(line).toBeDefined();
    expect(line).toContain("`/company-alerts`");
    expect(line).toContain("`/company-alerts/<id>`");
    expect(line).toContain("The company-alert routes cover the person's own watched-company alerts");
    expect(line).toContain("any live grant may list the grant owner's own watched-company alerts (`GET /api/agent/v1/company-alerts`)");
    expect(line).toContain("needs the `draft` scope");
    expect(line).toContain("same domain validation, plan cap, duplicate and ownership rules as the person's own `/api/seeker-alerts` routes");
    expect(line).toContain("notifies each unpaused watcher once");
  });

  it("documents the agent saved-roles routes on the grant REST surface and the truthful acting sentence (D-443, D-836)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("listing, saving and unsaving that person's own saved roles through the grant surface");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/saved-roles/<id>"));
    expect(line).toBeDefined();
    expect(line).toContain("`/saved-roles`");
    expect(line).toContain("`/saved-roles/<id>`");
    expect(line).toContain("same job-availability and idempotency rules as the person's own Save button");
    expect(line).toContain("any live grant may list the grant owner's own saved roles");
    expect(line).toContain("saving or unsaving one (`PUT` or `DELETE /api/agent/v1/saved-roles/<id>`) needs the `draft` scope");
  });

  it("documents the agent progress route on the grant REST surface and its scope and milestone rules (D-443, D-635)", () => {
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/progress"));
    expect(line).toBeDefined();
    expect(line).toContain("`/requests/<id>/progress`");
    expect(line).toContain("The progress route needs the `send` scope and records the same milestone order and idempotency as the person's own conversation");
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("only under that person's own live grant");
    expect(acting).toContain("never acts as a referrer");
  });

  it("documents the agent outcomes routes on the grant REST surface and the corrected acting sentence (D-443, AGENT-ACT-outcomes)", () => {
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/outcomes"));
    expect(line).toBeDefined();
    expect(line).toContain("`/requests/<id>/outcomes`");
    expect(line).toContain("The outcomes routes read the grant owner's own outcome state (any live grant) and report their own private outcome (needs the `send` scope) on the same operation and revision rules as the person's own outcome routes");
    expect(line).toContain("sharing an outcome with the referrer or company counts stays in the person's own signed-in session");
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("only under that person's own live grant");
    expect(acting).toContain("reporting their own private referral outcome through the grant surface");
    expect(acting).toContain("never acts as a referrer");
  });

  it("documents the agent confirm-referred route on the grant REST surface and the corrected acting sentence (D-443, D-630)", () => {
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/confirm-referred"));
    expect(line).toBeDefined();
    expect(line).toContain("`/requests/<id>/confirm-referred`");
    expect(line).toContain("the confirm-referred route needs the `send` scope and follows the same rules as the person's own confirm");
    expect(line).toContain("moves it to `intro_made` and stops the 5-day Referred clock");
    expect(line).toContain("an idempotent retry reports a replay without a second event");
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("only under that person's own live grant");
    expect(acting).toContain("confirming the referral email on that person's accepted request");
    expect(acting).toContain("never acts as a referrer");
  });

  it("documents the agent referrer step-back route on the grant REST surface and the acting sentence (D-443, D-2700000)", () => {
    for (const [name, body] of [["llms.txt", text], ["llms-full.txt", fullText]] as const) {
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/step-back"));
      expect(line, name).toBeDefined();
      expect(line, name).toContain("`/requests/<id>/step-back`");
      expect(line, name).toContain("The referrer step-back route covers `POST /api/agent/v1/requests/<id>/step-back`");
      expect(line, name).toContain("it needs the `send` scope and follows the same rules as the person's own Step back");
      expect(line, name).toContain("an already-reopened request returns `steppedBack: false` and `reason: null` with no second transition or notice");
      expect(line, name).toContain("the audit log records only the outcome and the request id, never the company domain, seeker, role or note");
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting, name).toBeDefined();
      expect(acting, name).toContain("only under that person's own live grant");
      expect(acting, name).toContain("never acts as a referrer");
    }
  });

  it("documents the agent share-link routes on the grant REST surface and their scope and rules (D-443, D-725)", () => {
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/share-link"));
    expect(line).toBeDefined();
    expect(line).toContain("`/requests/<id>/share-link/preview`");
    expect(line).toContain("`/requests/<id>/share-link`");
    expect(line).toContain("`/requests/<id>/share-link/revoke`");
    expect(line).toContain("any live grant may preview and read the owner metadata");
    expect(line).toContain("creating or revoking the link needs the `send` scope");
    expect(line).toContain("same eligibility, weekly cap, idempotency and revocation rules as the person's own share link");
    expect(line).toContain("public link shows only the company and role");
    expect(line).toContain("never the seeker's name, resume or note");
  });

  it("documents the agent shared-request resolve route on the grant REST surface and its scope and rules (D-443, D-17000000)", () => {
    for (const [name, body] of [["llms.txt", text], ["llms-full.txt", fullText]] as const) {
      const routeLine = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` ("));
      expect(routeLine, name).toBeDefined();
      expect(routeLine, name).toContain("`/request-shares/resolve`");
      expect(routeLine, name).toContain("POST /api/agent/v1/request-shares/resolve");
      expect(routeLine, name).toContain("The shared-request resolve route covers");
      expect(routeLine, name).toContain("any live grant may call it and a verified work email is required");
      expect(routeLine, name).toContain("the token travels only in the strict `{ token }` JSON body and never in a URL, log or audit");
      expect(routeLine, name).toContain("the audit log records only the outcome, never the token, a hash, share id, request id, company, seeker id or state");
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting, name).toBeDefined();
      expect(acting, name).toContain("checking a shared waiting request link the person received (`/request-share/:token`) through the grant surface");
      expect(acting, name).toContain("the same live-link, digest, verified-employee, block, pass and first-look eligibility rules and the same `review`/`waiting`/`awaiting_reconfirm`/`held`/`not_available` answers the `/request-share/:token` page uses");
    }
  });

  it("documents the agent share-card routes on the grant REST surface and their scope and rules (D-443, D-1250)", () => {
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/share-card"));
    expect(line).toBeDefined();
    expect(line).toContain("`/requests/<id>/share-card`");
    expect(line).toContain("GET /api/agent/v1/requests/<id>/share-card");
    expect(line).toContain("POST /api/agent/v1/requests/<id>/share-card");
    expect(line).toContain("DELETE /api/agent/v1/requests/<id>/share-card");
    expect(line).toContain("any live grant may read the seeker's own share-card state (`{ active, shareUrl }`)");
    expect(line).toContain("creating or revoking the link needs the `send` scope");
    expect(line).toContain("the link shows only the company and that the request was accepted, never the seeker's name, resume, note or the referrer");
    expect(line).toContain("turning it off makes the link private at once");
  });

  it("documents the agent block routes on the grant REST surface and the truthful acting sentence (D-443, D-722)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("only under that person's own live grant");
    expect(acting).toContain("listing, adding and removing their blocks under their own grant");
    expect(acting).toContain("Safety reports are available through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/blocks/<id>"));
    expect(line).toBeDefined();
    expect(line).toContain("`/blocks`");
    expect(line).toContain("`/blocks/<id>`");
    expect(line).toContain("any live grant may list the grant owner's own blocks");
    expect(line).toContain("never a member id");
    expect(line).toContain("repeated block reports `created: false`");
    expect(line).toContain("needs the `send` scope and the grant owner's own block id");
    expect(line).toContain("hides both people everywhere");
    expect(line).toContain("Safety reports are available through the grant surface");
  });

  it("documents the agent safety-report routes on the grant REST surface and the truthful acting sentence (D-443, D-1058)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("Safety reports are available through the grant surface");
    expect(acting).toContain("a live grant may read the person's own reports");
    expect(acting).toContain("filing one needs the `send` scope");
    expect(acting).not.toContain("Safety reports stay in the person's own signed-in session");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/safety-reports"));
    expect(line).toBeDefined();
    expect(line).toContain("`/safety-reports`");
    expect(line).toContain("`GET /api/agent/v1/safety-reports`");
    expect(line).toContain("`POST /api/agent/v1/safety-reports`");
    expect(line).toContain("any live grant may read the grant owner's own safety reports");
    expect(line).toContain("filing one (`POST /api/agent/v1/safety-reports`) needs the `send` scope");
    expect(line).toContain("the owner's own `{ reports }`");
    expect(line).toContain("the same five fields the person's own list answers");
    expect(line).toContain("newest first");
    expect(line).toContain("never details, reporter id or admin notes");
    expect(line).toContain("one of the six public reasons from `GET /api/safety-report-reasons`");
    expect(line).toContain("optional `details` up to 2,000 characters");
    expect(line).toContain("the person's own referral conversation");
    expect(line).toContain("`reportedUserId` of another account");
    expect(line).toContain("`messageId` of a message in the person's own direct-message conversation");
    expect(line).toContain("answers `201 { report: { id, reference, urgent } }`");
    expect(line).toContain("the person's own validation and 20-a-day cap");
    expect(line).toContain("A retry files a second report");
    expect(line).toContain("the other person is never told who reported them");
    expect(line).toContain("Admin review stays in an administrator's own signed-in session");
    expect(line).not.toContain("safety reports stay in the person's own signed-in session");
  });

  it("documents the agent referral-call routes, the no-show rule and the truthful acting sentence (D-443, D-1318)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("A live grant may also list the person's own referral calls");
    expect(acting).toContain("with the `send` scope an assistant can propose a call, confirm or decline the other side's proposal, mark that person's own attendance and file a no-show report for that person's own referral calls through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/calls"));
    expect(line).toBeDefined();
    expect(line).toContain("`/requests/<id>/calls`");
    expect(line).toContain("`/referral-calls/<id>/respond`");
    expect(line).toContain("`/referral-calls/<id>/attendance`");
    expect(line).toContain("`/safety-reports/no-show`");
    expect(line).toContain("a call is a fact only when the other side confirms it");
    expect(line).toContain("after its start time plus 15 minutes and within 14 days");
    expect(line).toContain("filing suspends the reported account while it is checked and can ban it permanently if the report holds");
    expect(line).toContain("`GET /api/agent/v1/requests/<id>/calls` returns the grant owner's own calls");
    expect(line).toContain("never a user id, name or email");
    expect(line).toContain("`POST /api/agent/v1/requests/<id>/calls` needs the `send` scope");
    expect(line).toContain("a retried proposal of the same time and length returns the existing call (`replayed: true`) instead of adding a second");
    expect(line).toContain("`POST /api/agent/v1/referral-calls/<id>/respond` needs the `send` scope");
    expect(line).toContain("`POST /api/agent/v1/referral-calls/<id>/attendance` needs the `send` scope");
    expect(line).toContain("`POST /api/agent/v1/safety-reports/no-show` needs the `send` scope");
    expect(line).toContain("answers `201 { reportId, reference, suspended }`");
    expect(line).toContain("a repeat report by the same person answering 409");
    expect(line).toContain("An agent never acts as the referrer on any call route and never files a report for the other side");
  });

  it("documents the agent talent-hides routes on the grant REST surface and the truthful acting sentence (D-443, D-930)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("only under that person's own live grant");
    expect(acting).toContain("listing, adding and removing that person's own hidden companies through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/talent-hides/<id>"));
    expect(line).toBeDefined();
    expect(line).toContain("`/talent-hides`");
    expect(line).toContain("`/talent-hides/<id>`");
    expect(line).toContain("any live grant may list the grant owner's own hidden companies");
    expect(line).toContain("adding or removing one needs the `send` scope");
    expect(line).toContain("same directory-resolution, duplicate and ownership rules as Settings → Privacy");
    expect(line).toContain("consent changes only through the talent-consent routes");
    expect(line).toContain("never the hidden company's name or domain");
    expect(line).toContain("`/talent-consent`");
    expect(line).toContain("`/talent-consent/access-history`");
    expect(line).toContain("`/talent-consent/grant`");
    expect(line).toContain("`/talent-consent/revoke`");
    expect(line).toContain("`/talent-consent/revoke-employer`");
    expect(line).toContain("any live grant may read it");
    expect(line).toContain("grant, revoke and revoke-employer need the `send` scope");
    expect(line).toContain('record `source: "agent"` on the grant');
    expect(line).toContain("follow the same policy-version, field, active-job-seeker-profile and immediate-revoke rules as Settings → Privacy");
    expect(line).toContain("record only counts and flags in the audit — never a field value, employer name, employer id, policy text or reason text");
  });

  it("documents the agent notification routes on the grant REST surface and the truthful acting sentence (D-443, D-878)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("only under that person's own live grant");
    expect(acting).toContain("reading and marking read that person's own private updates through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/notifications/<id>/read"));
    expect(line).toBeDefined();
    expect(line).toContain("`/notifications`");
    expect(line).toContain("`/notifications/<id>/read`");
    expect(line).toContain("any live grant");
    expect(line).toContain("newest first");
    expect(line).toContain("the same whitelist and rows the person's own `/api/notifications` returns");
    expect(line).toContain("needs the `draft` scope");
    expect(line).toContain("answers `200 { success: true }`");
    expect(line).toContain("never reports whether another user's notification exists");
    expect(line).toContain("never a title or body");
  });

  it("documents the live public location lookup and its explicit failure responses (D-443, D-628)", () => {
    const locationRead = text.split("\n").find(line => line.includes("GET /api/locations?q="));
    expect(locationRead).toBeDefined();
    expect(locationRead).toContain("is live, public, read-only and `no-store`");
    expect(locationRead).toContain("at most 10");
    expect(locationRead).toContain("{ id, kind, label }");
    expect(locationRead).toContain("Remote in");
    expect(locationRead).toContain("No coordinates or private records");
    expect(locationRead).toContain("60 calls per client per minute");
    expect(locationRead).toContain("400");
    expect(locationRead).toContain("429 with `Retry-After`");
    expect(locationRead).toContain("503 rather than an empty success");
    expect(locationRead).toContain("editable free text");
    expect(locationRead).toContain("200");
    for (const stale of ["under construction", "planned endpoint", "release availability", "check availability"]) {
      expect((locationRead ?? "").toLowerCase()).not.toContain(stale);
    }
  });

  it("documents the public company outcomes read and its truthful limits (D-426, OUTCOME-tracking)", () => {
    const line = text.split("\n").find(entry => entry.startsWith("- Referral outcomes") && entry.includes("GET /api/companies/<slug>/outcomes"));
    expect(line).toBeDefined();
    expect(line).toContain("public, read-only");
    expect(line).toContain("no-store");
    expect(line).toContain("at least three distinct people and three accepted referrers");
    expect(line).toContain("no_news");
    expect(line).toContain("not employer-verified");
    expect(line).toContain("404 `not_available`");
    expect(line).toContain("429 with `Retry-After`");
    expect(line).toContain("503 `temporarily_unavailable`");
    expect(line).toContain("60 calls per client per minute");
    expect(crawlerMayRead("/api/companies/example-works/outcomes")).toBe(true);
  });

  it("documents the public similar-companies read and its truthful limits (D-456, D-538)", () => {
    const line = text.split("\n").find(entry => entry.includes("GET /api/companies/<slug>/similar"));
    expect(line).toBeDefined();
    expect(line).toContain("public, read-only");
    expect(line).toContain("no-store");
    expect(line).toContain("at most three");
    expect(line).toContain("No employee records");
    expect(line).toContain("429 with `Retry-After`");
    expect(line).toContain("60 calls per client per minute");
    expect(crawlerMayRead("/api/companies/example-works/similar?q=Engineer")).toBe(true);
  });

  it("documents the company reply signal read and its truthful limits (D-556)", () => {
    const line = text.split("\n").find(entry => entry.includes("GET /api/companies/<slug>/reply-signal"));
    expect(line).toBeDefined();
    expect(line).toContain("public, read-only");
    expect(line).toContain("at least three decisions");
    expect(line).toContain("no referrer, name, rank or exact duration");
    expect(crawlerMayRead("/api/companies/example-works/reply-signal")).toBe(true);
  });

  // AGENT-READ-demand-list (D-443, D-086): the public demand reads and the plain-HTML demand list are documented.
  it("documents the public company-demand reads and the plain-HTML demand list (D-443, D-086)", () => {
    const line = text.split("\n").find(entry => entry.includes("GET /api/company-demand") && entry.includes("GET /api/company-demand/<slug>"));
    expect(line).toBeDefined();
    expect(line).toContain("public, read-only");
    expect(line).toContain("public, max-age=300");
    expect(line).toContain("three or more");
    expect(line).toContain("few");
    expect(line).toContain("zero");
    expect(line).toContain("404");
    expect(line).toContain("60 calls per client per minute");
    expect(line).toContain("429 with `Retry-After`");
    expect(line).toContain("plain HTML");
    expect(line).toContain("/explore");
    expect(crawlerMayRead("/api/company-demand")).toBe(true);
    expect(crawlerMayRead("/api/company-demand/sigmoid")).toBe(true);
  });

  // AGENT-READ-company-bonus (D-443, D-374): the public company-bonus reads and the plain-HTML fact are documented.
  it("documents the public company-bonus reads and the plain-HTML bonus fact (D-443, D-374)", () => {
    const line = text.split("\n").find(entry => entry.includes("GET /api/company-bonuses") && entry.includes("GET /api/company-bonuses/<slug>"));
    expect(line).toBeDefined();
    expect(line).toContain("public, read-only");
    expect(line).toContain("public, max-age=300");
    expect(line).toContain("404");
    expect(line).toContain("plain HTML");
    expect(line).toContain("referral-programme fact");
    expect(crawlerMayRead("/api/company-bonuses")).toBe(true);
    expect(crawlerMayRead("/api/company-bonuses/google")).toBe(true);
  });

  it("allows public location reads while keeping query-suffixed near and private API paths blocked", () => {
    for (const target of ["/api/locations", "/api/locations?q=Cambridge", "/api/locations?q=%E6%9D%B1%E4%BA%AC", "/api/locations/default", "/api/locations/near"]) {
      expect(crawlerMayRead(target), target).toBe(true);
    }
    for (const target of ["/api/locations/near?q=Cambridge", "/api/locations-private", "/api/admin/people", "/api/auth/workos/sign-in", "/api/company-referrals", "/api/credits/summary", "/api/agent/v1", "/api/documents/42"]) {
      expect(crawlerMayRead(target), target).toBe(false);
    }
  });

  // AGENT-READ-robots-public-reads (D-443): every public read documented in llms.txt is crawler-readable.
  it("opens every public read documented in llms.txt to crawlers and keeps private /api paths closed", () => {
    for (const target of [
      "/api/search",
      "/api/companies",
      "/api/jobs",
      "/api/company-bonuses",
      "/api/company-demand",
      "/api/discovered-companies/jobs",
      "/api/locations",
      "/api/locations/default",
      "/api/locations/near",
      "/api/opportunities",
      "/api/drives",
      "/api/public-proof",
      "/api/landing/wordmarks",
      "/api/safety-report-reasons",
      "/api/mcp/public",
      "/api/wall/job-markers",
    ]) {
      expect(crawlerMayRead(target), target).toBe(true);
    }
    for (const target of [
      "/api/mcp",
      "/api/agent/v1",
      "/api/company-referrals",
      "/api/credits",
      "/api/safety-reports",
      "/api/privacy/requests",
      "/api/notifications",
      "/api/admin",
      "/api/wall/careers-jobs",
      "/api/wall/job-markers-private",
      "/api/discovered-companies",
      "/api/discovered-companies/jobs/extra",
    ]) {
      expect(crawlerMayRead(target), target).toBe(false);
    }
  });

  // AGENT-READ-wall-job-markers (D-443, D-568): the public batch marker read is documented and crawler-readable.
  it("documents the public wall job-markers read, its limits and response shape in both briefs", () => {
    for (const [name, body] of [["llms.txt", text], ["llms-full.txt", fullText]] as const) {
      const line = body.split("\n").find(entry => entry.includes("GET /api/wall/job-markers"));
      expect(line, name).toBeDefined();
      for (const detail of ["public, read-only", "public, max-age=30", "40", "markers", "url", "opportunityId", "closed or expired", "{ \"markers\": [] }", "500", "/ask?post="]) {
        expect(line, `${name} missing ${detail}`).toContain(detail);
      }
      expect(line, name).toContain("no person");
      expect(line, name).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
    }
    expect(crawlerMayRead("/api/wall/job-markers")).toBe(true);
    expect(crawlerMayRead("/api/wall/job-markers?url=https%3A%2F%2Fexample.test%2Fjob")).toBe(true);
    expect(crawlerMayRead("/api/wall/careers-jobs")).toBe(false);
    expect(crawlerMayRead("/api/wall/job-markers-private")).toBe(false);
  });

  // AGENT-READ-public-reads-remaining (D-443, D-432, D-465): the public careers-site, referral-impact and
  // job-description reads are documented with their live limits and shapes, and crawler-readable.
  it("documents the public careers-site, referral-impact and job-description reads, their limits and shapes in both briefs", () => {
    for (const [name, body] of [["llms.txt", text], ["llms-full.txt", fullText]] as const) {
      const line = body.split("\n").find(entry => entry.includes("GET /api/careers-site?name=<name>&domain=<domain>"));
      expect(line, name).toBeDefined();
      for (const detail of [
        "GET /api/careers-site?name=<name>&domain=<domain>",
        "30 calls per client per minute", "Retry-After", "public, max-age=3600", "public, max-age=300", "private, no-store",
        "careersUrl", "checkedAt", "Invalid company", "500",
        "GET /api/referral-impact", "acceptedReferrals", "public, max-age=120", "503",
        "GET /api/jobs/<id>/description", "60 calls per client per minute", "jobId", "companyName", "sourceUrl", "readAt",
        "expiresAt", "blocks", "available", "unavailable", "reason", "public, max-age=<seconds left of its 15-minute read, at most 900>", "400", "404",
      ]) expect(line, `${name} missing ${detail}`).toContain(detail);
    }
    expect(robots).toMatch(/^Allow: \/api\/careers-site\$$/m);
    expect(robots).toMatch(/^Allow: \/api\/careers-site\?$/m);
    expect(robots).toMatch(/^Allow: \/api\/referral-impact\$$/m);
    expect(crawlerMayRead("/api/careers-site")).toBe(true);
    expect(crawlerMayRead("/api/careers-site?name=Figma&domain=figma.com")).toBe(true);
    expect(crawlerMayRead("/api/referral-impact")).toBe(true);
    expect(crawlerMayRead("/api/jobs/950215/description")).toBe(true);
    expect(crawlerMayRead("/api/careers-site-private")).toBe(false);
    expect(crawlerMayRead("/api/referral-impact/private")).toBe(false);
  });

  // AGENT-READ-discovered-company-jobs (D-443, D-423, D-501): the public worldwide-company jobs read is documented
  // in both briefs and crawler-readable at its exact path only.
  it("documents the worldwide-company jobs read, its filters, limits and states, and allows its exact path in robots.txt", () => {
    expect(robots).toMatch(/^Allow: \/api\/discovered-companies\/jobs\$$/m);
    expect(crawlerMayRead("/api/discovered-companies/jobs")).toBe(true);
    expect(crawlerMayRead("/api/discovered-companies/jobs/extra")).toBe(false);
    expect(crawlerMayRead("/api/discovered-companies")).toBe(false);
    for (const [name, body] of [["llms.txt", text], ["llms-full.txt", fullText]] as const) {
      expect(body, name).toContain("GET /api/discovered-companies/jobs?name=<company>&domain=<domain>");
      expect(body, name).toContain("public, max-age=300");
      expect(body, name).toContain("private, no-store");
      expect(body, name).toContain("30 calls per client per minute");
      expect(body, name).toContain("Retry-After");
      for (const fragment of ["`q`", "`location`", "`workMode`", "`level`", "`function`", "`posted`", "`offset`", "\"listed\"", "\"none\"", "\"degraded\"", "/api/companies/<slug>/jobs"]) {
        expect(body, `${name}: ${fragment}`).toContain(fragment);
      }
    }
  });

  // AGENT-READ-company-seo-public-reads (D-443, D-430, D-537): the three public company SEO reads are documented
  // with their live limits, caches, states and shapes in both briefs and are crawler-readable at their exact paths.
  it("documents the company SEO directory, worldwide and publications reads, their limits and shapes in both briefs", () => {
    for (const [name, body] of [["llms.txt", text], ["llms-full.txt", fullText]] as const) {
      const line = body.split("\n").find(entry => entry.includes("GET /api/company-seo/directory/<slug>"));
      expect(line, name).toBeDefined();
      for (const detail of [
        "GET /api/company-seo/directory/<slug>", "GET /api/company-seo/worldwide/<domain>", "GET /api/company-seo/publications?cursor=",
        "public, read-only", "signed-out", "public, max-age=<at most 60>", "no-store", "\"state\"", "not_found",
        "generatedAt", "validUntil", "digest", "indexable", "canonicalPath", "officialWebsite", "sources", "checkedAt", "truncated", "presence", "demand",
        "308", "Location", "503", "Retry-After: 60", "COMPANY_SEO_ENABLED", "{\"error\":\"Not found\"}",
        "version", "publications", "lastmod", "nextCursor", "400", "{\"error\":\"Invalid cursor\"}",
      ]) expect(line, `${name} missing ${detail}`).toContain(detail);
      expect(line, name).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
    }
    expect(robots).toMatch(/^Allow: \/api\/company-seo\/directory\/$/m);
    expect(robots).toMatch(/^Allow: \/api\/company-seo\/worldwide\/$/m);
    expect(robots).toMatch(/^Allow: \/api\/company-seo\/publications\$$/m);
    expect(robots).toMatch(/^Allow: \/api\/company-seo\/publications\?$/m);
    expect(crawlerMayRead("/api/company-seo/directory/stripe")).toBe(true);
    expect(crawlerMayRead("/api/company-seo/worldwide/stripe.com")).toBe(true);
    expect(crawlerMayRead("/api/company-seo/publications")).toBe(true);
    expect(crawlerMayRead("/api/company-seo/publications?cursor=addepar.com")).toBe(true);
    expect(crawlerMayRead("/api/company-seo/other")).toBe(false);
    expect(crawlerMayRead("/api/company-seo/directory")).toBe(false);
    expect(crawlerMayRead("/api/company-seo/worldwide")).toBe(false);
  });

  // AGENT-READ-card (D-443, D-153, D-557): the opt-in public giving card's three public reads are documented in both
  // briefs with their live shape, no-store cache, 404/503 states and the private /me and /request boundary.
  it("documents the public giving-card reads, their shape, no-store cache, states and private boundary in both briefs", () => {
    for (const [name, body] of [["llms.txt", text], ["llms-full.txt", fullText]] as const) {
      const line = body.split("\n").find(entry => entry.includes("GET /api/giving-card/link/:linkCode"));
      expect(line, name).toBeDefined();
      for (const detail of [
        "GET /api/giving-card/link/:linkCode", "GET /api/giving-card/vanity/:companySlug/:vanityAlias", "GET /api/giving-card/profile/:handle",
        "public, read-only", "signed-out", "no-store",
        "\"card\"", "\"counts\"", "\"referred\"", "\"interviews\"", "\"hired\"", "\"total\"", "\"verified\"", "\"reported\"", "verified + reported = total", "\"asOf\"",
        "off by default", "turned off at any time", "never carries a name, email", "user id", "rank", "sort key", "badge",
        "404", "This giving card is not available.", "503", "The giving card is unavailable right now.", "no dedicated rate limiter",
        "GET /api/giving-card/me", "GET /api/giving-card/request/:requestId", "signed-in and private",
      ]) expect(line, `${name} missing ${detail}`).toContain(detail);
      expect(line, name).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
    }
    expect(robots).toMatch(/^Allow: \/api\/giving-card\/link\/$/m);
    expect(robots).toMatch(/^Allow: \/api\/giving-card\/vanity\/$/m);
    expect(robots).toMatch(/^Allow: \/api\/giving-card\/profile\/$/m);
    expect(crawlerMayRead("/api/giving-card/link/abc")).toBe(true);
    expect(crawlerMayRead("/api/giving-card/vanity/acme/alias")).toBe(true);
    expect(crawlerMayRead("/api/giving-card/profile/asha-r")).toBe(true);
    expect(crawlerMayRead("/api/giving-card/me")).toBe(false);
    expect(crawlerMayRead("/api/giving-card/request/1")).toBe(false);
    expect(crawlerMayRead("/api/giving-card/link")).toBe(false);
    expect(crawlerMayRead("/api/giving-card/profile")).toBe(false);
  });

  // WALL-front (D-568 (3)(d)): the public wall page and its read-only JSON are documented for agents.
  it("documents the public wall page and its read-only JSON", () => {
    expect(links).toContain("/wall");
    const line = text.split("\n").find(entry => entry.includes("Public wall") && entry.includes("GET /api/opportunities"));
    expect(line).toBeDefined();
    expect(line).toContain("GET /api/drives");
    expect(line).toContain("public, read-only");
    expect(line).toContain("no-store");
    expect(line).toContain("404 `not_available`");
    expect(line).toContain("Neither answers a person");
    expect(text).toContain("Referrals offered");
  });

  it("documents the agent profile, setup and work-item routes and the truthful acting sentence (D-443, D-764)", () => {
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/profile/setup") && entry.includes("/work-items/<id>"));
    expect(line).toBeDefined();
    expect(line).toContain("`/profile`");
    expect(line).toContain("`/profile/setup`");
    expect(line).toContain("`/work-items`");
    expect(line).toContain("`/work-items/<id>`");
    expect(line).toContain("any live grant may read the grant owner's own profile, setup answers and work history");
    expect(line).toContain("no account email, password, passkey, session or another user's row");
    expect(line).toContain("changing the profile, saving the setup answers or adding, editing or removing a work item needs the `send` scope");
    expect(line).toContain("answers a 409 when it is reached");
    expect(line).toContain("a work item that is not the grant owner's answers a 404");
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("only under that person's own live grant");
    expect(acting).toContain("reading and updating that person's own profile, setup answers and work history through the grant surface");
    expect(acting).toContain("never acts as a referrer");
  });

  it("documents the agent data-export routes and the truthful acting sentence (D-443, D-774)", () => {
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/data-export/<id>/download"));
    expect(line).toBeDefined();
    expect(line).toContain("`/data-export`");
    expect(line).toContain("`/data-export/<id>/download`");
    expect(line).toContain("returns the grant owner's latest export summary or `null` (any live grant)");
    expect(line).toContain("follows the person's own 24-hour request rule");
    expect(line).toContain("201 created, 200 already requested, 429 with `Retry-After` in cooldown");
    expect(line).toContain("needs the `send` scope and returns the ready ZIP while it is available (7 days)");
    expect(line).toContain("with a 404 when it is expired, not ready or not the grant owner's");
    expect(line).toContain("account deletion stays in the person's own signed-in session");
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("requesting, checking and downloading that person's own data export through the grant surface");
  });

  it("documents the agent resume routes and the truthful acting sentence (D-443, D-846)", () => {
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/resumes"));
    expect(line).toBeDefined();
    expect(line).toContain("`/resumes`");
    expect(line).toContain("`GET /api/agent/v1/resumes` returns the grant owner's own resumes");
    expect(line).toContain("`POST /api/agent/v1/resumes` needs the `send` scope");
    expect(line).toContain("takes the raw file bytes with `Content-Type` one of `application/pdf`");
    expect(line).toContain("`X-Resume-Filename` the URL-encoded file name");
    expect(line).toContain("follows the person's own 10 MB cap, signature and active-content checks");
    expect(line).toContain("answering `201 { resume: { id, fileName, mimeType, fileSize } }`");
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("listing and uploading that person's own resumes through the grant surface");
  });

  it("documents the agent resume clear route and the truthful acting sentence (D-443, D-995)", () => {
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/resumes"));
    expect(line).toBeDefined();
    expect(line).toContain("`DELETE /api/agent/v1/resumes` needs the `send` scope");
    expect(line).toContain("clears the grant owner's own unattached resume uploads and upload sessions exactly like `/start`'s **Clear and start new** (the saved profile resume stays)");
    expect(line).toContain("is safe to replay and answers `{ cleared }`");
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("clearing that person's own saved draft resumes through the grant surface");
  });

  it("documents the agent request-resume routes and the truthful acting sentence (D-443, D-1321)", () => {
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/resumes"));
    expect(line).toBeDefined();
    expect(line).toContain("`/requests/<id>/resumes`");
    expect(line).toContain("`/requests/<id>/resumes/<attachmentId>`");
    expect(line).toContain("The request-resume routes cover the grant owner's own request-attached resumes");
    expect(line).toContain("`GET /api/agent/v1/requests/<id>/resumes` lists the grant owner's own resumes attached to that request");
    expect(line).toContain("`DELETE /api/agent/v1/requests/<id>/resumes/<attachmentId>` needs the `send` scope");
    expect(line).toContain("same owner-scoped row delete, stored-object delete, `document.removed` activity and open request as the person's own `DELETE /api/documents/:attachmentId` route");
    expect(line).toContain("404 `not_available` for another person's or unknown request");
    expect(line).toContain("answers `{ removed: true }`");
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("removing that person's own resumes attached to a referral request through the grant surface");
  });

  it("documents the agent document download route and the truthful acting sentence in both files (D-443, D-13000000000000000000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("downloading that person's own readable referral documents (their own attached resume, or an accepted referrer's request resume while document access is active) through the grant surface (any live grant; the same access, block and 404 rules as the person's own `/api/documents/:attachmentId` route)");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/documents/<attachmentId>"));
      expect(line).toBeDefined();
      expect(line).toContain("`/documents/<attachmentId>`");
      expect(line).toContain("The document route covers the grant owner's own readable documents");
      expect(line).toContain("`GET /api/agent/v1/documents/<attachmentId>` downloads the exact document the person can already open through the person's `GET /api/documents/:attachmentId` route");
      expect(line).toContain("any live grant, read-only");
      expect(line).toContain("Cache-Control: private, no-store");
      expect(line).toContain("X-Content-Type-Options: nosniff");
      expect(line).toContain("`?view=inline` opens only a validated PDF (415 otherwise)");
      expect(line).toContain("404 `Document not found` for an unknown, foreign, passed or blocked document");
      expect(line).toContain("503 `documentUnavailable`");
      expect(line).toContain("the audit log records only the outcome and attachment id, never the file name, file key, MIME type, company, request id or storage URL");
      expect(line).toContain("a 307 redirect to a signed storage URL is used only when no byte reader is wired, never for inline preview");
    }
  });

  it("documents the agent resume-autofill route and the truthful acting sentence (D-443, AGENT-ACT-resume-autofill)", () => {
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/resume-autofill"));
    expect(line).toBeDefined();
    expect(line).toContain("`/resume-autofill`");
    expect(line).toContain("`POST /api/agent/v1/resume-autofill` needs the `draft` scope");
    expect(line).toContain("takes the strict body `{ attachmentId }` for one of the grant owner's own uploaded PDF resumes");
    expect(line).toContain("the same shared 20/hour per-person limit and the same deterministic suggestions as the person's own resume autofill");
    expect(line).toContain("`200` no-store with `{ jobFunction, levelBand, yearsExperience, topSkills, suggestedHighlights }`, never the resume content");
    expect(line).toContain("the plain 400/403/404/413/415/422/429/503 answers");
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("generating that person's own resume-based profile and reason suggestions from their own uploaded PDF resume through the grant surface");
  });

  it("documents the agent circle routes on the grant REST surface and the truthful acting sentence (D-443, D-847)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("managing that person's Trusted Referral Circles");
    expect(acting).toContain("under their own grant");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/circles/<id>/leave"));
    expect(line).toBeDefined();
    expect(line).toContain("GET /api/agent/v1/circles");
    expect(line).toContain("POST /api/agent/v1/circles");
    expect(line).toContain("POST /api/agent/v1/circles/join");
    expect(line).toContain("POST /api/agent/v1/circles/<id>/invite/revoke");
    expect(line).toContain("POST /api/agent/v1/circles/<id>/leave");
    expect(line).toContain("any live grant may list the grant owner's own circles with aggregate-only counts");
    expect(line).toContain("need the `send` scope");
    expect(line).toContain("same 500-member cap, owner-only rotation, owner-cannot-leave, idempotent replay and no-member-identity rules as the person's own `/circles` routes");
    expect(line).toContain("an invite link is returned only to the owner and never logged");  });

  it("documents the agent ATS consent routes on the grant REST surface and the truthful acting sentence (D-443, D-863)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading, allowing and withdrawing that person's own ATS submission consent through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/ats-consent/withdraw"));
    expect(line).toBeDefined();
    expect(line).toContain("`/requests/<id>/ats-consent`");
    expect(line).toContain("`/requests/<id>/ats-consent/withdraw`");
    expect(line).toContain("GET /api/agent/v1/requests/<id>/ats-consent");
    expect(line).toContain("returns the grant owner's own consent view");
    expect(line).toContain("POST /api/agent/v1/requests/<id>/ats-consent");
    expect(line).toContain("need the `send` scope");
    expect(line).toContain("same accepted-request, field-list, digest and consent rules as the person's own conversation block");
    expect(line).toContain("`POST /api/agent/v1/requests/<id>/ats-submit` needs the `send` scope and a verified work email");
    expect(line).not.toContain("stays referrer-session-only");
  });

  it("documents the agent ATS receipt-proof routes on the grant REST surface and the truthful acting sentence (D-443, AGENT-ACT-ats-proof)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading and uploading that person's own ATS receipt proof through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/ats-consent/withdraw"));
    expect(line).toBeDefined();
    expect(line).toContain("`/requests/<id>/ats-proof`");
    expect(line).toContain("GET /api/agent/v1/requests/<id>/ats-proof");
    expect(line).toContain("returns the grant owner's own receipt status");
    expect(line).toContain("any live grant");
    expect(line).toContain("POST /api/agent/v1/requests/<id>/ats-proof");
    expect(line).toContain("needs the `send` scope");
    expect(line).toContain("raw original `.eml` bytes (up to 1 MB, `Content-Type: message/rfc822`)");
    expect(line).toContain("same owner scope, accepted-request rule, block check, DKIM and template verifier, globally unique digest and four-field record as the person's own conversation badge");
    expect(line).toContain("the audit log records only the request id and outcome or refusal reason, never the raw email bytes");
    expect(line).toContain("`POST /api/agent/v1/requests/<id>/ats-submit` needs the `send` scope and a verified work email");
    expect(line).not.toContain("stays referrer-session-only");
  });

  it("documents the referrer ATS-submit route on the grant REST surface and the truthful acting sentence (D-443, D-710000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading the ATS referral status on that person's own accepted referral request through the grant surface and sending the grant owner's own accepted referral to the employer's connected ATS through the grant surface (verified work email required; sending needs the `send` scope)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/ats-consent/withdraw"));
      expect(line).toBeDefined();
      expect(line).toContain("`/requests/<id>/ats-submit`");
      expect(line).toContain("The referrer ATS-submit route covers");
      expect(line).toContain("GET /api/agent/v1/requests/<id>/ats-submit");
      expect(line).toContain("returns the grant owner's own submit view");
      expect(line).toContain("only when the label is `ready_to_send`");
      expect(line).toContain("404 when the agent switch or `ATS_EMPLOYER_SUBMIT_ENABLED` is off");
      expect(line).toContain("403 when the grant owner has no verified work email");
      expect(line).toContain("neutral 404 for a malformed, foreign or blocked request");
      expect(line).toContain("typed 503 when the service is unavailable");
      expect(line).toContain("the GET route stays read-only with no scope");
      expect(line).toContain("the audit log records only the outcome and the request id, never the label, company, provider, preview fields or receipt");
      expect(line).toContain("`POST /api/agent/v1/requests/<id>/ats-submit` needs the `send` scope and a verified work email");
      expect(line).toContain("calls the same `sendReferral` service as the person's `POST /api/company-referrals/<id>/ats-submit`");
      expect(line).toContain("(owning referrer, accepted request, active attributed Greenhouse/Ashby connection with required scopes, seeker-approved exact fields bound by digest, idempotent lease and provider reconciliation)");
      expect(line).toContain("answers `200 { receipt }` (`state`, `errorCode`, `sentAt`, `provider`, `providerReference`) and the stored receipt on replay");
      expect(line).toContain("with the closed 400/403/404/409/503 `{ error, code }` refusals");
      expect(line).not.toContain("stays referrer-session-only");
    }
  });

  it("documents the agent request fit-packet route and the truthful acting sentence in both files (D-443, D-660000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading the fit packet on a claimed request the grant owner can review through the grant surface (verified work email required; any live grant; the same strict `fitPacketResponseSchema` the claimed review card reads: what SkipWait checked versus what the seeker stated and the deterministic field match, no score or ranking; read-only, never the seeker's name, raw resume, file names or another account's request)");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/requests/<id>/fit-packet"));
      expect(line).toBeDefined();
      expect(line).toContain("`/requests/<id>/fit-packet`");
      expect(line).toContain("The request fit-packet route covers a claimed request's fit packet");
      expect(line).toContain("`GET /api/agent/v1/requests/<id>/fit-packet` returns the grant owner's own fit packet on a claimed referral request the grant owner can review through the grant surface");
      expect(line).toContain("read-only with no scope");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("403 `fitPacketUnverified`");
      expect(line).toContain("neutral 404 `fitPacketNotAvailable`");
      expect(line).toContain("503 `fitPacketUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never the role title, company domain, facts, match label or detail or profile functions");
    }
  });

  it("documents the agent verified-employers routes and the truthful acting sentence (D-443, D-858)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("listing, verifying and removing that person's own verified past employers through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/verified-employers/<id>"));
    expect(line).toBeDefined();
    expect(line).toContain("`/verified-employers`");
    expect(line).toContain("`/verified-employers/code`");
    expect(line).toContain("`/verified-employers/verify`");
    expect(line).toContain("`/verified-employers/<id>`");
    expect(line).toContain("`GET /api/agent/v1/verified-employers` returns the grant owner's own verified past employers");
    expect(line).toContain("`POST /api/agent/v1/verified-employers/code` needs the `send` scope");
    expect(line).toContain("`POST /api/agent/v1/verified-employers/verify` needs the `send` scope");
    expect(line).toContain("`DELETE /api/agent/v1/verified-employers/<id>` needs the `send` scope");
    expect(line).toContain("follows the person's own deliverable-domain check, three rate limits (10/hour/user, 1/30s/email, 3/day/email) and code email");
    expect(line).toContain("follows the person's own 10-minute, one-use, 5-attempt code rules");
    expect(line).toContain("never the raw work email");
    expect(line).toContain("never a job title, dates or current employment");
  });

  it("documents the agent request-evidence route and the truthful acting sentence in both files (D-443, D-640000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading the vouch evidence on a referral request the grant owner can already see through the grant surface (any live grant; the same strict `vouchEvidenceResponseSchema` the queue detail and claimed review cards read: pinned work items, snapshotted past-employer names/domains/dates and the opt-in AI brief state; read-only, never the raw resume, work email or another account's request)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/requests/<id>/evidence"));
      expect(line).toBeDefined();
      expect(line).toContain("`/requests/<id>/evidence`");
      expect(line).toContain("The request evidence route covers the vouch evidence on a referral request the grant owner can already see");
      expect(line).toContain("`GET /api/agent/v1/requests/<id>/evidence` returns the grant owner's own request evidence");
      expect(line).toContain("any live grant, read-only, no scope needed");
      expect(line).toContain("claimed-detail or unclaimed-preview authorization");
      expect(line).toContain("404 when the agent switch or `VOUCH_EVIDENCE_ENABLED` is off");
      expect(line).toContain("404 `requestEvidenceNotAvailable`");
      expect(line).toContain("503 `requestEvidenceUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never pinned work, a past employer, domain, date or AI brief");
    }
  });

  it("documents the agent request-detail route and the truthful acting sentence in both files (D-443, D-690000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading the claimed referral request detail the grant owner can review through the grant surface (verified work email required; any live grant; the same strict fields the claimed-review page and conversation read: role, company identity, job function, seeker note, attachments locked before acceptance and open after, status, decision deadline, poster rules and, after acceptance, seeker name, contact details, vouch answer and resume-removed flag; read-only, never internal fields, storage keys or another account's request)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/requests/<id>`"));
      expect(line).toBeDefined();
      expect(line).toContain("`/requests`, `/requests/<id>`");
      expect(line).toContain("The request detail route covers the claimed referral request detail the grant owner can review");
      expect(line).toContain("`GET /api/agent/v1/requests/<id>` returns the grant owner's own claimed request detail");
      expect(line).toContain("getClaimedCompanyReferralDetail");
      expect(line).toContain("buildClaimedAskDetailView");
      expect(line).toContain("403 `requestDetailUnverified`");
      expect(line).toContain("404 `requestDetailNotAvailable`");
      expect(line).toContain("passed-state response `{ request: null, passedByYou: true, stillOpen }`");
      expect(line).toContain("503 `requestDetailUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never candidate name, note, contact, attachments, status or company");
    }
  });

  it("documents the agent request readiness-tag route and the truthful acting sentence in both files (D-443, D-760000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading the pre-accept readiness projection (`{ tag, label }`) on a pending request the grant owner can preview through the grant surface (any live grant; the same `getPreAcceptReadiness` service and strict `preAcceptReadinessProjectionSchema` the person route uses; read-only, never a numeric score, ratios, seeker identity or another account's request)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/requests/<id>/readiness-tag"));
      expect(line).toBeDefined();
      expect(line).toContain("`/requests/<id>/ats-proof`, `/requests/<id>/readiness-tag`");
      expect(line).toContain("The request readiness-tag route covers the pre-accept readiness projection on a pending referral request the grant owner can preview");
      expect(line).toContain("`GET /api/agent/v1/requests/<id>/readiness-tag` returns the grant owner's own anonymized `{ tag, label }` projection");
      expect(line).toContain("getPreAcceptReadiness");
      expect(line).toContain("getUnclaimedCompanyReferralPreview");
      expect(line).toContain("preAcceptReadinessProjectionSchema");
      expect(line).toContain("404 when the agent switch or `TRUST_SCORING_ENABLED` is off");
      expect(line).toContain("404 `readinessTagNotAvailable`");
      expect(line).toContain("503 `readinessTagUnavailable` with `Retry-After`");
      expect(line).toContain("the audit log records only the outcome, never the tag, label, score or ratio");
    }
  });

  it("documents the agent prep-note routes and the truthful acting sentence in both files (D-443, D-700000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading and sending that person's own optional interview prep note on an accepted request through the grant surface (verified work email required; any live grant reads it; the `send` scope sends it; the same three-prompt structured note, confidentiality confirmation, rendered message, one-note-per-acceptance rule, replay and 30-per-hour message cap as the person's card; read-only otherwise)");
      expect(acting).toContain("it never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/requests/<id>/prep-note"));
      expect(line).toBeDefined();
      expect(line).toContain("`/requests/<id>/prep-note`");
      expect(line).toContain("The request prep-note route covers the person's own optional interview prep note on an accepted referral request");
      expect(line).toContain("`GET /api/agent/v1/requests/<id>/prep-note` returns the grant owner's own stored prep note (any live grant");
      expect(line).toContain("`POST /api/agent/v1/requests/<id>/prep-note` needs the `send` scope");
      expect(line).toContain("the same strict three-prompt body the person's prep-note card sends");
      expect(line).toContain("201 `{ note, replayed: false }` for a new note and 200 `{ note, replayed: true }` for an identical replay");
      expect(line).toContain("one note per acceptance epoch");
      expect(line).toContain("409 `prepNoteAlreadySent`");
      expect(line).toContain("429 `prepNoteRateLimited` with `Retry-After`");
      expect(line).toContain("403 `prepNoteUnverified`");
      expect(line).toContain("404 when the agent switch or `INSIDER_PREP_NOTE_ENABLED` is off");
      expect(line).toContain("404 `prepNoteNotAvailable`");
      expect(line).toContain("400 `prepNoteInvalid`");
      expect(line).toContain("503 `prepNoteUnavailable`");
      expect(line).toContain("the audit log records only the outcome (and the send replay flag), never the note text, prompt answers, a resource URL, a message id or seeker identity");
    }
  });

  it("documents the agent moderation appeal routes and the truthful acting sentence in both files (D-443, D-18000000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("submitting the grant owner's own appeal to a moderation decision with the notice token they received (`/appeal/:token`) through the grant surface (the `send` scope is required; the strict `{ token, statement }` body; the same 14-day window, one-appeal-per-decision and decision-person rules the person's `/appeal/:token` page uses)");
      expect(acting).toContain("it never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/appeals/preview"));
      expect(line).toBeDefined();
      expect(line).toContain("`/appeals`, `/appeals/preview`");
      expect(line).toContain("The moderation appeal route covers the grant owner's own appeal to a moderation decision with the notice token they received");
      expect(line).toContain("`POST /api/agent/v1/appeals/preview` takes a strict `{ token }` body");
      expect(line).toContain("`POST /api/agent/v1/appeals` takes a strict `{ token, statement }` body");
      expect(line).toContain("the same `resolveAppealToken`, `viewerIsDecisionPerson` and `submitModerationAppeal` store functions the person's `/appeal/<token>` routes use");
      expect(line).toContain("403 `appealScope`");
      expect(line).toContain("404 when off");
      expect(line).toContain("400 `appealStatement`");
      expect(line).toContain("404 `appealInvalid`");
      expect(line).toContain("409 `appealExpired`");
      expect(line).toContain("409 `appealSubmitted`");
      expect(line).toContain("503 `appealUnavailable`");
      expect(line).toContain("`201 { appeal: { status: \"submitted\", submittedAt } }`");
      expect(line).toContain("`Cache-Control: private, no-store`");
      expect(line).toContain("the audit log records only the outcome, never the token, its hash, the statement, the decision kind or id, the appeal id or the reason");
    }
  });

  it("documents the agent referrer decision routes and the truthful acting sentence in both files (D-443, D-750000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("accepting or declining the grant owner's own referral request through the grant surface (verified work email required; the `send` scope is required; the same ethics confirmation and vouch answer on accept, the same decline reasons and rules lines, the same seeker notices, transition and replay rules the person's review routes enforce)");
      expect(acting).toContain("it never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/requests/<id>/one-click-review"));
      expect(line).toBeDefined();
      expect(line).toContain("`/requests/<id>/review`");
      expect(line).toContain("`/requests/<id>/one-click-review`");
      expect(line).toContain("The request review decision routes cover the grant owner's own accept or decline decision on a claimed referral request");
      expect(line).toContain("`POST /api/agent/v1/requests/:requestId/review` and `POST /api/agent/v1/requests/:requestId/one-click-review` both need the `send` scope");
      expect(line).toContain("the explicit official-process confirmation `ethicsConfirmed: true` and a valid `vouchBasis`");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("403 `referrerDecisionScope`");
      expect(line).toContain("403 `referrerDecisionUnverified`");
      expect(line).toContain("400 `referrerDecisionInvalid`");
      expect(line).toContain("404 `referrerDecisionNotAvailable`");
      expect(line).toContain("404 `referrerDecisionBlocked`");
      expect(line).toContain("409 with the service's own message and `currentState`");
      expect(line).toContain("503 `referrerDecisionUnavailable`");
      expect(line).toContain("`replayed: true`");
      expect(line).toContain("the audit log records only the outcome, never the vouch answer, message, decline text, company domain, seeker id, resume or role title");
    }
  });

  it("documents the agent direct-message routes and the truthful acting sentence (D-443, D-867)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading and sending that person's own direct messages through the grant surface");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/dms/threads/<id>"));
    expect(line).toBeDefined();
    expect(line).toContain("`/dms/threads`");
    expect(line).toContain("`/dms/threads/<id>`");
    expect(line).toContain("`GET /api/agent/v1/dms/threads` returns the grant owner's own threads (any live grant)");
    expect(line).toContain("`GET /api/agent/v1/dms/threads/<id>` returns one thread with the money-request flag and any send block (any live grant)");
    expect(line).toContain("`POST /api/agent/v1/dms/threads/<id>` needs the `send` scope");
    expect(line).toContain("an `Idempotency-Key` header (16-64 printable characters)");
    expect(line).toContain("a 1-3,000-character body");
    expect(line).toContain("same referrer gate, mutual-follow gate, hourly refusal limit, 30-per-hour sender limit and idempotent replay as the person's own `/messages`");
  });

  it("documents the agent follow routes and the truthful acting sentence (D-443, D-6501)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own follow state and following or unfollowing members through the grant surface");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/users/<id>/follow-state"));
    expect(line).toBeDefined();
    expect(line).toContain("`/users/<id>/follow-state`");
    expect(line).toContain("`/users/<id>/follow`");
    expect(line).toContain("`GET /api/agent/v1/users/<id>/follow-state` returns the grant owner's follow state for that member");
    expect(line).toContain("any live grant, 404 for an unknown member, `private, no-store`");
    expect(line).toContain("`POST /api/agent/v1/users/<id>/follow` and `DELETE /api/agent/v1/users/<id>/follow` need the `send` scope");
    expect(line).toContain("are idempotent through the same follow store as the person's own `/api/users/:userId/follow` routes");
    expect(line).toContain("refuse following yourself with 400 and an unknown member with 404");
    expect(line).toContain("the follow state is what the mutual-follow direct-message gate reads, and no follower identities are exposed");
  });

  it("documents the agent both-roles-prompt routes and the truthful acting sentence (D-443, D-9965)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading whether that person's own first-request \"Where do you work now?\" offer still shows and recording their \"Not now\" dismissal through the grant surface");
    expect(acting).toContain("any live grant reads it");
    expect(acting).toContain("dismissing needs the `send` scope");
    expect(acting).toContain("one durable receipt per canonical person");
    expect(acting).toContain("verifying a work email stays in the person's own signed-in session");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/both-roles-prompt/dismiss"));
    expect(line).toBeDefined();
    expect(line).toContain("`/both-roles-prompt`");
    expect(line).toContain("`/both-roles-prompt/dismiss`");
    expect(line).toContain("`GET /api/agent/v1/both-roles-prompt?requestId=<id>` returns `{ show }`");
    expect(line).toContain("bothRolesPromptFor");
    expect(line).toContain("any live grant");
    expect(line).toContain("404 when the agent switch or the prompt switch is off");
    expect(line).toContain("`POST /api/agent/v1/both-roles-prompt/dismiss` needs the `send` scope");
    expect(line).toContain("store.dismiss");
    expect(line).toContain("404 `This offer is no longer available`");
    expect(line).toContain("503 `bothRolesPromptUnavailable`");
    expect(line).toContain("never the request id, employer, work-email domain or verified state");
    expect(line).toContain("verifying a work email stays in the person's own signed-in session");
  });

  it("documents the agent alert-channel routes and the truthful acting sentence (D-443, D-869)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading, connecting and disconnecting that person's own Slack or Teams alert channel through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/alert-channels/slack"));
    expect(line).toBeDefined();
    expect(line).toContain("`/alert-channels`");
    expect(line).toContain("`/alert-channels/slack`");
    expect(line).toContain("`/alert-channels/teams`");
    expect(line).toContain("`GET /api/agent/v1/alert-channels` returns the grant owner's masked alert channel");
    expect(line).toContain("`PUT /api/agent/v1/alert-channels/slack` and `PUT /api/agent/v1/alert-channels/teams` need the `send` scope");
    expect(line).toContain("same Slack/Teams webhook validation, one-destination-per-person and destination-taken rules as the person's own Settings → Notifications");
    expect(line).toContain("`DELETE /api/agent/v1/alert-channels` needs the `send` scope");
    expect(line).toContain("WhatsApp alerts stay person-only");
    expect(line).toContain("never the stored webhook URL");
  });

  it("documents the agent landed-journey route and the truthful acting sentence (D-443, D-885)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("sending that person's own landed thank-you");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/landed-journey"));
    expect(line).toBeDefined();
    expect(line).toContain("`/requests/<id>/landed-journey`");
    expect(line).toContain("`POST /api/agent/v1/requests/<id>/landed-journey` needs the `send` scope");
    expect(line).toContain("sends the grant owner's own landed thank-you");
    expect(line).toContain("private thank-you wall");
    expect(line).toContain("pay-it-forward (`yes` or `later`)");
    expect(line).toContain("same ownership, hired-only, 600-character and deliver-once rules as the person's own `/landed` page");
    expect(line).toContain("replaying the note never sends a second message");
  });

  it("documents the agent referral-proof routes and the truthful acting sentence (D-443, D-889)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("managing that person's own referral proof links (listing their eligible referrals, creating a proof link, consenting to the other side's link and revoking it) through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/referral-proof/<id>/consent"));
    expect(line).toBeDefined();
    expect(line).toContain("`/referral-proof`");
    expect(line).toContain("`/referral-proof/<id>/consent`");
    expect(line).toContain("`/referral-proof/<id>/revoke`");
    expect(line).toContain("`GET /api/agent/v1/referral-proof` returns the grant owner's own seeker-side proof list");
    expect(line).toContain("`POST /api/agent/v1/referral-proof` needs the `send` scope");
    expect(line).toContain("one-live-link, 90-day expiry and idempotent replay rules");
    expect(line).toContain("`POST /api/agent/v1/referral-proof/<id>/consent` and `POST /api/agent/v1/referral-proof/<id>/revoke` need the `send` scope");
    expect(line).toContain("same two-sided consent and immediate-revoke rules as the person's own page");
    expect(line).toContain("The agent acts only on the grant owner's own seeker-side items; the referrer's own consent stays in the referrer's own signed-in session");
  });

  it("documents the agent company-suggestions routes and the truthful acting sentence (D-443, D-874)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("listing and suggesting that person's own companies through the grant surface");
    expect(acting).toContain("Safety reports are available through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/company-suggestions"));
    expect(line).toBeDefined();
    expect(line).toContain("`/company-suggestions`");
    expect(line).toContain("`GET /api/agent/v1/company-suggestions` returns the grant owner's own suggestions");
    expect(line).toContain("`POST /api/agent/v1/company-suggestions` needs the `send` scope");
    expect(line).toContain("same name, website, role and job-function validation, repeat replay and three-a-day cap as the person's own `/suggest-company` form");
    expect(line).toContain("answers `201 { suggestion: { id, companyName, jobFunction, alreadyRecorded } }`");
    expect(line).toContain("the audit log records only the suggestion id and `alreadyRecorded`, never the company name, website or job function");
  });

  it("documents the agent company-referral-demand route and its rules (D-443, D-900000000)", () => {
    for (const [name, body] of [["llms.txt", text], ["llms-full.txt", fullText]] as const) {
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/company-referral-demand"));
      expect(line, name).toBeDefined();
      expect(line, name).toContain("`/company-referral-demand`");
      expect(line, name).toContain("The company-referral-demand route covers the person's own \"Refer me here\" company wish");
      expect(line, name).toContain("`POST /api/agent/v1/company-referral-demand` needs the `send` scope");
      expect(line, name).toContain("records the grant owner's own wish at a company with no verified employee yet through the same idempotent store as the person's own `/api/company-referral-demand` route");
      expect(line, name).toContain("takes `{ companySlug, companyName?, roleUrl? }`");
      expect(line, name).toContain("answers `200 { companySlug, alreadySaved, message }` with the person control's own promise sentence");
      expect(line, name).toContain("no referral is promised and no money moves");
      expect(line, name).toContain("`400 Pick a company first.`");
      expect(line, name).toContain("`403 This agent cannot save referral wishes`");
      expect(line, name).toContain("`503 We could not save that right now. Please try again.`");
      expect(line, name).toContain("the agent switch off answers `404`");
      expect(line, name).toContain("the audit log records only `alreadySaved`, never the company name, company slug or role link");
    }
  });

  it("documents the agent company-claim routes and the truthful acting sentence (D-443, D-1032)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("claiming that person's own company and reading its claimed aggregate company dashboard through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/company-claim/send"));
    expect(line).toBeDefined();
    expect(line).toContain("`/company-claim/send`");
    expect(line).toContain("`/company-claim/confirm`");
    expect(line).toContain("`/company-claim/dashboard/<slug>`");
    expect(line).toContain("`POST /api/agent/v1/company-claim/send` needs the `send` scope");
    expect(line).toContain("`POST /api/agent/v1/company-claim/confirm` needs the `send` scope");
    expect(line).toContain("`GET /api/agent/v1/company-claim/dashboard/<slug>` takes any live grant");
    expect(line).toContain("same work-email, deliverable-domain, directory, cap, 10-minute single-use token and same-account rules as the person's own `/company/claim` page");
    expect(line).toContain("the token is a one-time bearer secret returned only in the person's email and is never logged");
    expect(line).toContain("the same aggregate-only `{ company, signal }` view the person's claimed dashboard shows");
    expect(line).toContain("the claim grants no employee management or company ownership rights");
    expect(line).toContain("the audit log never records the email, token, domain or slug");
  });

  it("documents the agent personal-invite routes and the truthful acting sentence (D-443, D-983, D-1580)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("getting that person's own personal invite link and claiming an invite code shared with that person through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/personal-invite"));
    expect(line).toBeDefined();
    expect(line).toContain("`/personal-invite`");
    expect(line).toContain("`/personal-invite/claim`");
    expect(line).toContain("`GET /api/agent/v1/personal-invite` returns the grant owner's own `{ invite: { inviteCode } }`");
    expect(line).toContain("any live grant");
    expect(line).toContain("the same code the person's `/share` page uses");
    expect(line).toContain("https://skipwait.me/start?invite=<inviteCode>");
    expect(line).toContain("is idempotent and never sends or spends");
    expect(line).toContain("`POST /api/agent/v1/personal-invite/claim` takes `{ inviteCode }`, needs the `send` scope and the grant owner's own verified email");
    expect(line).toContain("uses the same store rules and rewards as the person's `POST /api/personal-invites/claim` route");
    expect(line).toContain("is retry-safe through the store's duplicate rule");
    expect(line).not.toContain("the joiner's claim");
  });

  it("documents the agent ask-invite claim route and the truthful acting sentence (D-443, D-5200000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("claiming a one-time referral invite link the person received (`/r/:token`) through the grant surface");
      expect(acting).toContain("the `send` scope is required");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/ask-invites/claim"));
      expect(line).toBeDefined();
      expect(line).toContain("`/ask-invites/claim`");
      expect(line).toContain("The referral invite claim route covers");
      expect(line).toContain("`POST /api/agent/v1/ask-invites/claim` takes `{ token }`");
      expect(line).toContain("needs the `send` scope");
      expect(line).toContain("the token never goes in the URL, log or audit");
      expect(line).toContain("`{ outcome: delivered | held | reserved }`");
      expect(line).toContain("404 when the agent switch or `BYOR_LINK_ENABLED` is off");
      expect(line).toContain("403 `askInviteClaimScope` without the `send` scope");
      expect(line).toContain("400 `askInviteClaimInvalid`");
      expect(line).toContain("503 `askInviteClaimUnavailable` when the store is unavailable");
      expect(line).toContain("the audit log records only the outcome");
    }
  });

  it("documents the agent company-bonus report route and the truthful acting sentence (D-443, D-978)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reporting a wrong company referral-bonus figure through the grant surface");
    expect(acting).toContain("Safety reports are available through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/company-bonuses/<slug>/reports"));
    expect(line).toBeDefined();
    expect(line).toContain("`/company-bonuses/<slug>/reports`");
    expect(line).toContain("`POST /api/agent/v1/company-bonuses/<slug>/reports` needs the `send` scope");
    expect(line).toContain("takes `{ reason, note, suggestedSourceUrl }` (`note` and `suggestedSourceUrl` nullable) with the same four reasons, 280-character note and https source link as the person's own report form");
    expect(line).toContain("enforces the same five-a-day cap and neutral limit sentence");
    expect(line).toContain("answers `201 { ok: true }`");
    expect(line).toContain("returns 404 when bonus pages are off or the company is unknown or hidden");
    expect(line).toContain("never records the note or the suggested source link in the activity log");
  });

  it("documents the agent invite-link routes and the truthful acting sentence (D-443, D-895)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("creating and revoking the one-time invite link for a waiting referral request");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/invite-link/revoke"));
    expect(line).toBeDefined();
    expect(line).toContain("`/requests/<id>/invite-link`");
    expect(line).toContain("`/requests/<id>/invite-link/revoke`");
    expect(line).toContain("`POST /api/agent/v1/requests/<id>/invite-link` and `POST /api/agent/v1/requests/<id>/invite-link/revoke` need the `send` scope");
    expect(line).toContain("same owner-only, waiting-only, one-live-link, five-per-rolling-seven-days, seven-day expiry and idempotent-revoke rules as the person's own invite link");
    expect(line).toContain("the raw token and `/r/<token>` URL are returned only to the grant owner in the 201 that creates the link");
  });

  it("documents the agent company-coverage invitation code and the truthful acting sentence (D-443, AGENT-ACT-coverage-invite)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own company-coverage invitation link on a waiting request through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("coverageInviteCode"));
    expect(line).toBeDefined();
    expect(line).toContain("`coverageInviteCode`");
    expect(line).toContain("the same owner-scoped code the person's `/api/company-referrals/mine` returns");
    expect(line).toContain("omitted when the request is not waiting or has no active invitation");
  });

  it("documents the agent account-preferences routes and the truthful acting sentence (D-443, D-911)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading and changing that person's own language, time zone and date format through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/preferences"));
    expect(line).toBeDefined();
    expect(line).toContain("`/preferences`");
    expect(line).toContain("`GET /api/agent/v1/preferences` returns the grant owner's own language, time zone and date format");
    expect(line).toContain("`PUT /api/agent/v1/preferences` needs the `send` scope");
    expect(line).toContain("same validation, clear (`null`) and language rules as the person's own Settings → Region");
    expect(line).toContain("the audit log records only the changed setting keys, never the values");
    expect(line).toContain("never the write-once signup language");
  });

  it("documents the agent push-notification routes and the truthful acting sentence (D-443, D-1379, D-1960)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading and changing that person's own device push settings and quiet hours through the grant surface");
    expect(acting).toContain("turning off one of that person's own device subscriptions through the grant surface");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/push/preview"));
    expect(line).toBeDefined();
    expect(line).toContain("`/push`");
    expect(line).toContain("`/push/preferences`");
    expect(line).toContain("`/push/preview`");
    expect(line).toContain("`/push/subscriptions/<id>`");
    expect(line).toContain("`GET /api/agent/v1/push` returns the grant owner's own device push subscriptions and quiet hours");
    expect(line).toContain("`POST /api/agent/v1/push/preferences` changes quiet hours for one of the grant owner's own subscriptions");
    expect(line).toContain("`POST /api/agent/v1/push/preview` returns the same safe preview");
    expect(line).toContain("`DELETE /api/agent/v1/push/subscriptions/<id>` turns off one of the grant owner's own device subscriptions");
    expect(line).toContain("any live grant");
    expect(line).toContain("strict `{ version: 1, operationId, expectedGeneration }`");
    expect(line).toContain("the same store, owner scope and canonical-person/suspended checks as the person's own **Turn off notifications**");
    expect(line).toContain("the neutral `{ version: 1, state: \"off\" }` for an absent, revoked or another person's id");
    expect(line).toContain("409 on a stale generation or reused operation id");
    expect(line).toContain("never an endpoint, key or another person's device");
    expect(line).toContain("never an endpoint or key");
    expect(line).toContain("never request text");
    expect(line).toContain("the audit log records only the operation and grant, never an endpoint, key or company label");
  });

  it("documents the agent open-referrals routes and the truthful acting sentence (D-443, D-905)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading and changing that person's own Open to referrals consent through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/open-referrals/consent"));
    expect(line).toBeDefined();
    expect(line).toContain("`/open-referrals`");
    expect(line).toContain("`/open-referrals/options`");
    expect(line).toContain("`/open-referrals/preview`");
    expect(line).toContain("`/open-referrals/consent`");
    expect(line).toContain("`GET /api/agent/v1/open-referrals` returns the grant owner's own consent state (any live grant)");
    expect(line).toContain("`GET /api/agent/v1/open-referrals/options` lists the eligible companies and the requested company's open roles (any live grant, excluding the grant owner's own employers)");
    expect(line).toContain("`POST /api/agent/v1/open-referrals/preview` returns the exact ceiling cards for a selection (any live grant, read-only)");
    expect(line).toContain("`POST /api/agent/v1/open-referrals/consent` needs the `send` scope");
    expect(line).toContain("same strict policy-versioned body with the `settings` source only (`after_request` is refused)");
    expect(line).toContain("grants or revokes at once, replays an exact `idempotencyKey` without a second row and answers the same state");
    expect(line).toContain("the audit log records only the consent boolean and company and role counts, never a company name, role title, job function, level band, country, preference or idempotency key");
  });

  it("documents the agent open-referrals referrer routes and the truthful acting sentence in both files (D-443, D-122000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading the person's own Open to referrals referrer cards and company roles through the grant surface (any live grant reads them) and, with the `send` scope, sending one role-tied interest through the grant surface (verified work email required; the same rules as the person's routes)");
      expect(acting).toContain("it never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/open-referrals/referrer/cards"));
      expect(line).toBeDefined();
      expect(line).toContain("`/open-referrals/referrer/cards`");
      expect(line).toContain("`/open-referrals/referrer/roles`");
      expect(line).toContain("`/open-referrals/referrer/interests`");
      expect(line).toContain("The open-referrals referrer routes cover the grant owner's own Open to referrals referrer cards and company roles and one role-tied interest");
      expect(line).toContain("`GET /api/agent/v1/open-referrals/referrer/cards` returns the grant owner's own anonymous cards (any live grant; the same `{ companySlug, companyName, cards, nextCursor }` shape the person's `/api/open-referrals/referrer/cards` returns)");
      expect(line).toContain("`GET /api/agent/v1/open-referrals/referrer/roles` searches the grant owner's own company's open roles with `q` and `page` (any live grant; the same `{ companySlug, roles, page, hasMore }` shape)");
      expect(line).toContain("`POST /api/agent/v1/open-referrals/referrer/interests` needs the `send` scope and sends one role-tied interest with the strict `{ cardRef, catalogJobId, idempotencyKey }` body (the same rules, limits, replay and conflict results as the person's route)");
      expect(line).toContain("All three require the grant owner's verified work email, return 404 while off, are `private, no-store`, return fixed typed errors, record outcome-only audit (never a card reference, idempotency key, role title, company label or candidate) and never return candidate identity; they never search candidates for a referrer and never act as a referrer");
      expect(body).toContain("An agent never acts as a referrer");
    }
  });

  it("documents the agent referrer-search visibility routes and the truthful Find-me sentence in both files (D-443, D-16000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading and changing that person's own \"Let verified employees find me\" visibility through the grant surface (any live grant reads it; the `send` scope changes it; the same rules as the person)");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/referrer-search/visibility"));
      expect(line).toBeDefined();
      expect(line).toContain("`/referrer-search/visibility`");
      expect(line).toContain("`GET /api/agent/v1/referrer-search/visibility` returns the grant owner's own visibility view (any live grant; the same `{ visibility, policyVersion }` shape the person's `/api/referrer-search/visibility` returns, with policy version `referrer-search-v1`)");
      expect(line).toContain("`PUT /api/agent/v1/referrer-search/visibility` needs the `send` scope");
      expect(line).toContain("the same strict policy-versioned body with an `idempotencyKey`");
      expect(line).toContain("uses the same store, replay and conflict rules as the person's route");
      expect(line).toContain("the audit log records only the outcome and the consent boolean, never the profile, excluded companies or note text");
    }
  });

  it("documents the agent referrer candidate search routes and the truthful acting sentence in both files (D-443, D-850000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("searching the candidates consented to that verified employee's company, reading the aggregate and listing, sending and withdrawing that person's own candidate interests through the grant surface (verified work email required; any live grant reads the candidates, aggregate and sent interests; the `send` scope sends and withdraws an interest; the same consent, visibility, relevance-only ranking, quotas, expiry and replay rules as the person's /api/referrer-search routes; read-only otherwise)");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/referrer-search/candidates"));
      expect(line).toBeDefined();
      expect(line).toContain("`/referrer-search/candidates`");
      expect(line).toContain("`/referrer-search/aggregate`");
      expect(line).toContain("`/referrer-search/interests`");
      expect(line).toContain("`/referrer-search/interests/<ref>/withdraw`");
      expect(line).toContain("The referrer candidate search routes cover the verified employee's own candidate search");
      expect(line).toContain("`GET /api/agent/v1/referrer-search/candidates` searches the candidates consented to the grant owner's company");
      expect(line).toContain("`GET /api/agent/v1/referrer-search/aggregate` answers `{ aggregate }`");
      expect(line).toContain("`GET /api/agent/v1/referrer-search/interests` lists the grant owner's own sent interests");
      expect(line).toContain("`POST /api/agent/v1/referrer-search/interests` needs the `send` scope");
      expect(line).toContain("`POST /api/agent/v1/referrer-search/interests/<ref>/withdraw` needs the `send` scope");
      expect(line).toContain("404 when the agent switch or `REFERRER_SEARCH_ENABLED` is off");
      expect(line).toContain("403 `referrerSearchUnverified`, `referrerSearchNotEligible` or `referrerSearchScope`");
      expect(line).toContain("400 `referrerSearchInvalid` and 503 `referrerSearchUnavailable`");
      expect(line).toContain("only candidates consented to that company are visible and nothing is public");
      expect(line).toContain("the audit log records only the outcome, never card facts, candidate ids, notes, jobs, company or interest refs");
    }
  });

  it("documents the seeker's agent referrer-search interest decision scope in both files (D-443, AGENT-ACT-referrer-search-scope)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("answering a referrer-search interest through `POST /api/referrer-search/interests/<ref>/decision` with its grant bearer (the `send` scope is required and a legacy personal token cannot answer interests; any live grant reads the person's own interest inbox and quote through the same routes)");
    }
  });

  it("documents the agent referrer preferences routes and the truthful acting sentence in both files (D-443, D-200000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading and changing that person's own referral settings through the grant surface (any live grant reads them; the `send` scope changes them; the same rules as the person: capacity 1 to 15, job areas and levels, visibility, new-request and digest notifications, paused)");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/referrer-preferences"));
      expect(line).toBeDefined();
      expect(line).toContain("`/referrer-preferences`");
      expect(line).toContain("The referrer preferences routes cover the person's own referral settings");
      expect(line).toContain("`GET /api/agent/v1/referrer-preferences` returns the grant owner's own settings (any live grant; the same `{ preferences }` shape the person's `/api/referrer-preferences` returns, with the person's own defaults, capacity 1 to 15, job areas and levels, visibility, new-request and digest notifications and paused)");
      expect(line).toContain("`PUT /api/agent/v1/referrer-preferences` needs the `send` scope");
      expect(line).toContain("takes a strict partial patch of those seven settings and uses the same store, defaults and validation as the person's route");
      expect(line).toContain("the audit log records only the outcome and the changed setting keys, never a value");
    }
  });

  it("documents the agent referrer home route and the truthful acting sentence in both files (D-443, D-420000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading that person's own monthly referral capacity and routing state through the grant surface (any live grant; the same read model the `/referrer-home` capacity card reads; read-only, no change to routing)");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/referrer/home"));
      expect(line).toBeDefined();
      expect(line).toContain("`/referrer/home`");
      expect(line).toContain("The referrer home routes cover the person's own monthly capacity read model");
      expect(line).toContain("`GET /api/agent/v1/referrer/home` returns the grant owner's own read model (any live grant; the same `{ home: { capacity: { total, allocated, usedThisMonth, left }, routing: { state }, waiting, expiringSoon } }` shape the person's `/api/referrer/home` and the `/referrer-home` capacity card read: `unverified`, `paused`, `at_capacity` or `active`, with D-062 allocated slots and the UTC-month used count)");
      expect(line).toContain("read-only with no routing, state or credit change");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("503 `referrerHomeUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never capacity counts, routing state, waiting or expiring counts");
    }
  });

  it("documents the agent referrer inbox route and the truthful acting sentence in both files (D-443, D-680000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading the person's own referral inbox/queue through the grant surface (verified work email required; any live grant; scopes `new`, `saved` and `completed`; the same allow-listed row fields the queue and referrer home read: publicRef, company identity, job function, status, dates, attachment count, unread count, decision deadline and ask strength; read-only, never the seeker's name, email, resume, internal ids or another account's row)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/referrer/inbox"));
      expect(line).toBeDefined();
      expect(line).toContain("`/referrer/inbox`");
      expect(line).toContain("The referrer inbox routes cover the person's own private referral inbox/queue");
      expect(line).toContain("`GET /api/agent/v1/referrer/inbox` returns the grant owner's own inbox for `scope=new` (default), `saved` or `completed`");
      expect(line).toContain("any live grant");
      expect(line).toContain("agentReferrerInboxResponseSchema");
      expect(line).toContain("403 `referrerInboxUnverified`");
      expect(line).toContain("400 `referrerInboxScope`");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("503 `referrerInboxUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never the count, scope, title, company, seeker identity or status");
    }
  });

  it("documents the agent referrer colleague-invite route and the truthful acting sentence in both files (D-443, D-750000000000)", () => {
    for (const body of [text, fullText]) {
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/referrer/colleague-invite"));
      expect(line).toBeDefined();
      expect(line).toContain("`/referrer/colleague-invite`");
      expect(line).toContain("The referrer colleague-invite route covers the grant owner's own colleague invite");
      expect(line).toContain("`GET /api/agent/v1/referrer/colleague-invite` returns the same strict `{ companyDomain, waitingCount }` shape (`colleagueInviteResponseSchema`)");
      expect(line).toContain("any live grant");
      expect(line).toContain("404 when the agent switch or `COLLEAGUE_INVITE_ENABLED` is off");
      expect(line).toContain("403 `referrerColleagueInviteUnverified`");
      expect(line).toContain("503 `referrerColleagueInviteUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never the company domain or the count");
      expect(line).toContain("https://skipwait.me/referrer?company=<companyDomain>");
    }
  });

  it("documents the agent referrer save route and the truthful acting sentence in both files (D-443, D-5100000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("saving and unsaving the grant owner's own pending referral request through the grant surface (a verified work email and the `draft` scope are required; the same `saveCompanyReferralRequest` store, verified-work-email, company-employee, sandbox, block, first-look and pending-state rules the person's own `POST /api/company-referrals/<id>/save` route uses; the body is `{ saved?: boolean }` defaulting to true; the same `{ requestId, saved }` answer; never another account's saved state)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/requests/<id>/save"));
      expect(line).toBeDefined();
      expect(line).toContain("`/requests/<id>/preview`, `/requests/<id>/save`, `/requests/<id>/evidence`");
      expect(line).toContain("The referrer save route covers saving or unsaving the grant owner's own pending referral request");
      expect(line).toContain("`POST /api/agent/v1/requests/<id>/save`");
      expect(line).toContain("the agent switch off returns 404");
      expect(line).toContain("400 `referrerSaveInvalid`");
      expect(line).toContain("403 `referrerSaveScope` without it");
      expect(line).toContain("403 `referrerSaveUnverified` without one");
      expect(line).toContain("neutral 404 `referrerSaveNotAvailable`");
      expect(line).toContain("409 `referrerSaveNotAvailable`");
      expect(line).toContain("503 `referrerSaveUnavailable`");
      expect(line).toContain("`{ requestId, saved }`");
      expect(line).toContain("private, no-store");
      expect(line).toContain("upsert/delete per (requestId, referrerId) pair");
      expect(line).toContain("audit log records only the outcome and the request id and saved flag, never the company domain, seeker, referrer identity, note or another account's row");
      expect(line).toContain("Claiming, reviewing, accepting, declining and one-click review have agent routes under the `send` scope and a verified work email (`POST /api/agent/v1/requests/:requestId/claim`, `POST /api/agent/v1/requests/:requestId/review` and `POST /api/agent/v1/requests/:requestId/one-click-review`), and the audit log records only the outcome, never candidate name, note, contact, attachments, status or company.");
      expect(line).not.toContain("Claiming, reviewing, accepting, declining and one-click review stay person-only");
      expect(line).not.toContain("one-click review and saving stay person-only");
    }
  });

  it("documents the agent referrer availability route and the truthful acting sentence in both files (D-443, D-1200000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("opening the grant owner's own referral capacity at their verified company through the grant surface (a verified work email and the `send` scope are required; the same 1-3 slots, oldest-first hand-over, D-034 charge at first visibility and slot-opened alerts the person's queue action uses)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/referrer/availability/open"));
      expect(line).toBeDefined();
      expect(line).toContain("`/referrer/inbox`, `/referrer/availability/open`");
      expect(line).toContain("The referrer availability route covers opening the grant owner's own referral capacity at their verified company");
      expect(line).toContain("`POST /api/agent/v1/referrer/availability/open` needs the `send` scope");
      expect(line).toContain("400 `referrerAvailabilitySlots`");
      expect(line).toContain("403 `referrerAvailabilityUnverified`");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("403 `referrerAvailabilityScope` without the `send` scope");
      expect(line).toContain("503 `referrerAvailabilityUnavailable`");
      expect(line).toContain("one-transaction `openCompanyReferralAvailability` store");
      expect(line).toContain("the audit log records only the outcome, never the company domain, request ids, counts, seeker identity or email");
      expect(line).toContain("Claiming, reviewing, accepting, declining and one-click review have agent routes under the `send` scope and a verified work email (`POST /api/agent/v1/requests/:requestId/claim`, `POST /api/agent/v1/requests/:requestId/review` and `POST /api/agent/v1/requests/:requestId/one-click-review`), and the audit log records only the outcome, never candidate name, note, contact, attachments, status or company.");
      expect(line).not.toContain("Claiming, reviewing, accepting, declining and one-click review stay person-only");
      expect(line).not.toContain("handoff and saving stay person-only");
      expect(line).not.toContain("saving and availability/open stay person-only");
    }
  });

  it("documents the agent referrer access route and the truthful acting sentence in both files (D-443, D-620000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading that person's own work-email verification verdict through the grant surface (any live grant; the same read model the referrer pages read: `verifiedCompanyAccess`, `workEmailDomain`, `companyName`, `companyInitials` and `reverifyRequired` when verified; read-only)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/referrer/access"));
      expect(line).toBeDefined();
      expect(line).toContain("`/referrer-impact/me`, `/referrer/access`");
      expect(line).toContain("The referrer access routes cover the person's own work-email access verdict");
      expect(line).toContain("`GET /api/agent/v1/referrer/access` returns the grant owner's own verdict");
      expect(line).toContain("any live grant");
      expect(line).toContain("referrerAccessUnavailable");
      expect(line).toContain("an unverified verdict is a valid 200 with `verifiedCompanyAccess: false` and null fields and never a 403");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("the audit log records only the outcome, never the domain, company, initials, verified boolean or reverifyRequired");
    }
  });

  it("documents the agent referrer private impact route and the truthful acting sentence in both files (D-443, D-610000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading that person's own private referral impact summary through the grant surface (any live grant; the same read model the `/referrer-home` private record card reads: reviewed, approved, introductions, interviews, offers and the replied-within-3-days percentage; verified work email required; read-only)");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/referrer-impact/me"));
      expect(line).toBeDefined();
      expect(line).toContain("`/referrer-impact/me`");
      expect(line).toContain("The referrer private impact routes cover the person's own private referral impact summary");
      expect(line).toContain("`GET /api/agent/v1/referrer-impact/me` returns the grant owner's own summary");
      expect(line).toContain("the same `{ summary: { reviewed, approved, introductions, interviews, offers, repliedWithin3DaysPct } }` shape the person's `/api/referrer-impact/me` route answers and the `/referrer-home` private record card reads");
      expect(line).toContain("repliedWithin3DaysPct` null until a decision exists");
      expect(line).toContain("read-only with no scope, no write and no share action");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("403 `referrerImpactMeUnverified` when the person has no verified work email");
      expect(line).toContain("503 `referrerImpactMeUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never the counts, the replied-within-3-days percentage or another account's row");
      expect(acting).toContain("it never acts as a referrer");
    }
  });

  it("documents the agent referrer impact-summary route and the truthful acting sentence in both files (D-443, D-560000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading that person's own private referral impact summary through the grant surface (any live grant; the same read model the `/referrer/impact` page reads: accepted referrals, introductions, active conversations, outcomes shared, pending and declined requests, unread messages, credits remaining and up to five recent accepted company domains; verified work email required; read-only)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/referrer/impact-summary"));
      expect(line).toBeDefined();
      expect(line).toContain("`/referrer/home`, `/referrer/impact-summary`");
      expect(line).toContain("The referrer impact summary routes cover the person's own private referral impact summary");
      expect(line).toContain("`GET /api/agent/v1/referrer/impact-summary` returns the grant owner's own private summary");
      expect(line).toContain("summarizeReferrerImpact");
      expect(line).toContain("verified work email required; read-only, no scope needed, no write or money action");
      expect(line).toContain("403 `referrerImpactUnverified`");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("503 `referrerImpactUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never the counts, unread messages, credits remaining or recent accepted ids, company domains or dates");
    }
  });

  it("documents the agent referrer preview route and the truthful acting sentence in both files (D-443, D-670000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading the anonymous preview of a pending referral request the grant owner can review through the grant surface (verified work email required; any live grant; the same strict fields the queue detail and referrer-pending conversation read: role, company identity, job function, seeker note, locked attachment type/size only, pinned work, decision deadline and poster rules/answers; read-only, never the seeker's name, file names, ids, storage URLs or another account's request)");
      expect(acting).toContain("it never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/requests/<id>/preview"));
      expect(line).toBeDefined();
      expect(line).toContain("`/requests/<id>/preview`");
      expect(line).toContain("The request preview route covers the anonymous preview of a pending referral request the grant owner (a verified referrer) can review");
      expect(line).toContain("`GET /api/agent/v1/requests/<id>/preview` returns the grant owner's own preview (any live grant; the same strict allow-listed fields the queue detail and referrer-pending conversation read: role, company identity, job function, seeker note, locked attachment type/size only, pinned work, decision deadline and poster rules/answers; read-only, no scope, no write, claim, accept, decline or review action)");
      expect(line).toContain("behind the same `getUnclaimedCompanyReferralPreview` authorization as the person's `/api/company-referrals/:requestId/preview` route");
      expect(line).toContain("D-022 24-hour first look");
      expect(line).toContain("D-517 rules stay with their poster");
      expect(line).toContain("it never returns the seeker's name, file names, file ids, storage URLs or another account's request");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("403 `referrerPreviewUnverified` when the person has no verified work email");
      expect(line).toContain("the same neutral 404 `referrerPreviewNotAvailable` for a malformed, blocked, foreign or unavailable request");
      expect(line).toContain("503 `referrerPreviewUnavailable` when the preview is unavailable");
      expect(line).toContain("the audit log records only the outcome, never the title, company, note, work items, attachments or rules");
    }
  });

  it("documents the agent referrer claim route and the truthful acting sentence in both files (D-443, D-940000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("claiming the grant owner's own pending referral request through the grant surface (a verified work email and the `send` scope are required; the same claim transaction, block check, first-look, expiry and 5-claim cap rules the person's queue uses; a claim opens no document access)");
      expect(acting).toContain("it never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/requests/<id>/claim"));
      expect(line).toBeDefined();
      expect(line).toContain("`/requests/<id>/claim`");
      expect(line).toContain("The referrer claim route covers claiming the grant owner's own pending referral request");
      expect(line).toContain("`POST /api/agent/v1/requests/:requestId/claim`");
      expect(line).toContain("verified work email required and the `send` scope required");
      expect(line).toContain("403 `referrerClaimScope` without `send`");
      expect(line).toContain("403 `referrerClaimUnverified` without a verified work email");
      expect(line).toContain("the same neutral 404 `referrerClaimNotAvailable` for a malformed, blocked or unavailable request");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("409 with the service's own message and `currentState` for the 5-claim cap and every state conflict");
      expect(line).toContain("503 `referrerClaimUnavailable`");
      expect(line).toContain("replays `replayed: true`");
      expect(line).toContain("a claim opens no document access (D-019(e))");
      expect(line).toContain("the audit log records only the outcome, never the company domain, seeker, role or note");
    }
  });

  it("documents the agent referrer handoff route and the truthful acting sentence in both files (D-443, D-3100000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("handing the grant owner's own claimed pending referral request to a verified colleague at the same company through the grant surface (the `send` scope and a verified work email are required; the same one-line note, exact work-email alias, employment, block, 5-claim-cap, claim-clock and notice rules the person's hand-off route enforce)");
      expect(acting).toContain("it never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/requests/<id>/handoff"));
      expect(line).toBeDefined();
      expect(line).toContain("`/requests/<id>/handoff`");
      expect(line).toContain("The referrer handoff route covers handing the grant owner's own claimed pending referral request to a verified colleague at the same company");
      expect(line).toContain("`POST /api/agent/v1/requests/:requestId/handoff`");
      expect(line).toContain("`send` scope and a verified work email are required");
      expect(line).toContain("404 when the agent switch or `REFER_HANDOFF_ENABLED` is off");
      expect(line).toContain("403 `referrerHandoffScope` without the `send` scope");
      expect(line).toContain("400 `referrerHandoffInvalid` for a malformed body");
      expect(line).toContain("403 `referrerHandoffUnverified` without a verified work email");
      expect(line).toContain("404 for `not_available` and `colleague_not_found` and 409 for `colleague_unavailable`, `colleague_at_capacity` and `already_handed`");
      expect(line).toContain("503 `{ code: \"unavailable\", error: referrerHandoffUnavailable }`");
      expect(line).toContain("a first hand-off returns 201 and an identical repeat replays 200 with `replayed: true` on the store's own `operationId` key and writes no second notice");
      expect(line).toContain("the audit log records only the outcome, never the colleague's email, the note, the request id or the seeker");
      expect(line).toContain("Claiming, reviewing, accepting, declining and one-click review have agent routes under the `send` scope and a verified work email (`POST /api/agent/v1/requests/:requestId/claim`, `POST /api/agent/v1/requests/:requestId/review` and `POST /api/agent/v1/requests/:requestId/one-click-review`), and the audit log records only the outcome, never candidate name, note, contact, attachments, status or company.");
      expect(line).not.toContain("Claiming, reviewing, accepting, declining and one-click review stay person-only");
      expect(line).not.toContain("handoff and saving stay person-only");
    }
  });

  it("documents the agent credit routes and the truthful acting sentence (D-443, D-904)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own referral balance, plan usage and credit history through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/credits/ledger"));
    expect(line).toBeDefined();
    expect(line).toContain("`/credits`");
    expect(line).toContain("`/credits/ledger`");
    expect(line).toContain("`GET /api/agent/v1/credits` returns the grant owner's own job-seeker summary");
    expect(line).toContain("`GET /api/agent/v1/credits/ledger` returns the grant owner's own job-seeker credit history");
    expect(line).toContain("optional `limit` from 1 to 100 (default 50)");
    expect(line).toContain("`role=referrer` receipts and every refund stay person-only");
    expect(line).toContain("an agent never charges a card or completes a payment");
  });

  it("documents the agent billing-receipts route and the truthful acting sentence (D-443, D-1200)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own payment receipts through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/billing/receipts"));
    expect(line).toBeDefined();
    expect(line).toContain("`/billing/receipts`");
    expect(line).toContain("`GET /api/agent/v1/billing/receipts` returns the grant owner's own job-seeker payment receipts");
    expect(line).toContain("newest first, the same settled `credited` or `refunded` rows the person's own `GET /api/billing/receipts?role=job_seeker` answers");
    expect(line).toContain("`id`, `provider`, `amount` in minor units, `currency`, `tokenCount`, `status`, `providerInvoiceId` and `createdAt`");
    expect(line).toContain("any live grant, read-only, no charge or credit movement");
    expect(line).toContain("never another account's receipt and never a `role=referrer` receipt");
    expect(line).toContain("`role=referrer` receipts and every refund stay person-only");
    expect(line).toContain("an agent never charges a card or completes a payment");
    expect(line).not.toContain("payment receipts and every purchase");
  });

  it("documents the agent employer-tools routes and the truthful acting sentence (D-443, D-1078)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own employer account, anonymized talent list, unlocked talent profile, opportunities and spend history through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/employer/account"));
    expect(line).toBeDefined();
    expect(line).toContain("`/employer/account`, `/employer/talent`, `/employer/talent/<displayRef>`, `/employer/talent/<displayRef>/intro`, `/employer/talent/<displayRef>/unlock`, `/employer/opportunities`, `/employer/opportunities/<opportunityId>/sponsor`, `/employer/spend-history`");
    expect(line).toContain("The employer-tools routes cover the person's own employer account, anonymized talent list, unlocked talent profile, opportunities and spend history");
    expect(line).toContain("`GET /api/agent/v1/employer/account` returns the grant owner's own employer account");
    expect(line).toContain("`{ account: null }` when the person has no employer account");
    expect(line).toContain("`GET /api/agent/v1/employer/talent` (`{ talent }` rows with `displayRef`, `headline`, `location`, `skills` and `isUnlocked`; optional `query` and `location` up to 120 characters each)");
    expect(line).toContain("`GET /api/agent/v1/employer/opportunities` (`{ opportunities }`) and `GET /api/agent/v1/employer/spend-history` (`{ spend }`)");
    expect(line).toContain("through the same store functions the person's `/api/employer/*` routes call");
    expect(line).toContain("Any live grant may read, read-only and no-store");
    expect(line).toContain("`403 {\"error\":\"Employer access is required\"}`");
    expect(line).toContain("employer writes need the `send` scope");
    expect(fullText.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/employer/account"))).toContain("The employer-tools routes cover the person's own employer account");
  });

  it("documents the agent employer talent-profile detail route and keeps the five person-only actions (D-85000)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own employer account, anonymized talent list, unlocked talent profile, opportunities and spend history through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    for (const body of [text, fullText]) {
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/api/agent/v1/employer/account"));
      expect(line).toBeDefined();
      expect(line).toContain("`/employer/talent/<displayRef>`");
      expect(line).toContain("`GET /api/agent/v1/employer/talent/<displayRef>` returns the grant owner's own unlocked talent profile snapshot");
      expect(line).toContain("`{ profile }` with the disclosed `headline`, `location`, `skills`, `experience` and `expertise` fields, each present only when the seeker shared it, plus the unlock's `unlockedAt` and `expiresAt`");
      expect(line).toContain("never a name, email, contact, displayRef or seeker user id");
      expect(line).toContain("through the same `resolveEmployerTalentRef` + `getUnlockedProfile` store the person's `GET /api/employer/talent/:displayRef` calls");
      expect(line).toContain("any live grant, read-only, no credit movement (the credit was spent at unlock)");
      expect(line).toContain("an approved employer only (403 for a non-employer or unapproved account), 404 `Talent profile not found` for an unknown or foreign ref, 402 `Unlock this profile with credits before viewing it` when no active consented unlock exists, 404 while the agent switch is off, and 503 when the store is unavailable");
      expect(line).toContain("employer writes need the `send` scope");
    }
  });

  it("documents the agent employer post-role route and keeps the five person-only actions (D-45000)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("posting that person's own urgent role through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    for (const body of [text, fullText]) {
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/api/agent/v1/employer/account"));
      expect(line).toBeDefined();
      expect(line).toContain("`POST /api/agent/v1/employer/opportunities` posts the grant owner's own urgent (`hiring_now`) role under their approved employer account and needs the `send` scope");
      expect(line).toContain("the body is only `roleTitle` (up to 180 characters), `targetRoleUrl` (up to 2,048) and optional `location` (up to 180) and `compensation` (up to 80)");
      expect(line).toContain("the same `readEmployerPosting` rules, D-022 posting allowance, expiry clock and `publishEmployerOpportunity` store as the person's `POST /api/employer/opportunities` apply, debiting no credits");
      expect(line).toContain("`201` no-store `{ opportunity }`");
      expect(line).toContain("`403 Employer access is required` for a non-employer or unapproved employer");
      expect(line).toContain("`400` with the store's own refusal sentence");
      expect(line).toContain("`503` when the store is unavailable");
      expect(line).toContain("`404` when the agent switch is off");
      expect(line).toContain("`403` `Posting a role needs the send scope.` without the `send` scope");
      expect(line).toContain("employer writes need the `send` scope");
    }
  });

  it("documents the agent employer talent-intro route and the five person-only actions (D-443, D-35000000)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("requesting an intro to that person's own unlocked talent profile through the grant surface (an approved employer account and the `send` scope are required; the same `resolveEmployerTalentRef` + `requestEmployerTalentIntro` store, notify-once and no-credit rules as the person's `/employer/talent` button)");
    expect(acting).toContain("never acts as a referrer");
    for (const body of [text, fullText]) {
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/api/agent/v1/employer/account"));
      expect(line).toBeDefined();
      expect(line).toContain("`/employer/talent/<displayRef>/intro`");
      expect(line).toContain("The employer talent-intro route covers requesting an intro to the grant owner's own unlocked talent profile");
      expect(line).toContain("`POST /api/agent/v1/employer/talent/<displayRef>/intro` needs the `send` scope and an approved employer account");
      expect(line).toContain("`201` no-store `{ requested: true }` on a new intro request and `200` no-store `{ requested: true }` when already on record");
      expect(line).toContain("`409 Unlock this profile before requesting an intro` when no active consented unlock exists");
      expect(line).toContain("`404 Talent profile not found`");
      expect(line).toContain("employer writes need the `send` scope");
      expect(line).not.toContain("requesting an intro, opening an employer account");
    }
  });

  it("documents the agent employer talent-unlock route and the remaining person-only actions (D-443, D-100000000)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("unlocking an anonymized talent profile for that person's own approved employer account through the grant surface (an approved employer account and the `send` scope are required; the same `resolveEmployerTalentRef` + `spendEmployerUnlockCredit` transaction, refusal mapping and notify-once rules as the person's `/employer/talent` unlock)");
    expect(acting).toContain("never acts as a referrer");
    for (const body of [text, fullText]) {
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/api/agent/v1/employer/account"));
      expect(line).toBeDefined();
      expect(line).toContain("`/employer/talent/<displayRef>/unlock`");
      expect(line).toContain("The employer talent-unlock route covers unlocking an anonymized talent profile for the grant owner's own approved employer account");
      expect(line).toContain("`POST /api/agent/v1/employer/talent/<displayRef>/unlock` needs the `send` scope");
      expect(line).toContain("an already-unlocked profile (`alreadyUnlocked`) spends nothing and sends no second notification");
      expect(line).toContain("`201` no-store `{ unlocked: true, remaining }` on a new unlock and `200` no-store `{ unlocked: true, remaining }` when already unlocked");
      expect(line).toContain("`402` `Not enough unlock credits` with `credits`");
      expect(line).toContain("`403 Employer access is required` for a non-employer or unapproved employer");
      expect(line).toContain("`403` `This agent cannot unlock talent profiles` without the `send` scope");
      expect(line).toContain("`404 Talent profile not found`");
      expect(line).toContain("`409` `Open an employer account before unlocking talent`");
      expect(line).toContain("`503` `employerTalentUnlockUnavailable`");
      expect(line).toContain("`404` when the agent switch is off");
      expect(line).toContain("the audit log records only the outcome and the remaining credit count");
      expect(line).toContain("employer writes need the `send` scope");
      expect(line).not.toContain("unlocking a profile, buying unlock credits");
    }
  });

  it("documents the agent employer account-open route and keeps the remaining person-only actions (D-800000000)", () => {
    for (const body of [text, fullText]) {
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/api/agent/v1/employer/account"));
      expect(line).toBeDefined();
      expect(line).toContain("The employer account-open route covers opening or updating the grant owner's own employer account");
      expect(line).toContain("`POST /api/agent/v1/employer/account` needs the `send` scope");
      expect(line).toContain("`201` no-store `{ account }`");
      expect(line).toContain("`400` `Add your company name and use your verified sign-in email for employer review.`");
      expect(line).toContain("`400` `Add your company name for employer review`");
      expect(line).toContain("`400` `Use your verified sign-in email for employer review`");
      expect(line).toContain("`403` `Opening an employer account needs the send scope.`");
      expect(line).toContain("`503` `Opening your employer account is unavailable right now. Try again in a moment.`");
      expect(line).toContain("`404` when the agent switch is off");
      expect(line).toContain("re-opens approval and revokes active unlocks through the same transaction");
      expect(line).toContain("the audit log records only the outcome");
      expect(line).toContain("employer writes need the `send` scope");
      expect(line).not.toContain("opening an employer account");
    }
  });

  it("documents the agent employer ATS-connection routes and the person-only sentence without them (D-443, D-2000000000)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("never acts as a referrer");
    for (const body of [text, fullText]) {
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/api/agent/v1/employer/account"));
      expect(line).toBeDefined();
      expect(line).toContain("`/employer/ats/connections`");
      expect(line).toContain("`/employer/ats/connections/<connectionId>/disconnect`");
      expect(line).toContain("The employer ATS-connection routes cover the grant owner's own employer ATS connections");
      expect(line).toContain("`GET /api/agent/v1/employer/ats/connections` lists them");
      expect(line).toContain("`POST /api/agent/v1/employer/ats/connections` connects or reconnects one (`201` no-store `{ connection }`");
      expect(line).toContain("`POST /api/agent/v1/employer/ats/connections/<connectionId>/disconnect` revokes one (`200` no-store `{ connection }`)");
      expect(line).toContain("never `credentialRef`, `companyId` or the credential");
      expect(line).toContain("`403` `Managing ATS connections needs the send scope.` without it");
      expect(line).toContain("`403` `You don't have access to do that.` (code `forbidden`)");
      expect(line).toContain("`403 Employer access is required`");
      expect(line).toContain("`404` `That ATS connection was not found.`");
      expect(line).toContain("`503` `The ATS connections are unavailable right now. Try again in a moment.`");
      expect(line).toContain("the audit log records only the outcome and, for a connect, the provider — never the credential, workspace id, company domain, consent email or connection id");
      expect(line).toContain("employer writes need the `send` scope");
      expect(line).not.toContain("ATS connections stay in the person's own signed-in session");
      expect(line).not.toContain("opening an employer account");
    }
  });

  it("documents the agent employer sponsorship route and the remaining person-only actions (D-7000000000)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("sponsoring that person's own urgent role through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    for (const body of [text, fullText]) {
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/api/agent/v1/employer/account"));
      expect(line).toBeDefined();
      expect(line).toContain("`/employer/opportunities/<opportunityId>/sponsor`");
      expect(line).toContain("The employer sponsorship route covers sponsoring the grant owner's own urgent role with prepaid unlock credits");
      expect(line).toContain("`POST /api/agent/v1/employer/opportunities/<opportunityId>/sponsor` needs the `send` scope and an approved employer account");
      expect(line).toContain("the same `sponsorCompanyOpportunity` transaction the person's `POST /api/employer/opportunities/:opportunityId/sponsor` uses");
      expect(line).toContain("the body is only `{ tier }` (`featured` for 7 days or `spotlight` for 30 days)");
      expect(line).toContain("the required `Idempotency-Key` header");
      expect(line).toContain("`replayed: true`, `200`");
      expect(line).toContain("`201` no-store `{ sponsorship }`");
      expect(line).toContain("`403` `Sponsoring a role needs the send scope.` without the `send` scope");
      expect(line).toContain("`403` `Employer access is required` for a non-employer or unapproved employer");
      expect(line).toContain("`503` `Paid placement is paused right now. Nothing was charged — please try again later.` while paid placement is paused (nothing charged)");
      expect(line).toContain("`400` `Invalid opportunity reference`");
      expect(line).toContain("`400` `Choose a featured or spotlight sponsorship tier`");
      expect(line).toContain("`428` `A valid Idempotency-Key header is required`");
      expect(line).toContain("`503` `Sponsoring this role is unavailable right now. Try again in a moment.`");
      expect(line).toContain("`404` when the agent switch is off");
      expect(line).toContain("the audit log records only the outcome and tier, never the opportunity id, title, company domain, credits, owner id or idempotency key");
      expect(line).toContain("employer writes need the `send` scope");
    }
  });

  it("documents the agent employer unlock-credit purchase route and the truthful person-only sentence (D-443, D-200000000000)", () => {
    for (const body of [text, fullText]) {
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/api/agent/v1/employer/account"));
      expect(line).toBeDefined();
      expect(line).toContain("`/employer/unlock-credits/purchase`");
      expect(line).toContain("The employer unlock-credit purchase route covers preparing a prepaid unlock-credit Razorpay order for the grant owner's own approved employer account");
      expect(line).toContain("`POST /api/agent/v1/employer/unlock-credits/purchase` needs the `send` scope");
      expect(line).toContain("`Idempotency-Key` intent binding");
      expect(line).toContain("the body only `{ pack }` (`starter`, `growth`, or `scale`) and a required `Idempotency-Key` header of 16 to 64 printable characters");
      expect(line).toContain("`200` no-store `{ orderId, amount, currency, keyId, pack, credits }` on a fresh order (with `replayed: true` for an already-bound intent and `reconciled: true` for one bound from a single provider order)");
      expect(line).toContain("`202` no-store `{ status: \"creating\", retryAfterSeconds: 5 }`");
      expect(line).toContain("`409` `Checkout requires review before retry` on a blocked intent");
      expect(line).toContain("`409` `Checkout requires payment reconciliation` for multiple provider orders");
      expect(line).toContain("`400` `Choose the starter, growth, or scale credit pack`");
      expect(line).toContain("`428` `A valid Idempotency-Key header is required`");
      expect(line).toContain("`403 Employer access is required` for a non-employer or unapproved employer");
      expect(line).toContain("`403` `Buying unlock credits needs the send scope.` without the `send` scope");
      expect(line).toContain("`503` `Razorpay is not configured`");
      expect(line).toContain("`502` `We could not start the Razorpay checkout. Try again shortly.`");
      expect(line).toContain("`503` `employerUnlockCreditsUnavailable` (`Buying unlock credits is unavailable right now. Try again in a moment.`)");
      expect(line).toContain("`404` when the agent switch is off");
      expect(line).toContain("no card data reaches the route or the agent");
      expect(line).toContain("the audit log records only the outcome and the pack");
      expect(line).toContain("employer writes need the `send` scope");
      expect(line).not.toContain("buying unlock credits stay in the person's own signed-in session");
      expect(line).not.toContain("sponsoring a role stays in the person's own signed-in session");
    }
  });

  it("documents the agent subscription-cancel route and the truthful person-only sentence (D-443, D-1097)", () => {
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/subscription-cancel"));
    expect(line).toBeDefined();
    expect(line).toContain("`/subscription-cancel`");
    expect(line).toContain("`POST /api/agent/v1/subscription-cancel` needs the `send` scope");
    expect(line).toContain("acts on the grant owner's own seeker plan");
    expect(line).toContain("same active-plan and once-only rules as the person's own route");
    expect(line).toContain("`{ status: \"non_renewing\", currentTermEnd }`");
    expect(line).toContain("a retry on an already non-renewing plan changes nothing");
    expect(line).toContain("a 404 when there is no active subscription");
    expect(line).toContain("a 503 when the provider is unavailable");
    expect(line).toContain("refund stay person-only");
    expect(line).not.toContain("plan change stay person-only");
  });

  it("documents the agent verified-history routes and the truthful acting sentence (D-443, D-1074)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own verified work history and creating or revoking its share link through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/verified-history/share/revoke"));
    expect(line).toBeDefined();
    expect(line).toContain("`/verified-history`");
    expect(line).toContain("`/verified-history/share`");
    expect(line).toContain("`/verified-history/share/revoke`");
    expect(line).toContain("`GET /api/agent/v1/verified-history` returns the grant owner's own verified work history and share state");
    expect(line).toContain("`POST /api/agent/v1/verified-history/share` needs the `send` scope");
    expect(line).toContain("`expiresInDays` 7, 30 or 90 (default 30)");
    expect(line).toContain("409 `no_verified_history`");
    expect(line).toContain("`POST /api/agent/v1/verified-history/share/revoke` needs the `send` scope");
    expect(line).toContain("the share link shows only employer names and verified date ranges, expires and can be revoked at once");
    expect(line).toContain("404 when the agent switch is off");
    expect(line).toContain("never an employer name, verified date, share URL or token");
  });

  it("documents the agent impact-card route and the truthful acting sentence (D-443, D-9400)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own aggregate impact card through the grant surface");
    expect(acting).toContain("any live grant");
    expect(acting).toContain("impactCardPayloadSchema");
    expect(acting).toContain("{ state: \"insufficient\" }");
    expect(acting).toContain("SHARE_IMPACT_CARD_ENABLED");
    expect(acting).toContain("read-only, no share action");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/impact-card"));
    expect(line).toBeDefined();
    expect(line).toContain("`/impact-card`");
    expect(line).toContain("`GET /api/agent/v1/impact-card` returns the grant owner's own impact card");
    expect(line).toContain("any live grant");
    expect(line).toContain("impactCardPayloadSchema");
    expect(line).toContain("SHARE_IMPACT_CARD_ENABLED");
    expect(line).toContain("404 when the agent switch or the card switch is off");
    expect(line).toContain("503 `impactCardUnavailable`");
    expect(line).toContain("never the screen name, company, link path, counts or stats");
  });

  it("documents the agent referrer Slack webhook routes and the truthful acting sentence in both files (D-443, D-430000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading and changing that person's own referrer Slack review-alert delivery through the grant surface (any live grant reads the connection status; connecting or disconnecting needs the `send` scope; a verified work email is required; the webhook URL is never returned or audited)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/referrer/slack-webhook"));
      expect(line).toBeDefined();
      expect(line).toContain("`/referrer/slack-webhook`, `/impact-card`, `/referrer-record`");
      expect(line).toContain("The referrer Slack webhook routes cover the person's own referrer Slack review-alert delivery");
      expect(line).toContain("`GET /api/agent/v1/referrer/slack-webhook` returns the grant owner's own connection status as `{ connected, active }`");
      expect(line).toContain("any live grant");
      expect(line).toContain("`PUT /api/agent/v1/referrer/slack-webhook` needs the `send` scope");
      expect(line).toContain("`DELETE /api/agent/v1/referrer/slack-webhook` needs the `send` scope");
      expect(line).toContain("isValidSlackIncomingWebhookUrl");
      expect(line).toContain("403 `referrerSlackWebhookUnverified`");
      expect(line).toContain("403 `referrerSlackWebhookScope`");
      expect(line).toContain("Use a valid Slack incoming-webhook URL (https://hooks.slack.com/...)");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("503 `referrerSlackWebhookUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never the webhook URL, hint, company or review link");
    }
  });

  it("documents the agent referrer-record route and the truthful acting sentence in both files (D-443, D-300000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading that person's own private referral record through the grant surface (any live grant; the same strict `referrerRecordResponseSchema` the `/referrer/impact` page reads; verified work email required; read-only)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/referrer-record"));
      expect(line).toBeDefined();
      expect(line).toContain("`/impact-card`, `/referrer-record`");
      expect(line).toContain("The referrer-record routes cover the person's own private referral record");
      expect(line).toContain("`GET /api/agent/v1/referrer-record` returns the grant owner's own referral record");
      expect(line).toContain("any live grant");
      expect(line).toContain("referrerRecordResponseSchema");
      expect(line).toContain("403 `referrerRecordUnverified`");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("503 `referrerRecordUnavailable`");
      expect(line).toContain("never a request id, role title, company, state, outcome, bonus or waiting demand");
    }
  });

  it("documents the agent referrer continuity routes and the truthful acting sentence in both files (D-443, AGENT-ACT-referrer-continuity)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading that person's own referral continuity record and an owned continuity operation through the grant surface (any live grant; the same strict `continuityStateSchema` and `continuityOperationResponseSchema` the person's own `/api/account/referrer-continuity` routes read: personal login status, employment state, company identity and initials, employment version, whether employment can be changed and the accepted and referred history, never an email, credential or proof; read-only; linking a personal login, changing employment, recording a gap and cancelling stay in the person's own signed-in session)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/referrer-continuity"));
      expect(line).toBeDefined();
      expect(line).toContain("`/referrer/thank-yous`, `/referrer-continuity`, `/referrer-continuity/operations/<id>`, `/wall-link`");
      expect(line).toContain("The referrer continuity routes cover the grant owner's own referral continuity record");
      expect(line).toContain("`GET /api/agent/v1/referrer-continuity` returns the grant owner's own continuity state");
      expect(line).toContain("`GET /api/agent/v1/referrer-continuity/operations/<id>` returns the grant owner's own continuity operation");
      expect(line).toContain("any live grant");
      expect(line).toContain("continuityStateSchema");
      expect(line).toContain("continuityOperationResponseSchema");
      expect(line).toContain("404 `not_available`");
      expect(line).toContain("404 when the agent switch or `REFERRER_CONTINUITY_ENABLED` is off");
      expect(line).toContain("503 `continuityUnavailable`");
      expect(line).toContain("linking a personal login, changing employment, recording a gap and cancelling stay in the person's own signed-in session");
      expect(line).toContain("the audit log records only the outcome, never an email, company, proof or operation detail");
    }
  });

  it("documents the agent referrer thank-you wall route and the truthful acting sentence in both files (D-443, D-410000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading that person's own private thank-you wall through the grant surface (any live grant; the same `referrerThankYouWallSchema` the `/referrer-home` wall reads: only notes seekers chose to share, blocked pairs hidden, verified work email required; read-only, private to that referrer)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/referrer/thank-yous"));
      expect(line).toBeDefined();
      expect(line).toContain("`/referrer/thank-yous`");
      expect(line).toContain("The referrer thank-you wall routes cover the person's own private thank-you wall");
      expect(line).toContain("`GET /api/agent/v1/referrer/thank-yous` returns the grant owner's own thank-you wall");
      expect(line).toContain("any live grant");
      expect(line).toContain("referrerThankYouWallSchema");
      expect(line).toContain("403 `referrerThankYousUnverified`");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("503 `referrerThankYousUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never the note text, seeker name, role title, count or total");
    }
  });

  it("documents the agent referrer bonus-tracker route and the truthful acting sentence in both files (D-443, D-310000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading that person's own private referral tracker and their employer's published referral bonus through the grant surface (any live grant; the same strict `referrerBonusTrackerResponseSchema` the `/referrer-home` tracker reads; verified work email required; read-only)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/referrer/bonus-tracker"));
      expect(line).toBeDefined();
      expect(line).toContain("`/impact-card`, `/referrer-record`, `/referrer/bonus-tracker`");
      expect(line).toContain("The referrer bonus-tracker routes cover the person's own private referral tracker");
      expect(line).toContain("`GET /api/agent/v1/referrer/bonus-tracker` returns the grant owner's own referral tracker");
      expect(line).toContain("any live grant");
      expect(line).toContain("referrerBonusTrackerResponseSchema");
      expect(line).toContain("read-only with no write or share action");
      expect(line).toContain("403 `referrerBonusTrackerUnverified`");
      expect(line).toContain("404 when the agent switch or the bonus switch is off");
      expect(line).toContain("503 `referrerBonusTrackerUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never the tracker counts, company domain, bonus amount, currency, scope, source or checked date");
    }
  });

  it("documents the agent wall-link routes and the truthful acting sentence (D-443, D-5000)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading and managing that person's own public referrals link through the grant surface");
    expect(acting).toContain("any live grant reads it");
    expect(acting).toContain("turning it on, editing it or revoking it needs the `send` scope");
    expect(acting).toContain("a verified work email is required");
    expect(acting).toContain("the public page and its posts stay public, read-only and separate");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/wall-link/revoke"));
    expect(line).toBeDefined();
    expect(line).toContain("`/wall-link`");
    expect(line).toContain("`/wall-link/revoke`");
    expect(line).toContain("`GET /api/agent/v1/wall-link` returns the grant owner's own settings");
    expect(line).toContain("wallReferrerLinkManageSchema");
    expect(line).toContain("`enabled`, `url`, `shareLine`, `showFirstName`, `companyName`");
    expect(line).toContain("`PUT /api/agent/v1/wall-link` needs the `send` scope");
    expect(line).toContain("enabling an inactive link mints a fresh link, editing keeps the active link");
    expect(line).toContain("`POST /api/agent/v1/wall-link/revoke` needs the `send` scope");
    expect(line).toContain("403 `wallLinkVerifiedOnly`");
    expect(line).toContain("400 `wallLinkInvalid`");
    expect(line).toContain("503 `wallLinkUnavailable`");
    expect(line).toContain("404 when the agent switch is off");
    expect(line).toContain("never the share line, token, URL, company or posts");
    expect(line).toContain("never another person's link, token, company or posts");
    expect(line).toContain("nothing is posted to LinkedIn");
    expect(line).toContain("no counts, requests or seekers appear");
    expect(line).toContain("the person's own public-sharing setting, not a referrer review action");
  });

  it("documents the agent referral-drive routes and the truthful acting sentence (D-443, D-87000)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("publishing, reading, co-hosting and closing that person's own referral drives through the grant surface");
    expect(acting).toContain("any live grant lists and reads the public drives");
    expect(acting).toContain("publishing one, joining a colleague as co-host and closing the drive need the `send` scope");
    expect(acting).toContain("the same verified work email, company-employee and attestation rules as the person's /api/drives routes");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/drives/<slug>/close"));
    expect(line).toBeDefined();
    expect(line).toContain("`/drives`, `/drives/<slug>`, `/drives/co-host`, `/drives/<slug>/close`");
    expect(line).toContain("The referral-drive routes cover the person's own 30-day referral drives");
    expect(line).toContain("`GET /api/agent/v1/drives` returns the same public active drives as the public wall read");
    expect(line).toContain("`GET /api/agent/v1/drives/<slug>` returns one public drive");
    expect(line).toContain("`POST /api/agent/v1/drives` needs the `send` scope");
    expect(line).toContain("`referralDriveCreateSchema` body (title, team summary, 1-10 roles, `publishAttestation: true` and a versioned RFC-UUID `idempotencyKey`)");
    expect(line).toContain("409 `referralDriveConflict`");
    expect(line).toContain("400 `referralDriveInvalid`");
    expect(line).toContain("403 `referralDriveVerifiedOnly`");
    expect(line).toContain("`POST /api/agent/v1/drives/co-host` needs the `send` scope");
    expect(line).toContain("201 `{ slug, coHost: true }`");
    expect(line).toContain("`POST /api/agent/v1/drives/<slug>/close` needs the `send` scope");
    expect(line).toContain("200 `{ slug, state: \"closed\" }`");
    expect(line).toContain("404 `referralDriveNotFound`");
    expect(line).toContain("503 `referralDriveUnavailable`");
    expect(line).toContain("404 when the agent switch or the referral-drives switch is off");
    expect(line).toContain("never the title, team summary, roles, person, email, token or URL");
    expect(line).toContain("no actor ids, emails, co-host list or money fields");
    expect(line).toContain("never another person's drive");
    expect(fullText).toContain("The referral-drive routes cover the person's own 30-day referral drives");
  });

  it("documents the agent referral-link routes and the truthful acting sentence (D-443, D-80001)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading and managing that person's own personal referral link through the grant surface");
    expect(acting).toContain("naming its screen name, pausing it and resuming it need the `send` scope");
    expect(acting).toContain("a verified company email is required");
    expect(acting).toContain("REQUEST_INBOX_LINK_ENABLED");
    expect(acting).toContain("the link code, alias, screen name, company domain and URL never enter the audit log");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/referral-link/resume"));
    expect(line).toBeDefined();
    expect(line).toContain("`/referral-link`");
    expect(line).toContain("`/referral-link/screen-name`");
    expect(line).toContain("`/referral-link/pause`");
    expect(line).toContain("`/referral-link/resume`");
    expect(line).toContain("`GET /api/agent/v1/referral-link` returns the grant owner's own link");
    expect(line).toContain("`GET /api/referrer-fast-track/me`");
    expect(line).toContain("`PUT /api/agent/v1/referral-link/screen-name` needs the `send` scope");
    expect(line).toContain("`screenNameInputSchema`");
    expect(line).toContain("`POST /api/agent/v1/referral-link/pause` needs the `send` scope");
    expect(line).toContain("`POST /api/agent/v1/referral-link/resume` needs the `send` scope");
    expect(line).toContain("`REQUEST_INBOX_LINK_ENABLED` off returns 404 on screen-name and resume");
    expect(line).toContain("400 `referralLinkInvalid`");
    expect(line).toContain("403 `referralLinkScope`");
    expect(line).toContain("503 `referralLinkUnavailable`");
    expect(line).toContain("never the link code, vanity alias, screen name, company domain or URL");
    expect(line).toContain("never another account's link");
  });

  it("documents the agent own-employer-domains route and the truthful acting sentence (D-443, D-121000)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own verified employer domains through the grant surface");
    expect(acting).toContain("any live grant reads them");
    expect(acting).toContain("domains only, never an address");
    expect(acting).toContain("used to leave the person's own employer out of warm matches");
    expect(acting).toContain("404 when the agent switch or the warm-path switch is off");
    expect(acting).toContain("503 `ownEmployerDomainsUnavailable`");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/account/own-employer-domains"));
    expect(line).toBeDefined();
    expect(line).toContain("`/account/own-employer-domains`");
    expect(line).toContain("`GET /api/agent/v1/account/own-employer-domains` returns the grant owner's own verified work-email domains");
    expect(line).toContain("any live grant");
    expect(line).toContain("domains only, never an address");
    expect(line).toContain("used to leave the person's own employer out of warm matches");
    expect(line).toContain("warmOwnDomainsResponseSchema");
    expect(line).toContain("404 when the agent switch or the warm-path switch is off");
    expect(line).toContain("503 `ownEmployerDomainsUnavailable`");
    expect(line).toContain("never a domain");
  });

  it("documents the agent giving-card routes and the truthful acting sentence (D-443, D-95000)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading and changing that person's own giving-card settings through the grant surface");
    expect(acting).toContain("any live grant reads it");
    expect(acting).toContain("changing it needs the `send` scope");
    expect(acting).toContain("a verified work email is required");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/giving-card"));
    expect(line).toBeDefined();
    expect(line).toContain("`/giving-card`");
    expect(line).toContain("`GET /api/agent/v1/giving-card` returns the grant owner's own settings, card counts and share URL");
    expect(line).toContain("givingCardOwnerResponseSchema");
    expect(line).toContain("`PUT /api/agent/v1/giving-card` needs the `send` scope");
    expect(line).toContain("replaces the same settings as **Save giving card** on `/referrer/impact`");
    expect(line).toContain("403 `givingCardVerifiedOnly`");
    expect(line).toContain("400 `givingCardInvalid`");
    expect(line).toContain("403 `givingCardScope`");
    expect(line).toContain("503 `givingCardUnavailable`");
    expect(line).toContain("404 when the agent switch is off");
    expect(line).toContain("never card counts or the share URL");
    expect(line).toContain("never reaches another person's card and never writes the public card");
  });

  it("documents the agent giving-card request route and the truthful acting sentence (D-443, D-675000)", () => {
    for (const [name, body] of [["llms.txt", text], ["llms-full.txt", fullText]] as const) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting, name).toBeDefined();
      expect(acting).toContain("reading the giving card beside the referrer's name on that person's own accepted referral request through the grant surface");
      expect(acting).toContain("givingCardPublicResponseSchema");
      expect(acting).toContain("404 `givingCardNotAvailable`");
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/giving-card"));
      expect(line, name).toBeDefined();
      expect(line).toContain("`/requests/<id>/giving-card`");
      expect(line).toContain("The giving-card request route covers the card beside the referrer's name");
      expect(line).toContain("`GET /api/agent/v1/requests/<requestId>/giving-card` returns the same strict `givingCardPublicResponseSchema`");
      expect(line).toContain("the request must be the grant owner's own post-approval request");
      expect(line).toContain("enabled && showBesideName");
      expect(line).toContain("404 `givingCardNotAvailable`");
      expect(line).toContain("400 `Invalid referral reference`");
      expect(line).toContain("503 `givingCardUnavailable`");
      expect(line).toContain("the audit log records only the outcome and the request id, never the card counts or `asOf`");
      expect(line).toContain("never reaches another person's card and never writes the public card");
    }
  });

  it("documents the agent opportunity-wall routes and the truthful acting sentence (D-443, D-49500)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading, sharing and managing that person's own Opportunity Wall openings through the grant surface");
    expect(acting).toContain("any live grant reads their own openings and last rules");
    expect(acting).toContain("sharing a role, editing rules, renewing or closing needs the `send` scope");
    expect(acting).toContain("a verified work email is required to post or manage");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/opportunities/<id>/close"));
    expect(line).toBeDefined();
    expect(line).toContain("`/opportunities`");
    expect(line).toContain("`/opportunities/mine`");
    expect(line).toContain("`/opportunities/last-rules`");
    expect(line).toContain("`/opportunities/<id>/rules`");
    expect(line).toContain("`/opportunities/<id>/renew`");
    expect(line).toContain("`GET /api/agent/v1/opportunities/mine` returns the grant owner's own openings");
    expect(line).toContain("myOpportunitiesResponseSchema");
    expect(line).toContain("`POST /api/agent/v1/opportunities` needs the `send` scope");
    expect(line).toContain("same fields, posting allowance, validated role link and rules check");
    expect(line).toContain("`PUT /api/agent/v1/opportunities/<id>/rules` needs the `send` scope");
    expect(line).toContain("`POST /api/agent/v1/opportunities/<id>/renew` and `POST /api/agent/v1/opportunities/<id>/close` need the `send` scope");
    expect(line).toContain("403 `opportunityWallScope`");
    expect(line).toContain("403 `opportunityWallVerifiedOnly`");
    expect(line).toContain("400 `opportunityWallInvalid`");
    expect(line).toContain("404 `opportunityWallNotFound`");
    expect(line).toContain("503 `opportunityWallUnavailable`");
    expect(line).toContain("404 when the agent switch is off");
    expect(line).toContain("never the role title, link, location, pay or company");
    expect(line).toContain("never another person's openings and no new scope");
  });

  it("documents the agent wall careers-picks routes and the truthful acting sentence (D-443, AGENT-ACT-wall-careers-picks)", () => {
    for (const [name, body] of [["llms.txt", text], ["llms-full.txt", fullText]] as const) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting, name).toBeDefined();
      expect(acting).toContain("reading the grant owner's verified employer's open careers roles and ticking or unticking one for the opportunity wall through the grant surface");
      expect(acting).toContain("ticking or unticking needs the `send` scope");
      expect(acting).toContain("a verified work email is required");
      expect(acting).toContain("same employer-policy answer, one live post per job, 25-open-post cap, closed-job handling and 30-day expiry as `/referrer-home`");
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/wall/careers-jobs"));
      expect(line, name).toBeDefined();
      expect(line).toContain("`/wall/careers-jobs`");
      expect(line).toContain("`/wall/careers-jobs/<jobId>/tick`");
      expect(line).toContain("`/wall/careers-jobs/<jobId>/untick`");
      expect(line).toContain("`GET /api/agent/v1/wall/careers-jobs` returns the grant owner's own verified employer's open careers roles");
      expect(line).toContain("wallCareersPicksResponseSchema");
      expect(line).toContain("`POST /api/agent/v1/wall/careers-jobs/<jobId>/tick` needs the `send` scope");
      expect(line).toContain("wallCareersPicksTickRequestSchema");
      expect(line).toContain("wallCareersPicksTickResponseSchema");
      expect(line).toContain("`POST /api/agent/v1/wall/careers-jobs/<jobId>/untick` needs the `send` scope");
      expect(line).toContain("wallCareersPicksUntickResponseSchema");
      expect(line).toContain("403 `employer_policy_no`");
      expect(line).toContain("403 `not_your_company_job`");
      expect(line).toContain("409 `job_closed`");
      expect(line).toContain("409 `job_unavailable`");
      expect(line).toContain("404 `job_not_found`");
      expect(line).toContain("409 `open_post_cap`");
      expect(line).toContain("403 `wallCareersPicksVerifiedOnly`");
      expect(line).toContain("400 `wallCareersPicksInvalid`");
      expect(line).toContain("400 `invalid_job`");
      expect(line).toContain("403 `wallCareersPicksScope`");
      expect(line).toContain("503 `wallCareersPicksUnavailable`");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("never the role title, job id, company or count");
      expect(line).toContain("never another account's company, role or post and no new scope");
    }
  });

  it("documents the agent supply-rewards route and the truthful acting sentence (D-443)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own referral-reward summary through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/supply-rewards"));
    expect(line).toBeDefined();
    expect(line).toContain("`/supply-rewards`");
    expect(line).toContain("`GET /api/agent/v1/supply-rewards` returns the grant owner's own summary");
    expect(line).toContain("`{ summary }`");
    expect(line).toContain("verifiedReferrersBroughtIn, pendingFirstDecisionCount, peopleHelpedByThem, activeRewardRequestsRemaining, nextExpiresAt, monthlyCompaniesUnlocked and monthlyCompaniesCap");
    expect(line).toContain("three-per-company, three-companies-a-month and 90-day rules");
    expect(line).toContain("any live grant, read-only");
    expect(line).toContain("no invitation, employee or per-grant identity");
    expect(line).toContain("no cash value, not refundable, transferable or convertible");
    expect(line).toContain("when the supply-reward switch is off it returns 404");
    expect(line).toContain("claiming or changing rewards stays in the person's own signed-in session");
  });

  it("documents the agent trust-score route and the truthful acting sentence (D-443)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own private referral score and review prompts through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/trust-score"));
    expect(line).toBeDefined();
    expect(line).toContain("`/trust-score`");
    expect(line).toContain("`GET /api/agent/v1/trust-score` returns the grant owner's own seeker score block");
    expect(line).toContain("the same score, band, ratioLabel, checks and summary the `/ask` and `/requests` card shows");
    expect(line).toContain("any live grant, read-only, `private, no-store`");
    expect(line).toContain("never the referrer score block, never another person's score and never a ranking");
  });

  it("documents the agent quote route and the truthful acting sentence (D-443, AGENT-ACT-quote)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading the pre-send quote for a job link, catalog job or opportunity through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("`/quote`"));
    expect(line).toBeDefined();
    expect(line).toContain("`/quote`");
    expect(line).toContain("`GET /api/agent/v1/quote` needs the `lookup` scope");
    expect(line).toContain("accepts `url`, `catalogJobId` or `opportunityId`");
    expect(line).toContain("returns the same strict quote the person's ask form shows (the banded allocation when banded sales is on, the legacy level/cost otherwise)");
    expect(line).toContain("read-only — sending and spending stay on the existing draft/send routes");
  });

  it("documents the agent developer-apps routes and the truthful acting sentence (D-443, D-929)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("managing that person's own developer apps (listing, registering, reading, updating the webhook of and submitting them) through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/developer-apps/<id>/submit"));
    expect(line).toBeDefined();
    expect(line).toContain("`/developer-apps`");
    expect(line).toContain("`/developer-apps/<id>`");
    expect(line).toContain("`/developer-apps/<id>/webhook`");
    expect(line).toContain("`/developer-apps/<id>/submit`");
    expect(line).toContain("`GET /api/agent/v1/developer-apps` returns the grant owner's own apps");
    expect(line).toContain("`POST /api/agent/v1/developer-apps` needs the `send` scope");
    expect(line).toContain("`GET /api/agent/v1/developer-apps/<id>` returns one of the grant owner's own apps");
    expect(line).toContain("`PUT /api/agent/v1/developer-apps/<id>/webhook` needs the `send` scope");
    expect(line).toContain("`POST /api/agent/v1/developer-apps/<id>/submit` needs the `send` scope");
    expect(line).toContain("same validation, plan gate and terms rules as the person's own `/developer-console` route");
    expect(line).toContain("the audit log records only the app id, never the app's name, description, website, redirect URLs, webhook URL or client id");
    expect(line).toContain("never a client secret");
  });

  it("documents the agent connected-assistants routes and the truthful acting sentence (D-443, D-2311)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("listing and disconnecting that person's own connected assistants, listing and revoking their personal API tokens and reading their assistant activity through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/assistants/connections/<id>"));
    expect(line).toBeDefined();
    expect(line).toContain("`/assistants/connections`");
    expect(line).toContain("`/assistants/connections/<id>`");
    expect(line).toContain("`/assistants/tokens`");
    expect(line).toContain("`/assistants/tokens/<id>`");
    expect(line).toContain("`/assistants/activity`");
    expect(line).toContain("`GET /api/agent/v1/assistants/connections` returns the grant owner's own connected assistants");
    expect(line).toContain("`DELETE /api/agent/v1/assistants/connections/<id>` needs the `send` scope");
    expect(line).toContain("`GET /api/agent/v1/assistants/tokens` returns the grant owner's own personal API tokens");
    expect(line).toContain("never the plaintext token");
    expect(line).toContain("`DELETE /api/agent/v1/assistants/tokens/<id>` needs the `send` scope");
    expect(line).toContain("`GET /api/agent/v1/assistants/activity` returns the grant owner's own assistant activity");
    expect(line).toContain("Connecting an assistant, creating a personal API token and the approvals queue stay in the person's own signed-in session");
    expect(line).toContain("the audit log records only the operation and the connection or token id, never a token prefix or plaintext");
  });

  it("documents the agent assistant access route and the truthful acting sentence in both files (D-443, D-630000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading that person's own assistant access and plan readout through the grant surface (any live grant; the same read model the `/assistants` page reads: `plan`, `planLabel`, `tier` and `hasAccess`; read-only)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/assistants/access"));
      expect(line).toBeDefined();
      expect(line).toContain("`/assistants/activity`, `/assistants/access`");
      expect(line).toContain("The assistant access route covers the person's own assistant access and plan readout");
      expect(line).toContain("`GET /api/agent/v1/assistants/access` returns the grant owner's own assistant access readout");
      expect(line).toContain("`agentAssistantAccessResponseSchema`");
      expect(line).toContain("read-only, no `send` scope");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("503 `assistantAccessUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never the plan, planLabel, tier or hasAccess");
    }
  });

  it("documents the agent payment-grant route and the truthful acting sentence in both files (D-443, D-770000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading the calling grant's own payment-grant state through the grant surface (the paid-spend and checkout-prepare settings, the cap, the allowed referral levels and plans and the lifetime spent count the `/agents` payment controls show; any live grant; read-only, never changing the settings or spending)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/payment-grant"));
      expect(line).toBeDefined();
      expect(line).toContain("`/me`, `/events`, `/payment-grant`, `/requests`");
      expect(line).toContain("The agent payment-grant route covers the grant owner's own payment grant for the calling agent");
      expect(line).toContain("`GET /api/agent/v1/payment-grant` returns the calling grant's own payment-grant state");
      expect(line).toContain("`agentPaymentGrantStateSchema`");
      expect(line).toContain("read-only, no `send` scope, never another agent's or another person's");
      expect(line).toContain("404 when the agent switch or `AGENT_PAYMENT_GRANTS_ENABLED` is off");
      expect(line).toContain("503 `paymentGrantUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never the settings, scopes, cap, spent count or key prefix");
    }
  });

  it("documents the agent checkout-intent route and the truthful checkout rule in both files (D-443, D-90000000000)", () => {
    for (const body of [text, fullText]) {
      const truth = body.split("\n").find(entry => entry.includes("never charges a card or completes a purchase"));
      expect(truth).toBeDefined();
      expect(truth).toContain("never acts as a referrer");
      expect(truth).toContain("under the person's saved payment grant it can only prepare a hosted checkout link the person completes");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/checkout-intent"));
      expect(line).toBeDefined();
      expect(line).toContain("`/checkout-intent`");
      expect(line).toContain("The agent checkout-intent route covers preparing a hosted checkout link for the grant owner's own banded plan or extra-referral purchase");
      expect(line).toContain("`POST /api/agent/v1/checkout-intent` needs a live grant whose saved payment grant has the `checkout:prepare` scope");
      expect(line).toContain("`{ status: \"awaiting_human_checkout\", approvalId, hostedPageId, checkoutUrl }`");
      expect(line).toContain("nothing is charged off-session and no card data reaches the API");
      expect(line).toContain("404 when the agent switch or `AGENT_PAYMENT_GRANTS_ENABLED` is off");
      expect(line).toContain("the audit event records the approval id only, never card data, prices or another account's checkout");
      expect(line).toContain("`role=referrer` receipts and every refund stay person-only");
    }
  });

  it("documents the agent activity-events route and the truthful acting sentence in both files (D-443, D-21000000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading the calling grant's own activity events through the grant surface (the same event rows the `/agents` Activity panel shows: `id`, `agentName`, `action`, `outcome`, `detail`, `createdAt`; any live grant; read-only, never another grant's or another person's)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/events"));
      expect(line).toBeDefined();
      expect(line).toContain("`/me`, `/events`, `/payment-grant`, `/requests`");
      expect(line).toContain("The agent events route covers the calling grant's own activity events");
      expect(line).toContain("`GET /api/agent/v1/events` returns the calling grant's own activity events");
      expect(line).toContain("`agentAgentEventsResponseSchema`");
      expect(line).toContain("read-only, no scope, newest first, never another grant's or another person's");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("503 `agentEventsUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never an event's detail, action, request id or company domain");
    }
  });

  it("documents the agent extend-referred-deadline route and the truthful acting sentence in both files (D-443, D-2600000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("extending the grant owner's own accepted referral deadline once before it passes through the grant surface (a verified work email and the `send` scope are required; the same one-extension-per-acceptance, before-the-deadline and replay rules the referrer's conversation uses)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/extend-referred-deadline"));
      expect(line).toBeDefined();
      expect(line).toContain("`/requests/<id>/confirm-referred`, `/requests/<id>/extend-referred-deadline`");
      expect(line).toContain("The referrer extend-deadline route covers extending the Referred deadline on the grant owner's own accepted referral");
      expect(line).toContain("`POST /api/agent/v1/requests/<id>/extend-referred-deadline` needs the `send` scope and a verified work email");
      expect(line).toContain("`extendReferredDeadlineForUser`");
      expect(line).toContain("`agentExtendReferredDeadlineResponseSchema`");
      expect(line).toContain("404 `extendDeadlineNotAvailable`");
      expect(line).toContain("403 `extendDeadlineScope`");
      expect(line).toContain("403 `extendDeadlineUnverified`");
      expect(line).toContain("503 `extendDeadlineUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never the company domain, seeker id, role, note or deadline value");
    }
  });

  it("documents the agent feedback routes and the truthful acting sentence (D-443, D-981)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("sending that person's own product feedback through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/feedback/screenshot"));
    expect(line).toBeDefined();
    expect(line).toContain("`/feedback`");
    expect(line).toContain("`/feedback/screenshot`");
    expect(line).toContain("`POST /api/agent/v1/feedback` needs the `send` scope");
    expect(line).toContain("same strict body as the person's Give Feedback modal");
    expect(line).toContain("same 20-per-day cap, verified-account attribution vs anonymous choice and idempotent `clientRequestId` replay");
    expect(line).toContain("answers `201 { ok: true, publicRef }` and returns 409 for changed content under the same id");
    expect(line).toContain("`POST /api/agent/v1/feedback/screenshot` needs the `send` scope");
    expect(line).toContain("raw PNG, JPEG or WebP bytes up to 5 MB with `X-Feedback-Request-Id` and `X-Feedback-Send-As-User`");
    expect(line).toContain("answers `201 { uploadId }`");
    expect(line).toContain("the audit log records only the public reference, never the description, steps, diagnostics, contact email or screenshot");
  });

  it("documents the agent best-bets route and the truthful acting sentence (D-443, D-1007)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own best-fit referral bets through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/best-bets"));
    expect(line).toBeDefined();
    expect(line).toContain("`/best-bets`");
    expect(line).toContain("`GET /api/agent/v1/best-bets` returns the grant owner's own deterministic best bets");
    expect(line).toContain("`{ profilePrompt, bets }`");
    expect(line).toContain("up to ten open jobs ranked by saved-profile fit then a verified employee who can see requests now");
    expect(line).toContain("the same honest `canReferNow` and `reason` as `/explore`");
    expect(line).toContain("any live grant, takes no filters (400 on any query), 404 while the feature is off, 503 when unavailable, never another person's profile or results");
  });

  it("documents the agent company-response-time route and the truthful acting sentence (D-443, AGENT-ACT-company-response-time)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own company answer-time line through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("`/company-response-time`"));
    expect(line).toBeDefined();
    expect(line).toContain("`/company-response-time`");
    expect(line).toContain("`GET /api/agent/v1/company-response-time` returns the same answer-time state the person's `/api/company-response-time` shows for a listed `companySlug` or one of the grant owner's own `requestId`s");
    expect(line).toContain("`insufficient` below the 3-answer/3-referrer floors or `shown` with `medianHoursRoundedUp`");
    expect(line).toContain("any live grant, 400 when not exactly one selector, 404 for an unknown company or another person's request, 404 while the feature is off, 503 with `Retry-After` when unavailable, `private, no-store`, never a count, referrer, company identity or another person's request");
  });

  it("documents that /jobs reads loc=<place> from a link as a ranked place while its Location filter stays strict (D-1029)", () => {
    const line = text.split("\n").find(entry => entry.includes("Location filters:"));
    expect(line).toBeDefined();
    expect(line).toContain("`/jobs` also reads `loc=<place>` from a link as a ranked place while its own Location filter stays strict");
    expect(line).toContain("`/api/jobs/results` accepts `location=<place>` to filter and `loc=<place>` to rank jobs there first without filtering the rest out");
  });

  it("documents the agent account-session routes and the truthful acting sentence (D-443, AGENT-ACT-account-sessions)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("listing that person's own signed-in devices and, with the `send` scope, signing one out through the grant surface");
    expect(acting).toContain("Sign out everywhere else and account deletion stay in the person's own signed-in session");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/account/sessions/<id>/revoke"));
    expect(line).toBeDefined();
    expect(line).toContain("`/account/sessions`");
    expect(line).toContain("`/account/sessions/<id>/revoke`");
    expect(line).toContain("`GET /api/agent/v1/account/sessions` returns the grant owner's own active hosted sessions");
    expect(line).toContain("never a `current` flag, raw user-agent, IP, email or WorkOS subject id");
    expect(line).toContain("`POST /api/agent/v1/account/sessions/<id>/revoke` needs the `send` scope");
    expect(line).toContain("same ownership check, pending-proof cancellation, provider revoke and `account.session_revoked` audit record as the person's own Settings -> Account route");
    expect(line).toContain("returns 404 for an unknown, another person's or already-ended id");
    expect(line).toContain("\"Sign out everywhere else\" stays in the person's own signed-in session");
  });

  it("documents the agent privacy-requests route and the truthful acting sentence (D-443, AGENT-ACT-privacy-requests)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own privacy requests through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/privacy-requests"));
    expect(line).toBeDefined();
    expect(line).toContain("`/privacy-requests`");
    expect(line).toContain("`GET /api/agent/v1/privacy-requests` returns the grant owner's own privacy requests");
    expect(line).toContain("`{ requests: [{ id, kind, status, resolution, createdAt, updatedAt }] }`");
    expect(line).toContain("any live grant, read-only");
    expect(line).toContain("the same rows the person's own `GET /api/privacy/requests` answers");
    expect(line).toContain("never another account's request, requester name, email or reviewer id");
    expect(line).toContain("requesting account deletion stays in the person's own signed-in session (D-774)");
    expect(line).toContain("returns 404 when the agent switch is off");
  });

  it("documents the public MCP locationMode choices, defaults and counts (D-1158)", () => {
    const line = text.split("\n").find(entry => entry.includes("POST https://skipwait.me/api/mcp/public") && entry.includes("search_referrals"));
    expect(line).toBeDefined();
    expect(line).toContain("locationMode");
    expect(line).toContain("`rank`");
    expect(line).toContain("`filter`");
    expect(line).toContain("locationTotal");
    expect(line).toContain("locationMatch");
    expect(line).toContain("sort alone");
    expect(line).toContain("narrowing filter");
    expect(line).toContain("universal search");
  });

  it("documents the agent smart-pitch route and the truthful acting sentence (D-443, AGENT-ACT-smart-pitch)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("generating that person's own resume-based starting draft through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/smart-pitch"));
    expect(line).toBeDefined();
    expect(line).toContain("`/smart-pitch`");
    expect(line).toContain("`POST /api/agent/v1/smart-pitch` needs the `draft` scope");
    expect(line).toContain("`{ attachmentId, targetRoleUrl, companyDomain? }`");
    expect(line).toContain("reads only the grant owner's own uploaded resume");
    expect(line).toContain("returns `{ draft }`");
    expect(line).toContain("same person-owned resume check, AI path, durable per-person cap and deterministic fallback as the person's own **Generate a starting draft**");
    expect(line).toContain("audit log records only the attachment id and `pdfUsed`, never the draft text, resume content, file name or company domain");
  });

  it("documents the agent reasons-coach route and the truthful acting sentence (D-443, AGENT-ACT-reasons-coach)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("sharpening that person's own three reasons with the reasons coach through the grant surface");
    expect(acting).toContain("never acts as a referrer");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/reasons-coach"));
    expect(line).toBeDefined();
    expect(line).toContain("`/reasons-coach`");
    expect(line).toContain("`POST /api/agent/v1/reasons-coach` needs the `draft` scope");
    expect(line).toContain("`{ reasons: [three reasons of up to 140 characters], roleTitle?, companyName? }`");
    expect(line).toContain("UUID v4 `Idempotency-Key`");
    expect(line).toContain("without one it answers `{ questions: [] }`");
    expect(line).toContain("returns up to three `questions`");
    expect(line).toContain("same durable free-only daily budget, caps, replay rule and output guard as the person's own **Sharpen this**");
    expect(line).toContain("charges nothing and moves no credit");
    expect(line).toContain("audit log never records the reasons, role title, company name, questions or key");
  });

  it("documents the agent saved ask-draft route and the truthful acting sentence (D-443, D-1223, AGENT-ACT-ask-draft)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading, saving and discarding that person's own saved ask draft through the grant surface");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/ask-draft"));
    expect(line).toBeDefined();
    expect(line).toContain("`/ask-draft`");
    expect(line).toContain("`GET /api/agent/v1/ask-draft` lets any live grant read the grant owner's own saved ask draft");
    expect(line).toContain("`PUT` or `DELETE /api/agent/v1/ask-draft` needs the `draft` scope");
    expect(line).toContain("`PUT` takes the strict body `{ companySlug, targetRoleUrl, note }` (`note` up to 600 characters; anything else is refused with status 400 and the person's own sentence)");
    expect(line).toContain("one draft per account, so a save replaces the previous draft");
    expect(line).toContain("a draft is never sent and never moves credits");
    expect(line).toContain("the audit log never records the company, job link, note or time");
  });

  it("documents the agent Skippy routes and the truthful acting sentence (D-443, AGENT-ACT-skippy, AGENT-ACT-skippy-send-scope)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("using that person's own Skippy assistant (reading the same Skippy session and sending its own turns) through the grant surface");
      const line = body.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/skippie"));
      expect(line).toBeDefined();
      expect(line).toContain("`/skippie`");
      expect(line).toContain("`/skippie/turn`");
      expect(line).toContain("`GET /api/agent/v1/skippie` returns the grant owner's own Skippy assistant state");
      expect(line).toContain("`POST /api/agent/v1/skippie/turn` sends one of the same Skippy turns");
      expect(line).toContain("Any live grant may read the state or take a non-sending turn");
      expect(line).toContain("a sending turn (`confirm_send` with `send: true`) needs the grant's `send` scope, an auto-send grant and the grant's per-ask, day/week credit and daily request limits");
      expect(line).toContain("a typed 403 or 429 when refused");
      expect(line).toContain("one `agent.skippie_send_request` audit event with its outcome and the request id only — never the note, company, resume or quote");
      expect(line).toContain("other turns record only the turn kind");
      expect(line).toContain("Both answer 404 while Skippy is off or the account is not on its allow-list");
      expect(line).toContain("An agent can never skip a consent or confirm-send step");
      expect(line).toContain("money-card approval stays on the person's own route behind `SKIPPIE_PURCHASE_ENABLED`");
    }
  });

  it("documents the agent Skippy access route and the truthful acting sentence in both files (D-443, D-740000)", () => {
    for (const body of [text, fullText]) {
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person"));
      expect(acting).toBeDefined();
      expect(acting).toContain("reading whether that person can use Skippy through the grant surface (any live grant; the same switch and allow-list verdict the account menu, `/explore` Skippy entry and `/requests` read; read-only, never session, resumes, cards or another account's verdict)");
      expect(acting).toContain("never acts as a referrer");
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/skippie/access"));
      expect(line).toBeDefined();
      expect(line).toContain("`/skippie`, `/skippie/access`, `/skippie/turn`");
      expect(line).toContain("The Skippy access route covers whether the grant owner can use seeker Skippy");
      expect(line).toContain("`GET /api/agent/v1/skippie/access` returns the `{ available: boolean }` verdict");
      expect(line).toContain("the same `SKIPPIE_SEEKER_ENABLED` and `skippieSeekerAllowed` answer the person's `GET /api/skippie/access` route");
      expect(line).toContain("the strict `skippyAccessSchema`");
      expect(line).toContain("`private, no-store`");
      expect(line).toContain("read-only, no `send` scope");
      expect(line).toContain("returns 404 when the agent switch is off");
      expect(line).toContain("503 `skippieAccessUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never allow-list ids, user id, session or resumes");
    }
  });

  it("documents the agent radar route and the truthful acting sentence (D-443, D-61000)", () => {
    const acting = text.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own radar (the target companies from their saved alerts, Open to referrals consent and requested companies, with new roles since a dated window, insider and circle coverage and their latest request state) through the grant surface");
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/radar"));
    expect(line).toBeDefined();
    expect(line).toContain("`/radar`");
    expect(line).toContain("The radar route (`GET /api/agent/v1/radar`) reads the grant owner's own composed radar");
    expect(line).toContain("target companies from their saved alerts, Open to referrals consent and requested companies");
    expect(line).toContain("new roles published since a dated `since` window (7 days by default, clamped to 30 days)");
    expect(line).toContain("Any live grant may read it; an invalid or unknown query is refused with HTTP 400, and the audit log records only the outcome");
  });

  it("documents the agent request reviewState field and its limits (D-1157)", () => {
    const line = text.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/requests/<id>/withdraw"));
    expect(line).toBeDefined();
    expect(line).toContain("reviewState");
    expect(line).toContain("`waiting`");
    expect(line).toContain("`under_review`");
    expect(line).toContain("`null`");
    expect(line).toContain("48-hour claim");
    expect(line).toContain("never names the employee");
    expect(line).toContain("promises no acceptance or referral");
    expect(line).toContain("omits foreign and blocked rows before its 25-row cap and `truncated` count");
    expect(line).toContain("legacy `sw_` tokens keep the old output without `reviewState`");
  });
});

// D-1367: the long companion file at /llms-full.txt must state the same live truth as /llms.txt — a
// second agent-facing file that drifts is the defect this pins shut.
describe("llms-full.txt (D-1367)", () => {
  it("states the founder-locked referrer sign-in rule, not the retired one-time-code-only sentence", () => {
    const referrer = fullText.split("\n").find(entry => entry.includes('Employees ("referrers")'));
    expect(referrer).toBeDefined();
    expect(referrer).toContain("sign in only with their work email");
    expect(referrer).toContain("one-time code");
    expect(referrer).toContain("one-click sign-in link");
    expect(referrer).toContain("work-email passkey");
    expect(referrer).toContain("work-email password set after the first sign-in");
    expect(referrer).toContain("never a personal email or a social login");
    expect(fullText).not.toContain("sign in only with a one-time code sent to their work email");
    const faq = fullText.split("\n").find(entry => entry.startsWith("- How do employees sign in?"));
    expect(faq).toBeDefined();
    expect(faq).toContain("work-email passkey");
    expect(faq).toContain("work-email password set after the first sign-in");
    expect(faq).toContain("never a personal email or a social login");
  });

  it("states the live-grant acting sentence and the real grant scope names (D-178, D-444, D-780)", () => {
    expect(fullText).toContain("only under that person's own live grant");
    expect(fullText).not.toContain("only inside that person's own signed-in account");
    const grant = fullText.split("\n").find(entry => entry.includes("A grant has scopes"));
    expect(grant).toBeDefined();
    expect(grant).toContain("`lookup`, `draft` and `send`");
    expect(grant).toContain("OAuth-connected assistant starts with `lookup` and `draft`");
    expect(grant).toContain("personal grant key created under `/agents` can include `send`");
    expect(fullText).not.toContain("read, draft and send");
    expect(fullText).not.toContain("scopes (read and draft)");
  });

  it("uses the same waiting-request sentence as llms.txt and the no-guarantee statement", () => {
    expect(fullText).toContain("it reaches the first employee there who verifies a work email");
    expect(fullText).not.toContain("and is delivered when one can");
    expect(fullText).toContain("No referral or interview is guaranteed.");
  });

  it("documents the agent radar route and the truthful acting sentence (D-443, D-61000)", () => {
    const acting = fullText.split("\n").find(entry => entry.includes("Acting for a person"));
    expect(acting).toBeDefined();
    expect(acting).toContain("reading that person's own radar (the target companies from their saved alerts, Open to referrals consent and requested companies, with new roles since a dated window, insider and circle coverage and their latest request state) through the grant surface");
    const line = fullText.split("\n").find(entry => entry.includes("/api/agent/v1/*") && entry.includes("/radar"));
    expect(line).toBeDefined();
    expect(line).toContain("`/radar`");
    expect(line).toContain("The radar route (`GET /api/agent/v1/radar`) reads the grant owner's own composed radar");
    expect(line).toContain("Any live grant may read it; an invalid or unknown query is refused with HTTP 400, and the audit log records only the outcome");
  });

  it("documents the agent job-link preview route and its outcome-only audit in both files (D-443, D-110000000000)", () => {
    for (const body of [text, fullText]) {
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` (") && entry.includes("/job-link/preview"));
      expect(line).toBeDefined();
      expect(line).toContain("`/prices`, `/offer`, `/job-link/preview`, `/quote`");
      expect(line).toContain("The job-link preview route covers a pasted job link's read-only preview");
      expect(line).toContain("`POST /api/agent/v1/job-link/preview` runs the same preview pipeline as the person's `POST /api/job-link/preview` route");
      expect(line).toContain("`agentJobLinkPreviewResponseSchema`");
      for (const field of ["`canonicalUrl`", "`status`", "`employerConfidence`", "`companyDomain`", "`companyName`", "`roleTitle`", "`fetched`", "`catalogListed`", "`companySuggestion`", "`reason`", "`recoveryAction`"]) {
        expect(line).toContain(field);
      }
      expect(line).toContain("Any live grant may call it, read-only, no `send` scope");
      expect(line).toContain("the body is the strict `{ url }` shape (no `source`/`step` telemetry)");
      expect(line).toContain("every answer is `private, no-store`");
      expect(line).toContain("no browser visit funnel count is recorded");
      expect(line).toContain("30 calls per client per minute, then 429 with Retry-After");
      expect(line).toContain("400 `jobLinkPreviewInvalid`");
      expect(line).toContain("404 when the agent switch is off");
      expect(line).toContain("503 `jobLinkPreviewUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never the URL, company domain/name, role title, suggestion or status detail");
    }
  });

  // D-9995 (AGENT-llms-full-routes): /llms-full.txt must carry the same live agent REST surface as
  // /llms.txt; comparing the two route lists catches drift when a new route is added to llms.txt alone.
  it("carries every agent REST route and route paragraph of llms.txt (D-9995)", () => {
    const agentRoutes = (body: string): string[] => {
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` ("));
      expect(line).toBeDefined();
      const at = line!.indexOf("authenticated REST surface `/api/agent/v1/*` (");
      const end = line!.indexOf("). Each request", at);
      expect(end).toBeGreaterThan(at);
      return line!.slice(at + "authenticated REST surface `/api/agent/v1/*` (".length, end)
        .split(", ").map(token => token.replace(/`/g, "").trim()).filter(Boolean);
    };
    const shortRoutes = agentRoutes(text);
    const fullRoutes = new Set(agentRoutes(fullText));
    expect(shortRoutes.length).toBeGreaterThan(100);
    for (const route of shortRoutes) expect(fullRoutes.has(route), `llms-full.txt is missing agent route ${route}`).toBe(true);

    for (const sentence of [
      "The wall-link routes cover",
      "The referral-drive routes cover",
      "The referral-link routes cover",
      "The own-employer-domains route covers",
      "The giving-card routes cover",
      "The opportunity-wall routes cover",
      "The impact-card routes cover",
      "The referrer Slack webhook routes cover",
      "The referrer-record routes cover",
      "The referrer continuity routes cover",
      "The referrer bonus-tracker routes cover",
      "The referrer thank-you wall routes cover",
      "The request evidence route covers",
      "The employer account-open route covers",
      "The employer talent-unlock route covers",
      "The employer sponsorship route covers",
      "The referrer ATS-submit route covers",
      "The employer ATS-connection routes cover",
      "The employer unlock-credit purchase route covers",
      "The request detail route covers",
      "The request readiness-tag route covers",
      "The follow routes cover",
      "The connected-assistants routes cover",
      "The moderation appeal route covers",
      "The request prep-note route covers",
      "The request review decision routes cover",
      "The request preview route covers",
      "The referrer claim route covers",
      "The referrer step-back route covers",
      "The referral invite claim route covers",
      "The referrer handoff route covers",
      "The shared-request resolve route covers",
      "The request fit-packet route covers",
      "The assistant access route covers",
      "The agent payment-grant route covers",
      "The agent checkout-intent route covers",
      "The agent events route covers",
      "The referrer extend-deadline route covers",
      "The Skippy access route covers",
      "The both-roles-prompt routes cover",
      "The personal-invite routes cover",
      "The open-referrals referrer routes cover",
      "The referrer preferences routes cover",
      "The referrer candidate search routes cover",
      "The referrer home routes cover",
      "The referrer inbox routes cover",
      "The referrer colleague-invite route covers",
      "The referrer save route covers",
      "The referrer availability route covers",
      "The referrer access routes cover",
      "The referrer private impact routes cover",
      "The referrer impact summary routes cover",
      "The job-link preview route covers",
      "Device push notifications:",
    ]) {
      expect(text, `llms.txt carries ${sentence}`).toContain(sentence);
      expect(fullText, `llms-full.txt carries ${sentence}`).toContain(sentence);
    }
  });

  // AGENT-READ-llms-full-public-reads (D-443, D-1367): the four public read families robots.txt allows and
  // llms.txt documents must also be stated in llms-full.txt with their live shapes, caches, limits and states.
  it("documents the public proof, landing wordmark, location and company-demand reads (D-443)", () => {
    const line = (needle: string) => fullText.split("\n").find(entry => entry.includes(needle));
    const demand = line("GET /api/company-demand");
    expect(demand).toBeDefined();
    expect(demand).toContain("GET /api/company-demand/<slug>");
    expect(demand).toContain("public, read-only");
    expect(demand).toContain("public, max-age=300");
    expect(demand).toContain("count");
    expect(demand).toContain("few");
    expect(demand).toContain("none");
    expect(demand).toContain("60 calls per client per minute");
    expect(demand).toContain("404");

    const proof = line("GET /api/public-proof");
    expect(proof).toBeDefined();
    expect(proof).toContain("public, read-only");
    expect(proof).toContain("public, max-age=300");
    expect(proof).toContain("insufficient");
    expect(proof).toContain("404");
    expect(proof).toContain("503");
    expect(proof).toContain("60 calls per client per minute");

    const wordmarks = line("GET /api/landing/wordmarks");
    expect(wordmarks).toBeDefined();
    expect(wordmarks).toContain("public, read-only");
    expect(wordmarks).toContain("public, max-age=60");
    for (const slug of ["stripe", "openai", "coinbase", "pinterest", "mongodb", "ibm"]) expect(wordmarks).toContain(slug);
    expect(wordmarks).toContain("503");

    const suggestions = line("GET /api/locations?q=");
    expect(suggestions).toBeDefined();
    expect(suggestions).toContain("at most 10");
    expect(suggestions).toContain("{ id, kind, label }");
    expect(suggestions).toContain("no-store");
    expect(suggestions).toContain("60 calls per client per minute");
    expect(suggestions).toContain("400");
    expect(suggestions).toContain("429");

    const defaultPlace = line("GET /api/locations/default");
    expect(defaultPlace).toBeDefined();
    expect(defaultPlace).toContain("private, no-store");
    expect(defaultPlace).toContain("60 calls per client per minute");
    expect(defaultPlace).toContain("countryCode");

    const near = line("POST /api/locations/near");
    expect(near).toBeDefined();
    expect(near).toContain("30 calls per client per minute");
    expect(near).toContain("one decimal");
    expect(near).toContain("lat");
    expect(near).toContain("lng");
  });
});

// D-160000 (AGENT-llms-free-allowance-card): production's free allowance is 3 referrals a month at
// FIRST-REQUEST-FREE (2 Jan 2027, FREE_ALLOWANCE_LINE); both agent
// briefs must state that condition and never the unconditional "free monthly allowance" sentence.
describe("free-allowance truth in both agent briefs (D-160000)", () => {
  it.each([["llms.txt", text], ["llms-full.txt", fullText]])(
    "states the free first request, no card, and the no-carry-forward rule in %s",
    (_name, body) => {
      const allowance = body.split("\n").find(line => line.includes("first referral request"));
      expect(allowance).toBeDefined();
      expect(allowance).toContain("Seekers get their first referral request free, no card. After that, 3 referral requests a month with a verified card, and no carry-forward. Paid plans add more.");
      expect(body).toContain("no card");
      expect(body).toContain("no carry-forward");
      expect(body).not.toMatch(/free monthly allowance/i);
    },
  );

  it("states the same conditioned allowance in the llms-full.txt cost answer", () => {
    const cost = fullText.split("\n").find(line => line.startsWith("- What does it cost?"));
    expect(cost).toBeDefined();
    expect(cost).toContain("First referral request free, no card. After that, 3 referral requests a month with a verified card, and no carry-forward. Paid plans add more.");
    expect(cost).toContain("Current prices are only on https://skipwait.me/pricing");
  });
});

// D-443 (2), AGENT-ACT-card-validation: the agent can prepare the grant owner's free-allowance
// card-validation hosted Chargebee page (the same step /plans offers), with the `send` scope,
// nothing charged and card details staying on Chargebee's page. Both briefs must name the route
// and the rule.
describe("agent card-validation route and rule in both agent briefs (D-443 (2), AGENT-ACT-card-validation)", () => {
  it.each([["llms.txt", text], ["llms-full.txt", fullText]])(
    "names /card-validation on the agent REST surface and the hosted-page rule in %s",
    (_name, body) => {
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` ("));
      expect(line).toBeDefined();
      const at = line!.indexOf("authenticated REST surface `/api/agent/v1/*` (");
      const end = line!.indexOf("). Each request", at);
      expect(end).toBeGreaterThan(at);
      const routes = line!.slice(at, end).split(", ").map(token => token.replace(/`/g, "").trim());
      expect(routes).toContain("/card-validation");
      const acting = body.split("\n").find(entry => entry.includes("Acting for a person happens only"));
      expect(acting).toBeDefined();
      expect(acting).toContain("An agent with the `send` scope can prepare the free-allowance card-validation hosted Chargebee page for the grant owner");
      expect(acting).toContain("the same `POST /api/chargebee/card-validation` step the person's `/plans` page offers");
      expect(acting).toContain("nothing is charged, card details stay on Chargebee's page, and the agent never sees card data");
    },
  );
});

// D-443 (2), AGENT-ACT-banded-offer (D-4012): the public banded-offer read and the agent offer route
// must be stated truthfully in both briefs — the live founding-places count (never an estimate), the
// signed-in caller's own memberPlan, { onSale:false } while sales are off, the typed 503 and the
// outcome-only audit.
describe("banded offer public read and agent route in both agent briefs (D-443 (2), AGENT-ACT-banded-offer)", () => {
  it.each([["llms.txt", text], ["llms-full.txt", fullText]])(
    "documents GET /api/chargebee/banded/offer truthfully in %s",
    (_name, body) => {
      const rule = body.split("\n").find(entry => entry.startsWith("- Banded plans offer (D-443, AGENT-ACT-banded-offer):"));
      expect(rule).toBeDefined();
      for (const detail of [
        "GET /api/chargebee/banded/offer",
        "public, read-only and `private, no-store`",
        '{ "onSale": false }',
        '{ "onSale": true, "memberPlan": <plan id or null>, "plans": [ { "planId", "byApplication", "foundingPlacesLeft" } ] }',
        "live count from the founding-places store, never an estimate",
        "signed-in caller's own plan",
        "`null` when signed out or when they hold none",
        "The `/plans` page and the claim-offer pill read the same answer",
      ]) expect(rule, detail).toContain(detail);
    },
  );

  it.each([["llms.txt", text], ["llms-full.txt", fullText]])(
    "names /offer on the agent REST surface, the offer sentence and the failure rule in %s",
    (_name, body) => {
      const line = body.split("\n").find(entry => entry.includes("authenticated REST surface `/api/agent/v1/*` ("));
      expect(line).toBeDefined();
      const at = line!.indexOf("authenticated REST surface `/api/agent/v1/*` (");
      const end = line!.indexOf("). Each request", at);
      expect(end).toBeGreaterThan(at);
      const routes = line!.slice(at, end).split(", ").map(token => token.replace(/`/g, "").trim());
      expect(routes).toContain("/offer");
      expect(line).toContain("The banded-offer route (`GET /api/agent/v1/offer`) reads the grant owner's own offer: any live grant may call it (no scope)");
      expect(line).toContain('the same `{ "onSale", "memberPlan", "plans" }` answer the `/plans` page reads');
      expect(line).toContain("plans[].{ planId, byApplication, foundingPlacesLeft }");
      expect(line).toContain("never an estimate");
      expect(line).toContain('the owner\'s own `memberPlan` (`null` when none), or `{ "onSale": false }` while sales are off');
      expect(line).toContain("Every answer is `private, no-store`");
      expect(line).toContain("the route is 404 when the agent switch is off");
      expect(line).toContain("a missing dependency or failure is 503 `offerUnavailable`");
      expect(line).toContain("the audit log records only the outcome, never a plan id, amount or member");
    },
  );
});
