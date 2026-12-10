import { EyeOff, MailCheck } from "lucide-react";
import { useState } from "react";

import { GoalStatus, type GoalStatusTone } from "@/components/goal/GoalStatus";
import { Button } from "@/components/ui/button";
import { copy } from "@/lib/copy";
import { skipwaitLinks } from "@/lib/skipwait";

const text = copy.policy;

type Answer = "yes" | "unsure" | "no";

const ANSWERS: readonly Answer[] = ["yes", "unsure", "no"];

const TONE: Record<Answer, GoalStatusTone> = {
  yes: "done",
  unsure: "pending",
  no: "ended",
};

/**
 * The employee's next step, and the question their fear turns on, asked out
 * loud before anyone wants a work email. Some employers do not allow referring
 * a stranger, and theirs is the rule that wins: "No" is told to pass and is
 * not offered the way in. Turning someone away is the proof this is not a
 * referral farm.
 */
export function PolicyCheck() {
  const [answer, setAnswer] = useState<Answer | null>(null);

  return (
    <div data-testid="policy-check">
      <p id="policy-question" className="text-sw-step text-g-ink">
        {text.question}
      </p>

      <div role="group" aria-labelledby="policy-question" className="mt-4 flex gap-2">
        {ANSWERS.map((option) => (
          <Button
            key={option}
            type="button"
            variant="outline"
            size="lg"
            aria-pressed={answer === option}
            data-testid={`policy-${option}`}
            onClick={() => setAnswer(option)}
            className="flex-1 px-3 aria-pressed:bg-g-surface-selected gdesk:flex-none gdesk:px-5"
          >
            {text.choices[option]}
          </Button>
        ))}
      </div>

      <div aria-live="polite" className="mt-4 min-h-5" data-testid="policy-answer">
        {answer ? (
          <div key={answer} className="animate-g-settle">
            <GoalStatus tone={TONE[answer]} label={text.answers[answer]} />

            {answer === "no" ? <p className="mt-2 text-g-meta text-g-ink-3">{text.noExtra}</p> : null}

            {answer === "yes" ? (
              <div className="mt-4">
                <Button asChild variant="default" size="lg" className="w-full gdesk:w-auto">
                  <a href={skipwaitLinks.referrerSignIn} target="_blank" rel="noopener" data-testid="policy-commit">
                    {text.commit}
                    <span className="sr-only">{copy.nav.newTab}</span>
                  </a>
                </Button>
                <ul className="mt-4 space-y-2">
                  <li className="flex gap-2.5 text-g-meta text-g-ink-2">
                    <MailCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink-3" />
                    {text.employerSees}
                  </li>
                  <li className="flex gap-2.5 text-g-meta text-g-ink-2">
                    <EyeOff aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink-3" />
                    {text.seekersSee}
                  </li>
                </ul>
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-g-meta text-g-ink-3">{text.before}</p>
        )}
      </div>
    </div>
  );
}
