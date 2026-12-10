import { ArrowRight, X } from "lucide-react";

import { copy } from "@/lib/copy";
import type { Side } from "@/lib/sides";
import { cn } from "@/lib/utils";

const text = copy.art.money;

type Flow = "pays" | "never" | "outside";

interface Row {
  from: string;
  fromYou?: boolean;
  to: string;
  toYou?: boolean;
  flow: Flow;
  label: string;
}

function Node({ name, you }: { name: string; you?: boolean }) {
  return (
    <span className={cn("flex h-9 w-[116px] shrink-0 items-center justify-center whitespace-nowrap rounded-g-control border bg-g-surface px-1.5 text-g-meta", you ? "border-g-ink text-g-ink" : "border-g-hairline text-g-ink-2")}>{name}</span>
  );
}

function Line({ flow }: { flow: Flow }) {
  if (flow === "never") {
    return (
      <span aria-hidden="true" className="flex min-w-4 flex-1 items-center gap-1">
        <span className="sw-join-x flex-1" />
        <X className="size-4 shrink-0 text-g-ink" />
        <span className="sw-join-x flex-1" />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={cn("flex min-w-4 flex-1 items-center", flow === "pays" ? "text-g-ink" : "text-g-control-edge")}>
      <span className="h-px flex-1 bg-current" />
      <ArrowRight className="-ml-2 size-4 shrink-0" />
    </span>
  );
}

/**
 * "What's the catch?" and "This is selling referrals": who pays whom, as a
 * ledger. One line of money, into skipwait.me, for the request. Nothing ever
 * reaches the employee from skipwait.me or from the job seeker. An employer's
 * own referral programme is drawn apart, because it is the employer's.
 */
export function MoneyLedger({ side }: { side: Side }) {
  const seeker = side === "seeker" ? copy.stage.you : text.seeker;
  const employee = side === "referrer" ? copy.stage.you : text.employee;

  const rows: Row[] = [
    { from: seeker, fromYou: side === "seeker", to: text.skipwait, flow: "pays", label: text.pays },
    { from: text.skipwait, to: employee, toYou: side === "referrer", flow: "never", label: text.never },
    { from: seeker, fromYou: side === "seeker", to: employee, toYou: side === "referrer", flow: "never", label: text.never },
  ];
  const outside: Row | null = side === "referrer" ? { from: copy.art.email.employer, to: employee, toYou: true, flow: "outside", label: text.programme } : null;

  const renderRow = (row: Row, index: number) => (
    <li key={index}>
      <div className="flex items-center gap-2">
        <Node name={row.from} you={row.fromYou} />
        <Line flow={row.flow} />
        <Node name={row.to} you={row.toYou} />
      </div>
      <p className={cn("mt-1 text-center text-g-meta", row.flow === "outside" ? "text-g-ink-3" : "text-g-ink")}>{row.label}</p>
    </li>
  );

  return (
    <div className="w-full max-w-[420px]">
      <ul className="space-y-3">{rows.map(renderRow)}</ul>
      {outside ? <ul className="mt-4 border-t border-dashed border-g-control-edge pt-4">{renderRow(outside, 99)}</ul> : null}
    </div>
  );
}
