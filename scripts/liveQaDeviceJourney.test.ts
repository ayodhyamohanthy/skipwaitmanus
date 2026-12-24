import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { ACCOUNTS, ORIGIN } from "./live-qa-signed-in.mjs";
import { RESUME } from "./live-qa-journeys.mjs";
import { SANDBOX_COMPANY } from "./liveQaJourneyContracts.mjs";
import { requestJourney } from "./liveQaDeviceJourney.mjs";

const env = { [ACCOUNTS.seeker.secret]: "fake-seeker-value", [ACCOUNTS.referrer.secret]: "fake-referrer-value" };
const company = { slug: "wipro", name: "Wipro", domains: ["wipro.com"] };
const targetRoleUrl = SANDBOX_COMPANY.jobUrl;
const base = "/api/company-referrals";
const mine = `${base}/mine`;
const withdraw = `${base}/42/withdraw`;
const signedIn = '<button aria-label="Account menu">D</button>';
const reply = (body: object, status = 200) => new Response(JSON.stringify(body), { status });
const steps = ["seeker-sign-in", "seeker-free-quote", "sandbox-request-created", "seeker-my-requests",
  "referrer-sign-in", "referrer-inbox", "referrer-private-preview", "seeker-withdrawal-refund"];
type Role = "seeker" | "referrer";
type Value = string | number | boolean | null | Value[] | { [key: string]: Value };

// Execute the real WebDriver scripts, including their callbacks, with no browser or network credentials.
function fixture(fault = "") {
  const records: string[] = [], posts: string[] = [], actions: string[] = [], calls: string[] = [];
  const providers: string[] = [], sessions: Role[] = [];
  let active = false, pitch = "", status = "pending", key = "", cleanupReads = 0;
  const row = () => ({ id: 42, status, pitch, companyDomain: "wipro.com", targetRoleUrl, attachmentCount: 1 });
  const makeDevice = (dom: JSDOM) => {
    const win = dom.window, doc = win.document;
    let role: Role = "seeker", authenticated = false, uploaded = false;
    const show = (path: string, html: string) => {
      dom.reconfigure({ url: ORIGIN + path });
      doc.body.innerHTML = (authenticated && fault !== "no-control" ? signedIn : "") + `<main>${html}</main>`;
    };
    const conversation = () => {
      const text = fault === "stale-page" ? "another request" : pitch;
      show("/conversation/42" + (role === "referrer" ? "?from=inbox" : ""), role === "seeker"
        ? `<div data-skipwait-screen="referral-conversation"><h1>Get referred at Wipro.</h1>
          <span data-testid="goal-status">${status === "withdrawn" ? "Withdrawn" : "Waiting"}</span>
          ${status === "withdrawn" ? '<a data-g-primary="true" href="/explore">Find another referrer</a>' : '<button>Withdraw request</button>'}
          <div data-testid="conversation-ask"><p>You</p><p>${text}</p></div></div>`
        : `<div data-testid="goal-referrer-conversation"><h1>Review this request.</h1>
          <button data-g-primary="true">Accept &amp; connect</button><button aria-haspopup="dialog">Pass privately</button>
          <section aria-label="The referral request"><p>Seeker · identity hidden</p><p>${text}</p><p>Resume and profile shared after acceptance</p></section></div>`);
    };
    win.fetch = async (input, init = {}) => {
      const url = new URL(String(input), ORIGIN), path = url.pathname;
      if (url.origin !== ORIGIN || init.redirect !== "error" || init.mode !== "same-origin") throw Error("unguarded fetch");
      calls.push(path);
      if (path === "/api/auth/reviewer/sign-in") return reply({ signedIn: true, role, redirectTo: role === "seeker" ? "/plans" : "/referrer-home" }, fault === "login-status" ? 202 : 200);
      if (!authenticated) throw Error("no login");
      if (path === "/api/trpc/auth.me") {
        const wrong = fault === "identity" || (fault === "switched" && uploaded) || (fault === "wrong-cleanup" && sessions.length === 4);
        const user = { email: wrong ? "private@example.invalid" : ACCOUNTS[role].email, role: fault === "admin" ? "admin" : "user", name: "private-label" };
        return reply([{ result: { data: { json: user } } }], fault === "bad-auth" ? 401 : 200);
      }
      if (path === `${base}/access`) return reply({ verifiedCompanyAccess: true, workEmailDomain: fault === "real-domain" ? "wipro.com" : "reviewer.skipwait.me", codeRequired: fault === "step-up" });
      if (path === "/api/companies/wipro") return reply({ company: fault === "company" ? {} : company });
      if (path === "/api/credits/summary") return reply({ summary: { plan: "free", monthlyAllowance: 3, monthlyCreditsRemaining: 3,
        purchasedCreditsRemaining: fault === "purchased" ? 1 : 0, promoCreditsRemaining: 0, totalAvailable: 3, ledger: { balance: 3, detail: "private-label" } } });
      if (path === `${base}/quote` && url.searchParams.get("url") === targetRoleUrl) return reply({ level: 2, cost: 1, totalAvailable: 3,
        coverageStatus: "covered", shortfall: 0, acceptedCost: { units: 1, band: "early", source: [{ bucket: fault === "paid-quote" ? "included" : "free", units: 1, cycleKey: "2026-12" }] } });
      if (path === mine) {
        // Creation failures skip the preview session and go straight to the second seeker.
        if (role === "seeker" && sessions.filter(s => s === "seeker").length === 2) cleanupReads++;
        const other = { ...row(), id: 41, pitch: pitch && fault === "old-match" ? pitch : "private-note" };
        const current = !pitch || fault === "old-match" ? [] : [row()];
        if (fault === "duplicate" && pitch) current.push({ ...row(), id: 43 });
        return reply({ requests: [other, ...current] }, fault === "bad-mine" ? 503 : 200);
      }
      if (path === `${base}/inbox`) return reply({ scope: "new", requests: [{ ...row(), id: fault === "other-inbox" ? 41 : 42 }] });
      if (path === `${base}/42/preview`) return reply({ request: { id: 42, targetRoleUrl, companyDomain: "wipro.com",
        candidateMessage: fault === "other-preview" ? "private-note" : pitch, ...(fault === "leak" ? { candidateName: "private-label" } : {}),
        attachments: [{ mimeType: "image/png", fileSize: 70, availability: "after_claim" }] } });
      if (path === "/api/credits/ledger") {
        const leg = { id: 11, kind: "credit_spend", credits: -1, bucket: "cycle", reference: { type: "referral_request", id: "42#1" }, createdAt: "2026-12-09T07:00:00.000Z" };
        const entries = [leg];
        if (fault === "duplicate-debit") entries.push(leg);
        if (status === "withdrawn" && fault !== "missing-refund") entries.push({ ...leg, id: 12, credits: 1, kind: "withdrawal_refund", reference: { ...leg.reference, id: "42#refund#1" } });
        return reply({ entries });
      }
      if (init.method !== "POST" || role !== "seeker") throw Error("wrong actor");
      posts.push(path);
      if (path === "/api/documents") {
        expect(JSON.parse(String(init.body))).toEqual(RESUME);
        uploaded = true;
        return reply({ id: 7, fileName: RESUME.fileName, mimeType: RESUME.mimeType, fileSize: 70, url: "/api/documents/7" }, fault === "bad-upload" ? 200 : 201);
      }
      if (path === base) {
        key = new Headers(init.headers).get("idempotency-key") ?? "";
        const body = JSON.parse(String(init.body));
        expect(body).toEqual({ companySlug: company.slug, targetRoleUrl, candidateMessage: expect.any(String), attachmentIds: [7],
          expectedCost: { units: 1, band: "early", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] } });
        pitch = body.candidateMessage;
        if (fault === "lost-create") throw Error("private-note");
        return reply({ requestId: 42, companyDomain: "wipro.com", coverageStatus: "covered", notifiedEmployees: 1, replayed: false }, fault === "bad-create" ? 409 : 201);
      }
      if (path === withdraw) {
        status = "withdrawn";
        if (fault === "lost-withdraw") throw Error("private-note");
        return reply({ requestId: 42, withdrawn: true, status }, fault === "bad-withdraw" ? 500 : 200);
      }
      throw Error("unexpected request");
    };
    const wait = (selector: string) => {
      const found = doc.querySelector<HTMLElement>(selector);
      if (!found) throw Error(`Missing ${selector}`);
      return found;
    };
    const run = (script: string, args: Value[], done?: (result: Value) => void) => {
      providers.push(script, JSON.stringify(args));
      return win.Function(script)(...args, ...(done ? [done] : []));
    };
    return {
      execute: (script: string, ...args: Value[]) => run(script, args),
      asyncScript: (script: string, ...args: Value[]) => new Promise<Value>(resolve => run(script, args, value => { providers.push(JSON.stringify(value)); resolve(value); })),
      wait,
      go(path: string) {
        if (path === "/reviewer-sign-in") {
          show(path, '<form><input id="reviewer-email" type="email"><input id="reviewer-password" type="password"><button type="submit">Sign in to review</button></form>');
          if (fault === "origin") dom.reconfigure({ url: "https://example.invalid/reviewer-sign-in" });
        } else if (path === "/ask") show(path, `<div data-skipwait-screen="ask"><h1>Get referred at Wipro.</h1><input type="url">
          <fieldset>${'<div data-testid="goal-reason-input"><textarea></textarea></div>'.repeat(3)}</fieldset>
          <p data-testid="goal-ask-cost">Uses ${fault === "display" ? 2 : 1} from your balance when a verified employee can see it</p><button data-g-primary="true">Send referral request</button></div>`);
        else if (path === "/requests" || path === "/inbox") show(path, `<li data-testid="goal-list-row"><a href="/conversation/41">Another</a>
          <a href="/conversation/42${role === "referrer" ? "?from=inbox" : ""}">Wipro</a></li>`);
        else if (path === "/conversation/42") conversation();
        else throw Error("unexpected navigation");
      },
      fill(selector: string, value: string) {
        actions.push(selector);
        const input = wait(selector);
        if (!(input instanceof win.HTMLInputElement || input instanceof win.HTMLTextAreaElement)) throw Error("wrong input");
        input.value = value;
        if (selector === "#reviewer-password" && fault === "driver-error") throw Error(value);
      },
      async click(selector: string) {
        const button = wait(selector), label = button.textContent.trim();
        actions.push(label);
        if (button.closest("form")) {
          const input = (id: string) => doc.querySelector<HTMLInputElement>(id)?.value;
          role = input("#reviewer-email") === ACCOUNTS.seeker.email ? "seeker" : "referrer";
          if (input("#reviewer-email") !== ACCOUNTS[role].email || input("#reviewer-password") !== env[ACCOUNTS[role].secret]) throw Error("wrong credentials");
          sessions.push(role);
          const response = await win.fetch("/api/auth/reviewer/sign-in", { method: "POST" });
          authenticated = true;
          show((await response.json()).redirectTo, "");
        } else if (label === "Wipro") conversation();
        else if (label === "Accept & connect") button.insertAdjacentHTML("afterend", `<div role="group" aria-label="Accept this request"><fieldset>
          <input type="radio" name="conversation-vouch-42" value="known_work"><input type="radio" name="conversation-vouch-42" value="profile_match"></fieldset>
          <input type="checkbox"><button>Cancel</button><button aria-disabled="true">Accept</button></div>`);
        else if (label === "Cancel") button.closest('[role="group"]')?.remove();
        else if (label === "Withdraw request") button.outerHTML = '<div role="group" aria-label="Withdraw this request"><button>Keep it</button><button>Withdraw</button></div>';
        else if (label === "Withdraw") { await win.fetch(withdraw, { method: "POST" }); conversation(); }
        else throw Error("forbidden click");
      },
    };
  };
  const session = async (use: (device: ReturnType<typeof makeDevice>) => Promise<void>) => {
    if (active) throw Error("concurrent devices");
    active = true;
    const dom = new JSDOM("", { runScripts: "outside-only", url: ORIGIN });
    try { await use(makeDevice(dom)); } finally { dom.window.close(); active = false; }
  };
  return { run: () => requestJourney({ session, env, record: (step: string) => records.push(step) }), records, posts, actions, sessions, calls,
    evidence: () => ({ pitch, key, status, cleanupReads, providers: providers.join(" ") }) };
}

describe("device sandbox journey", () => {
  it("uses fresh sequential devices, exact visible controls, a private preview and one matched refund", async () => {
    const a = fixture(), b = fixture();
    for (const run of [a, b]) {
      try { await run.run(); }
      catch { throw Error(JSON.stringify({ records: run.records, calls: run.calls, actions: run.actions })); }
    }
    expect(a.sessions).toEqual(["referrer", "seeker", "referrer", "seeker"]);
    expect(a.records).toEqual(steps);
    expect(a.posts).toEqual(["/api/documents", base, withdraw]);
    expect(a.actions).toEqual(expect.arrayContaining(["#reviewer-email", "#reviewer-password", "Wipro", "Accept & connect", "Cancel", "Withdraw request", "Withdraw"]));
    expect(a.actions).not.toContain("Another");
    expect(a.evidence().providers).not.toMatch(/fake-\w+-value|private-label|private-note/);
    expect(a.evidence().key).toMatch(/^[\w-]{16,64}$/);
    expect(a.evidence().pitch).not.toBe(b.evidence().pitch);
    expect(a.evidence().key).not.toBe(b.evidence().key);
    expect(a.evidence().status).toBe("withdrawn");
  });
  it.each(["origin", "bad-auth", "login-status", "admin", "driver-error", "identity", "no-control", "real-domain", "step-up", "paid-quote", "purchased", "display", "company", "bad-mine", "bad-upload", "switched"])("rejects %s before creating", async fault => {
    const qa = fixture(fault);
    await expect(qa.run()).rejects.toThrow(/^(?!.*(?:private|fake-))/);
    expect(qa.posts).not.toContain(base);
    if (fault === "origin") expect(qa.actions).toEqual([]);
    if (fault === "switched" || fault === "bad-upload") expect(qa.posts).toEqual(["/api/documents"]);
  });
  it.each(["bad-create", "lost-create", "other-preview", "other-inbox", "leak", "stale-page", "duplicate-debit", "missing-refund", "lost-withdraw", "bad-withdraw"])("fails %s but reconciles the run-owned row", async fault => {
    const qa = fixture(fault);
    await expect(qa.run()).rejects.toThrow();
    expect(qa.posts).toEqual(["/api/documents", base, withdraw]);
    expect(qa.evidence().status).toBe("withdrawn");
    expect(qa.evidence().cleanupReads).toBeGreaterThanOrEqual(2);
    expect(qa.calls.at(-1)).not.toBe(withdraw);
    expect(qa.records).not.toContain("seeker-withdrawal-refund");
  });
  it.each(["old-match", "duplicate", "wrong-cleanup"])("never withdraws on %s", async fault => {
    const qa = fixture(fault);
    await expect(qa.run()).rejects.toThrow();
    expect(qa.posts).toEqual(["/api/documents", base]);
  });
  it("requires both demo secrets and actual session callbacks", async () => {
    let sessions = 0;
    const session = async () => { sessions++; };
    await expect(requestJourney({ session, env: {}, record: () => {} })).rejects.toThrow();
    expect(sessions).toBe(0);
    await expect(requestJourney({ session, env, record: () => {} })).rejects.toThrow();
  });
});
