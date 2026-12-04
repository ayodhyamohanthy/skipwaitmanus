// Kit v4 loading and error states, still rendered by the released /landed page
// (GoalLanded). Their honest copy sits on kit Panel / Button surfaces until the
// D-048-K-kit follow-up row moves them to goal primitives; the unused kit empty
// state was deleted by D-048-K-kit.
import { Button } from "@/components/kit/button";
import { Panel } from "@/components/kit/preview-kit";

export function RequestsLoading({ slow }: { slow: boolean }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite" data-skipwait-loading="true" className="mt-6">
      <Panel>
        <div className="sr-only"><p>Loading your requests…</p><p>Routing checks usually take a second.</p></div>
        <div aria-hidden="true" className="mt-4 space-y-2">
          <div className="h-2.5 w-3/4 animate-pulse rounded-full bg-muted motion-reduce:animate-none" />
          <div className="h-2.5 w-full animate-pulse rounded-full bg-muted motion-reduce:animate-none" />
          <div className="h-2.5 w-5/6 animate-pulse rounded-full bg-muted motion-reduce:animate-none" />
        </div>
        {slow ? <p data-skipwait-loading-slow="true" className="mt-4 rounded-xl bg-muted px-3 py-2 text-xs leading-5 text-muted-foreground">This is taking longer than expected. You can keep waiting or come back in a moment — nothing was lost.</p> : null}
      </Panel>
    </div>
  );
}

type AlertPanelProps = { title: string; detail: string; reassurance: string; retryLabel: string; onRetry: () => void; dismissLabel: string; onDismiss: () => void; className?: string };

export function RequestsAlert({ title, detail, reassurance, retryLabel, onRetry, dismissLabel, onDismiss, className = "" }: AlertPanelProps) {
  return (
    <div role="alert" data-skipwait-error="true" className={`rounded-3xl border border-destructive/30 bg-destructive/10 p-5 sm:p-6 ${className}`}>
      <p className="text-sm font-semibold text-destructive">{title}</p>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{detail}</p>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{reassurance}</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Button type="button" onClick={onRetry}>{retryLabel}</Button>
        <Button type="button" variant="outline" onClick={onDismiss}>{dismissLabel}</Button>
      </div>
    </div>
  );
}
