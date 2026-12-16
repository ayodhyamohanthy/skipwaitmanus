import { describe, expect, it, vi } from "vitest";
import { CHECKED_FEATURES, fallbackReason, markdownOf, runLiveQaAi, runRoleCheck, signInMessage } from "./live-qa-ai.mjs";

const realClient = () => ({
  ai: {
    copilot: { mutate: async () => ({ reply: "A concrete next step is to tailor your note to the role." }) },
    briefing: { query: async () => ({ items: [{ title: "Open the strongest saved role", body: "Start there today.", action: "Open role" }, { title: "Send one note", body: "Keep it short.", action: "Open request" }, { title: "Check your alerts", body: "Nothing new yet.", action: "Open alerts" }] }) },
    draftReferralPitch: { mutate: async () => ({ draft: "I would welcome your perspective on my fit for this role." }) },
    draftHiringManagerEmail: { mutate: async () => ({ draft: "Subject: Referral - Sam\n\nHi, I recommend Sam for this role." }) },
    referralFit: { mutate: async () => "Sam shows relevant backend experience; confirm the team's current priorities." },
  },
});
const fallbackClient = () => ({
  ai: {
    copilot: { mutate: async () => ({ reply: "Tell me which goal or opportunity matters most today. I’ll help you turn the available context into a clear next step." }) },
    briefing: { query: async () => ({ items: [{ title: "Set your direction", body: "Add a role or update your profile so Bridge can reason from better context.", action: "Explore with Copilot" }, { title: "Build your first introduction path", body: "Find a relevant role, then let Copilot help you shape a respectful ask.", action: "Review pathways" }, { title: "Keep room for context", body: "Bridge will surface conversation context here when a relationship needs your attention.", action: "Open messages" }] }) },
    draftReferralPitch: { mutate: async () => ({ draft: "Hi Alex, I’m interested in the Software Engineer role at Acme. I have five years of backend engineering experience." }) },
    draftHiringManagerEmail: { mutate: async () => ({ draft: "Subject: Referral — Sam\n\nHi [Hiring Manager Name]," }) },
    referralFit: { mutate: async () => "• **Evidence of fit:** The candidate has articulated a considered interest in this role." },
  },
});
const signInOk = () => new Response(JSON.stringify({ signedIn: true }), { status: 200, headers: { "set-cookie": "app_session_id=test-cookie; Path=/; HttpOnly" } });

describe("live AI helper check", () => {
  it("checks the five helpers both demo accounts can call and reports skipped admin/upload features", () => {
    expect(CHECKED_FEATURES).toEqual(["copilot", "briefing", "referralPitch", "hiringManagerEmail", "referralFit"]);
  });

  it("recognises every deterministic fallback and the cap notice, and accepts real output", () => {
    expect(fallbackReason("copilot", "Tell me which goal or opportunity matters most today. I’ll help.")).toBe("fallback");
    expect(fallbackReason("briefing", { items: [{ title: "Set your direction" }, { title: "Build your first introduction path" }, { title: "Keep room for context" }] })).toBe("fallback");
    expect(fallbackReason("referralPitch", "Hi Alex, I’m interested in the Software Engineer role at Acme. ...")).toBe("fallback");
    expect(fallbackReason("hiringManagerEmail", "Subject: Referral — Sam\n\nHi [Hiring Manager Name],")).toBe("fallback");
    expect(fallbackReason("referralFit", "• **Evidence of fit:** The candidate...")).toBe("fallback");
    expect(fallbackReason("copilot", "A real answer\n\nThe daily AI limit has been reached. It resets at midnight UTC.")).toBe("cap");
    expect(fallbackReason("copilot", "   ")).toBe("empty");
    const client = realClient();
    expect(fallbackReason("copilot", "A concrete next step is to tailor your note.")).toBeNull();
    expect(fallbackReason("briefing", { items: [{ title: "Open the strongest saved role" }, { title: "Send one note" }, { title: "Check your alerts" }] })).toBeNull();
    expect(fallbackReason("referralPitch", "I would welcome your perspective.")).toBeNull();
    expect(fallbackReason("hiringManagerEmail", "Subject: Referral - Sam\n\nHi, I recommend Sam.")).toBeNull();
    expect(fallbackReason("referralFit", "Sam shows relevant backend experience.")).toBeNull();
    expect(client.ai.copilot).toBeTruthy();
  });

  it("signs in as a role and passes when every helper returns real output", async () => {
    const checks = [];
    const result = await runRoleCheck({ role: "seeker", password: "test-password", fetchImpl: async () => signInOk(), createClient: realClient, log: line => checks.push(line) });
    expect(result.ok).toBe(true);
    expect(result.signIn).toEqual({ ok: true, status: 200 });
    expect(result.checks).toHaveLength(5);
    expect(result.checks.every(check => check.ok && check.reason === null)).toBe(true);
    expect(checks.join("\n")).not.toContain("test-password");
  });

  it("fails when a helper returns its deterministic fallback or the daily cap notice", async () => {
    const result = await runRoleCheck({ role: "referrer", password: "test-password", fetchImpl: async () => signInOk(), createClient: fallbackClient });
    expect(result.ok).toBe(false);
    expect(result.checks.map(check => [check.feature, check.reason])).toEqual([
      ["copilot", "fallback"], ["briefing", "fallback"], ["referralPitch", "fallback"], ["hiringManagerEmail", "fallback"], ["referralFit", "fallback"],
    ]);
  });

  it("fails closed on a missing password and explains a refused sign-in without retrying", async () => {
    expect((await runRoleCheck({ role: "seeker", password: "" })).ok).toBe(false);
    const refused = await runRoleCheck({ role: "seeker", password: "x", fetchImpl: async () => new Response("{}", { status: 401 }), createClient: realClient });
    expect(refused.signIn).toEqual({ ok: false, status: 401, message: signInMessage(401) });
    expect(refused.ok).toBe(false);
  });

  it("summarizes both roles and the skipped features in sanitized markdown", async () => {
    const summary = await runLiveQaAi({
      passwords: { seeker: "a", referrer: "b" },
      fetchImpl: async url => (String(url).endsWith("/api/health/ready") ? Response.json({ ok: true, commitSha: "a".repeat(40) }) : signInOk()),
      createClient: realClient,
    });
    expect(summary.ok).toBe(true);
    expect(summary.release.api).toBe("a".repeat(40));
    const md = markdownOf(summary);
    expect(md).toContain("| seeker | ok | copilot | real output |");
    expect(md).toContain("matchReferrers | skipped: admin-only");
    expect(md).toContain("Release API: " + "a".repeat(40));
    expect(md).not.toContain("test-password");
  });
});
