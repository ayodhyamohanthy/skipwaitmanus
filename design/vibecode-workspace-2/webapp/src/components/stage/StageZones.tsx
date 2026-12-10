import { Lock, LockOpen } from "lucide-react";
import type { ReactNode } from "react";

import { Person } from "@/components/goal/Person";
import { VerifiedMark } from "@/components/goal/VerifiedMark";
import { copy } from "@/lib/copy";
import { cn } from "@/lib/utils";

const text = copy.stage;

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-g-meta text-g-ink-3">{term}</dt>
      <dd className="flex min-w-0 items-center justify-end">{children}</dd>
    </div>
  );
}

function Who({ you, name, children }: { you: boolean; name: string; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <Person tone={you ? "you" : "other"} />
      <div className="min-w-0">
        <p className={cn("text-g-label", you ? "text-g-ink" : "text-g-ink-2")}>{you ? text.you : name}</p>
        {children}
      </div>
    </div>
  );
}

/** The job seeker's side of the picture: what of them is hidden, and what opens on a yes. */
export function SeekerZone({ you, open }: { you: boolean; open: boolean }) {
  return (
    <div className="rounded-g-tile border border-g-hairline bg-g-surface p-4">
      <Who you={you} name={text.seeker} />
      <dl className="mt-4 space-y-2.5">
        <Row term={text.name}>
          <span className="relative flex h-5 w-16 items-center justify-end">
            <span aria-hidden="true" className={cn("absolute right-0 text-g-meta text-g-ink transition-opacity duration-g-drawer ease-sw-settle", open ? "opacity-100" : "opacity-0")}>
              {text.shown}
            </span>
            <span aria-hidden="true" className="sw-redact w-full" data-open={open} />
            <span className="sr-only">{open ? text.shown : text.hidden}</span>
          </span>
        </Row>
        <Row term={text.resume}>
          <span className="inline-flex items-center gap-1.5 text-g-meta text-g-ink">
            {open ? <LockOpen aria-hidden="true" className="size-3.5" /> : <Lock aria-hidden="true" className="size-3.5" />}
            {open ? text.open : text.locked}
          </span>
        </Row>
      </dl>
    </div>
  );
}

/** The employee's side: proven by a work email, and never named to a job seeker. */
export function EmployeeZone({ you }: { you: boolean }) {
  return (
    <div className="rounded-g-tile border border-g-hairline bg-g-surface p-4">
      <Who you={you} name={text.employee} />
      <VerifiedMark label={`${text.verified} ${text.verifiedWhat}`} className="mt-3" />
      <dl className="mt-2.5">
        <Row term={text.name}>
          <span aria-hidden="true" className="sw-redact w-16" />
          <span className="sr-only">{text.hidden}</span>
        </Row>
      </dl>
      <p className="mt-2 text-g-meta text-g-ink-3">{text.neverShown}</p>
    </div>
  );
}
