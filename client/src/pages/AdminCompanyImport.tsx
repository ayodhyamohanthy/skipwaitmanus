// COMPANY-directory-create-path (D-573, owner, Dec 21 2026): the admin screen for adding directory
// companies that have no readable job board. Paste the rows, read the preview, then write it: the
// preview is the review, and the apply carries the plan hash the screen is showing, so nothing is
// written that the admin did not see. The server is the guard (admin role, DNS check, no overwrite);
// this page only renders what the server decided.
import { useState } from "react";
import { GoalButton } from "../components/goal/GoalButton";

type PlanRow = { name: string; primaryDomain: string; slug: string; sourceUrl: string; decision: "add" | "skip" | "reject"; reason?: string };
type Plan = { planHash: string; counts: { add: number; skip: number; reject: number }; rows: PlanRow[] };

const SAMPLE = `[
  {
    "name": "Swiggy",
    "industry": "Consumer internet",
    "location": "India",
    "functions": ["Engineering", "Product", "Data"],
    "blurb": "Find a warmer path into Swiggy through verified employees.",
    "primaryDomain": "swiggy.com",
    "sourceUrl": "https://careers.swiggy.com/"
  }
]`;

export default function AdminCompanyImport() {
  const [text, setText] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const post = async (apply: boolean) => {
    setBusy(true);
    setMessage("");
    try {
      const rows = JSON.parse(text);
      // COMPANY-import-chunked: the route writes a bounded slice per request and answers where it stopped, so the
      // screen keeps asking until the list is done instead of one long request that the edge can cut off mid-list.
      const previewed = apply && plan ? plan.planHash : undefined;
      let offset = 0;
      let created = 0;
      let skipped = 0;
      for (let round = 0; round < 100; round += 1) {
        const response = await fetch("/api/admin/companies/import", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rows, apply, planHash: previewed, offset }),
        });
        const body = await response.json();
        if (!response.ok) {
          setMessage(body?.error ?? "That did not work");
          if (body?.plan) setPlan(body.plan as Plan);
          return;
        }
        setPlan(body.plan as Plan);
        if (!apply) return;
        created += body?.result?.created?.length ?? 0;
        skipped += body?.result?.skipped?.length ?? 0;
        const next = Number(body?.result?.nextOffset);
        if (body?.result?.done || !Number.isFinite(next) || next <= offset) break;
        offset = next;
        setMessage(`Adding companies… ${created + skipped} of ${rows.length}`);
      }
      setMessage(`Added ${created} companies${skipped ? `, ${skipped} changed while the list was open and were left alone` : ""}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "That did not work");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <h1 className="text-2xl font-semibold">Add companies</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        For employers with no readable job board. Paste the rows, read the preview, then add. A company that already exists is skipped, never changed,
        and a domain that does not resolve is refused.
      </p>
      <textarea
        aria-label="Company rows as JSON"
        className="mt-4 h-64 w-full rounded-md border border-input bg-background p-3 font-mono text-xs"
        placeholder={SAMPLE}
        value={text}
        onChange={event => setText(event.target.value)}
      />
      <div className="mt-3 flex gap-2">
        <GoalButton
          variant="primary"
          onClick={() => void post(false)}
          busy={busy}
          disabledReason={text.trim().length === 0 ? "Paste the rows first" : undefined}
        >
          Preview
        </GoalButton>
        <GoalButton
          variant="outline"
          onClick={() => void post(true)}
          busy={busy}
          disabledReason={!plan ? "Preview the list first" : plan.counts.add === 0 ? "Nothing here to add" : undefined}
        >
          Add {plan ? plan.counts.add : 0}
        </GoalButton>
      </div>
      {message ? <p role="status" className="mt-3 text-sm">{message}</p> : null}
      {plan ? (
        <table className="mt-6 w-full text-sm">
          <caption className="text-left text-sm text-muted-foreground">
            {plan.counts.add} to add, {plan.counts.skip} already here, {plan.counts.reject} refused
          </caption>
          <thead>
            <tr className="text-left">
              <th scope="col" className="py-1">Company</th>
              <th scope="col">Domain</th>
              <th scope="col">Source</th>
              <th scope="col">Decision</th>
            </tr>
          </thead>
          <tbody>
            {plan.rows.map((row, index) => (
              <tr key={`${row.primaryDomain}-${index}`} className="border-t border-border">
                <td className="py-1">{row.name}</td>
                <td>{row.primaryDomain}</td>
                <td className="max-w-[16rem] truncate">
                  <a className="underline" href={row.sourceUrl} target="_blank" rel="noreferrer noopener">{row.sourceUrl}</a>
                </td>
                <td>
                  {row.decision}
                  {row.reason ? <span className="block text-xs text-muted-foreground">{row.reason}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </main>
  );
}
