import { useId, useState, type FormEvent } from "react";

import { GoalStatus } from "@/components/goal/GoalStatus";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { copy } from "@/lib/copy";
import { readJobLink } from "@/lib/jobLink";
import { openRequestForm, requestFormUrl } from "@/lib/skipwait";

const text = copy.bar;

type Feedback = { kind: "idle" } | { kind: "error"; message: string } | { kind: "opened"; url: string } | { kind: "blocked"; url: string };

/**
 * The job seeker's next step: paste the job's link. The commit hands the link
 * to the live request form and sends nothing itself, and it says so when a
 * browser refuses the new tab instead of claiming something opened.
 */
export function JobLinkBar() {
  const inputId = useId();
  const feedbackId = useId();
  const [value, setValue] = useState<string>("");
  const [feedback, setFeedback] = useState<Feedback>({ kind: "idle" });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = readJobLink(value);
    if (!result.ok) {
      setFeedback({ kind: "error", message: text.errors[result.reason] });
      return;
    }
    setFeedback(openRequestForm(result.url) ? { kind: "opened", url: result.url } : { kind: "blocked", url: result.url });
  };

  return (
    <form onSubmit={submit} noValidate data-testid="job-link-bar">
      <div className="flex flex-col gap-2 gdesk:flex-row">
        <label htmlFor={inputId} className="sr-only">
          {text.label}
        </label>
        <Input
          id={inputId}
          type="url"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={text.placeholder}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            if (feedback.kind !== "idle") setFeedback({ kind: "idle" });
          }}
          aria-invalid={feedback.kind === "error"}
          aria-describedby={feedbackId}
          data-testid="job-link-input"
          className="h-12 w-full min-w-0 shrink-0 rounded-g-control gdesk:w-auto gdesk:flex-1 gdesk:shrink border-g-control-edge bg-g-surface px-3.5 text-sw-input text-g-ink placeholder:text-g-ink-3 focus-visible:ring-0 focus-visible:ring-offset-0 md:text-sw-input"
        />
        <Button type="submit" variant="default" size="lg" data-testid="job-link-commit">
          {text.commit}
        </Button>
      </div>

      <div id={feedbackId} aria-live="polite" className="mt-3 min-h-5" data-testid="job-link-feedback">
        {feedback.kind === "error" ? (
          <GoalStatus tone="ended" label={feedback.message} />
        ) : feedback.kind === "opened" ? (
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <GoalStatus tone="done" label={text.opened} />
            <a href={requestFormUrl(feedback.url)} target="_blank" rel="noopener" className="text-g-meta text-g-ink underline decoration-g-control-edge underline-offset-4 hover:decoration-g-ink">
              {text.openAgain}
              <span className="sr-only">{copy.nav.newTab}</span>
            </a>
          </span>
        ) : feedback.kind === "blocked" ? (
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <GoalStatus tone="pending" label={text.blocked} />
            <a href={requestFormUrl(feedback.url)} target="_blank" rel="noopener" className="text-g-meta text-g-ink underline decoration-g-control-edge underline-offset-4 hover:decoration-g-ink">
              {text.open}
              <span className="sr-only">{copy.nav.newTab}</span>
            </a>
          </span>
        ) : (
          <p className="text-g-meta text-g-ink-3">{text.note}</p>
        )}
      </div>
    </form>
  );
}
