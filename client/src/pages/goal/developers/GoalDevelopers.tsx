// Goal /developers (D-048-p3-dev; packet docs/plans/D-048-admin.md). A public
// page that fetches nothing, in the static goal frame. It states only what is
// live: the MCP endpoint, personal tokens issued in Connected assistants, the
// grant REST surface, and approval by default with opt-in auto-send inside a
// grant's limits (D-711).
import { Link } from "wouter";
import { GoalButton, GoalNextStep } from "@/components/goal";
import { GoalStaticFrame } from "@/components/goal/GoalStaticFrame";
import { DOCUMENTED_MCP_TOOLS, MCP_ENDPOINT } from "@/components/developers/mcpTools";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";
import { staticSignInHref } from "@/lib/staticSignInHref";

export const GOAL_PAGE = { goalLine: "Connect your assistant or build your app." } as const;

const QUICK_START = `curl ${MCP_ENDPOINT} \\
  -H "Authorization: Bearer sw_…" \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;

const FACTS = [
  ["MCP connector", <>Add <code className="font-g-mono text-g-meta">{MCP_ENDPOINT}</code> in ChatGPT, Claude, Cursor or any MCP client. Sign in, approve, done.</>],
  ["Personal tokens", <>Create one in <Link href="/assistants" className="g-hit text-g-ink underline underline-offset-[3px] hover:no-underline">Connected assistants</Link> for your own scripts and trackers. The MCP tools below stay the same; a grant key also reaches the REST surface (draft, send, withdraw, record progress, confirm the referral email, manage job alerts and answer your interested-in-you inbox) under the same grant limits.</>],
  ["Your approval", <>A proposed referral request waits in skipwait.me until you approve it, with its cost shown first.</>],
] as const;

const SAME_RULES = ["Same open-request slots and costs", "Quality checks on every referral request", "Approval by default — or auto-send inside a grant's limits once you turn it on", "Every call logged in your Activity"];
const NEVER = ["Automating a referrer's decision", "Bulk or spray requests", "Buying queue position", "Reading anyone else's data"];

function RuleList({ title, items }: { title: string; items: readonly string[] }) {
  return (
    <section className="border border-g-hairline p-4 gdesk:p-5">
      <h2 className="text-g-heading text-g-ink">{title}</h2>
      <ul className="mt-2 grid gap-1 text-g-meta text-g-ink-2">{items.map(item => <li key={item}>{item}</li>)}</ul>
    </section>
  );
}

export default function GoalDevelopers() {
  useGoalPageTitle("developers");
  return (
    <GoalStaticFrame status="Open to every account" signInHref={staticSignInHref("/developers")}>
      <div data-skipwait-screen="developers" data-goal-page="developers">
        <h1 className="text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
        <p className="mt-2 text-g-body text-g-ink-2">Use skipwait.me from ChatGPT, Claude, or your own code. Your assistant finds companies, drafts referrals, sends them with your approval or within a grant's limits when you turn on auto-send, withdraws requests, records progress, confirms the referral email, manages job alerts and answers your interested-in-you inbox.</p>

        <div className="mt-6"><GoalNextStep reason="Connect the assistant you already use. A proposed referral request waits for your approval; a grant with the send scope can send directly once you turn on auto-send within its limits.">
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <GoalButton variant="primary" touch="large" asChild><Link href="/connect-assistant">Connect an assistant</Link></GoalButton>
            <GoalButton variant="outline" touch="large" asChild><Link href="/developer-console">Build an app</Link></GoalButton>
          </div>
        </GoalNextStep></div>

        <dl className="mt-8 grid gap-4 gdesk:grid-cols-3">
          {FACTS.map(([title, body]) => (
            <div key={title} className="border-t border-g-hairline pt-3">
              <dt className="text-g-label text-g-ink">{title}</dt>
              <dd className="mt-1 text-g-meta text-g-ink-2">{body}</dd>
            </div>
          ))}
        </dl>

        <h2 id="goal-dev-tools" className="mt-10 text-g-heading text-g-ink">Tools</h2>
        <div className="mt-3 overflow-x-auto border border-g-hairline">
          <table aria-labelledby="goal-dev-tools" className="w-full text-left text-g-meta">
            <thead><tr className="text-g-ink-2"><th scope="col" className="px-4 py-3 font-medium">Tool</th><th scope="col" className="px-4 py-3 font-medium">What it does</th></tr></thead>
            <tbody>{DOCUMENTED_MCP_TOOLS.map(([tool, description]) => (
              <tr key={tool} className="border-t border-g-hairline"><td className="whitespace-nowrap px-4 py-3 font-g-mono text-g-ink">{tool}</td><td className="px-4 py-3 text-g-ink-2">{description}</td></tr>
            ))}</tbody>
          </table>
        </div>

        <h2 className="mt-10 text-g-heading text-g-ink">Quick start</h2>
        <pre role="region" aria-label="Quick start code" tabIndex={0} className="mt-3 overflow-x-auto border border-g-hairline bg-g-surface p-4 font-g-mono text-g-meta leading-relaxed text-g-ink focus-visible:shadow-g-focus focus-visible:outline-none">{QUICK_START}</pre>

        <div className="mt-10 grid gap-4 gdesk:grid-cols-2">
          <RuleList title="Same rules as people" items={SAME_RULES} />
          <RuleList title="Never possible" items={NEVER} />
        </div>
        <p className="mt-4 text-g-meta text-g-ink-2"><span className="text-g-ink">Open platform:</span> any app, AI agent or MCP client (job trackers, assistants) can integrate. Register in the <Link href="/developer-console" className="g-hit text-g-ink underline underline-offset-[3px] hover:no-underline">developer console</Link> for a verified badge. Assistant access needs no plan: every account can connect; sends wait for your approval unless you turn on auto-send for that grant, and then stay inside the grant's limits.</p>
      </div>
    </GoalStaticFrame>
  );
}
