import { ArrowRight, Briefcase, Building2, FileText, Lock, LockOpen, UserRound } from "lucide-react";
import { useState } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { copy } from "@/lib/copy";
import { cn } from "@/lib/utils";

const text = copy.refer.art;
type Decision = "accept" | "pass" | "";

const BAR = "h-2 rounded-full transition-colors duration-g-drawer ease-g-out";

/**
 * What reaches a referrer, drawn as the request itself and with no invented
 * person or job in it: a role, three reasons, and a name and resume that stay
 * closed. Pressing Accept or Pass shows what each one does, which is the answer
 * to "what am I agreeing to?" before any sign-in.
 */
export function RequestArt() {
  const [decision, setDecision] = useState<Decision>("");
  const accepted = decision === "accept";
  const passed = decision === "pass";

  return (
    <figure data-testid="request-art" data-decision={decision || "none"} className="w-full max-w-md rounded-g-popover border border-g-hairline bg-g-surface p-5 gdesk:p-7">
      <figcaption className="text-g-meta text-g-ink-3">{text.label}</figcaption>

      <div aria-hidden="true" className={cn("mt-5 grid gap-5 transition-opacity duration-g-drawer ease-g-out", passed ? "opacity-35" : "opacity-100")}>
        <div className="flex items-center gap-3">
          <Briefcase className="size-5 shrink-0 text-g-ink" strokeWidth={1.5} />
          <span className={cn(BAR, "w-2/5 bg-g-ink-2")} />
        </div>

        <div className="grid gap-3">
          {["w-4/5", "w-3/5", "w-2/3"].map((width) => (
            <span key={width} className="flex items-center gap-3">
              <span className="size-1.5 shrink-0 rounded-full bg-g-ink" />
              <span className={cn(BAR, width, "bg-g-hairline")} />
            </span>
          ))}
        </div>

        <div className="flex items-center gap-3 border-t border-g-hairline pt-5">
          <span className="grid size-9 shrink-0 place-items-center rounded-full border border-g-hairline">
            <UserRound className="size-4 text-g-ink-3" strokeWidth={1.75} />
          </span>
          <span className={cn(BAR, "w-24", accepted ? "bg-g-ink-2" : "bg-g-hairline")} />
          <span className="ml-auto flex items-center gap-2 text-g-ink-3">
            <FileText className={cn("size-5 transition-colors duration-g-drawer", accepted ? "text-g-ink" : "text-g-ink-3")} strokeWidth={1.5} />
            {accepted ? <LockOpen className="size-4 text-g-ink" strokeWidth={1.75} /> : <Lock className="size-4" strokeWidth={1.75} />}
          </span>
        </div>
      </div>

      <ToggleGroup
        type="single"
        variant="outline"
        value={decision}
        onValueChange={(next) => setDecision(next === "accept" || next === "pass" ? next : "")}
        aria-label={text.decision}
        className="mt-6 justify-start gap-2"
      >
        <ToggleGroupItem value="accept" data-testid="art-accept" className="min-w-24 text-g-ink">
          {copy.story.accept}
        </ToggleGroupItem>
        <ToggleGroupItem value="pass" data-testid="art-pass" className="min-w-24 text-g-ink">
          {copy.story.pass}
        </ToggleGroupItem>
      </ToggleGroup>

      <p aria-live="polite" data-testid="art-outcome" className="mt-4 flex min-h-12 items-start gap-2.5 text-g-meta font-normal text-g-ink-2">
        {accepted ? (
          <span className="mt-0.5 flex shrink-0 items-center gap-1 text-g-ink">
            <ArrowRight aria-hidden="true" className="size-4" strokeWidth={1.75} />
            <Building2 aria-hidden="true" className="size-4" strokeWidth={1.75} />
          </span>
        ) : null}
        <span key={decision} className="animate-g-settle">
          {accepted ? text.accepted : passed ? text.passed : text.closed}
        </span>
      </p>
    </figure>
  );
}
