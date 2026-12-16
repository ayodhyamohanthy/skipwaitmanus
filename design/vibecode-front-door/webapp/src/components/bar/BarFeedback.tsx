import { ArrowUpRight, Check, CircleAlert, Copy } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { SmartBar } from "@/hooks/useSmartBar";
import { copyText } from "@/lib/clipboard";
import { copy } from "@/lib/copy";
import { requestFormUrl } from "@/lib/skipwait";
import { cn } from "@/lib/utils";

const text = copy.bar;
const COPIED_FOR_MS = 2_400;

function Line({ tone, icon, children, testId }: { tone: string; icon?: ReactNode; children: ReactNode; testId: string }) {
  return (
    <p data-testid={testId} className={cn("flex animate-g-settle items-center gap-2 text-g-meta", tone)}>
      {icon ? <span aria-hidden="true" className="shrink-0">{icon}</span> : null}
      <span className="min-w-0">{children}</span>
    </p>
  );
}

function OpenFormLink({ url, label, outlined }: { url: string; label: string; outlined: boolean }) {
  return (
    <Button asChild variant={outlined ? "outline" : "link"} size="sm" className={outlined ? undefined : "px-0 text-g-meta"}>
      <a href={url} target="_blank" rel="noopener" data-testid="handoff-open">
        {label}
        <ArrowUpRight aria-hidden="true" strokeWidth={1.75} />
        <span className="sr-only">{copy.nav.newTab}</span>
      </a>
    </Button>
  );
}

/** Where a new tab cannot open at all, the form's link can still be carried by hand. */
function CopyFormLink({ url }: { url: string }) {
  const [copied, setCopied] = useState<boolean>(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_FOR_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <Button type="button" variant="ghost" size="sm" onClick={async () => setCopied(await copyText(url))} data-testid="handoff-copy">
      {copied ? <Check aria-hidden="true" strokeWidth={2} /> : <Copy aria-hidden="true" strokeWidth={1.75} />}
      {copied ? text.copied : text.copyLink}
    </Button>
  );
}

/**
 * The few words under the bar, only when there is something to say: what went
 * wrong, what happened after the press, or the one line the Beta search
 * carries. A link that reads fine says nothing here; the heading and the globe
 * show it. Screen readers still hear it.
 */
export function BarFeedback({ id, bar, linkLabel, notice }: { id: string; bar: SmartBar; linkLabel: string | null; notice: string }) {
  const formUrl = bar.link ? requestFormUrl(bar.link.url) : null;

  return (
    <div id={id} aria-live="polite" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 gdesk:flex-1" data-testid="bar-feedback">
      {bar.error ? (
        <>
          <Line testId="bar-error" tone="text-g-crimson" icon={<CircleAlert className="size-4" strokeWidth={1.75} />}>
            {bar.error}
          </Line>
          {bar.canSearchInstead ? (
            <Button type="button" variant="link" size="sm" className="px-0 text-g-meta" onClick={bar.searchInstead} data-testid="search-instead">
              {text.searchInstead}
            </Button>
          ) : null}
        </>
      ) : formUrl && bar.phase === "opened" ? (
        <>
          <Line testId="handoff-opened" tone="text-g-ink" icon={<Check className="size-4" strokeWidth={2} />}>
            {text.opened}
          </Line>
          <OpenFormLink url={formUrl} label={text.openAgain} outlined={false} />
        </>
      ) : formUrl && bar.phase === "blocked" ? (
        // The browser refused the new tab. The way on is the button itself, so the reason is only read out.
        <>
          <p className="sr-only" data-testid="handoff-blocked">
            {text.blocked}
          </p>
          <OpenFormLink url={formUrl} label={text.open} outlined />
          <CopyFormLink url={formUrl} />
        </>
      ) : notice ? (
        <Line testId="bar-notice" tone="text-g-ink-2">
          {notice}
        </Line>
      ) : bar.mode === "search" ? (
        <Line testId="beta-note" tone="text-g-ink-2">
          {text.betaNote}
        </Line>
      ) : bar.hint ? (
        <Line testId="bar-hint" tone="text-g-ink-2">
          {bar.hint}
        </Line>
      ) : bar.link ? (
        <p className="sr-only" data-testid="link-ready">
          {text.linkReady(linkLabel)}
        </p>
      ) : null}
    </div>
  );
}
