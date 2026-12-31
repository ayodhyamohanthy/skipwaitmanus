import { GoalButton } from "@/components/goal/GoalButton";
import { GoalFilterChip } from "@/components/goal/GoalFilterChip";
import { GOAL_NEXT_STEP_HEADING_ID } from "@/components/goal/GoalNextStep";
import { referDoorSignInReturnTo, referrerSignInHref } from "@/lib/referrerSignIn";
import { recordReferDoorAnswer, recordReferDoorSignInStart } from "@/lib/referDoorTelemetry";
import { REFER_DOOR, REFER_DOOR_ANSWER_ORDER, type ReferDoorAnswer } from "@shared/referDoorContent";

/** Neutral ink only: the semantic alert tones belong to the goal lifecycle scope, not a door. */

/**
 * The fear, asked out loud before the work email is (D-511, docs/TRUST.md).
 *
 * Some employers allow referrals only for people the employee has worked with,
 * and theirs is the rule that wins. So the page never says it is fine: "No" is
 * told to pass and is not offered the way in, which is the strongest proof this
 * is not farming referrals. All three answers' guidance sits in the HTML for
 * people and agents that never run the bundle; the chosen one is the visible one.
 *
 * The commit is the page's single black action and opens the existing work-email
 * sign-in through referrerSignInHref() (D-030). Referrers still never see a
 * personal email, social or password option here.
 */
export function PolicyCheck({
  answer,
  onAnswer,
}: {
  answer: ReferDoorAnswer | null;
  onAnswer(answer: ReferDoorAnswer): void;
}) {
  // D-973: a signed-out referrer entry hands the door a safe same-origin return target; the
  // prerender has no window, and safeReturnTo inside referrerSignInHref rejects anything unsafe.
  // REFER-door-arrival-return (D-1269): a valid arrival request wins over returnTo, so Yes and
  // Not sure keep the request the email link named.
  const returnTo = typeof window === "undefined" ? "/referrer-setup" : referDoorSignInReturnTo(window.location.search);

  const choose = (next: ReferDoorAnswer) => {
    onAnswer(next);
    recordReferDoorAnswer(next);
  };

  return (
    <div data-testid="refer-policy" data-answer={answer ?? "none"}>
      <p id="refer-policy-question" className="max-w-md text-g-body text-g-ink">
        {REFER_DOOR.policy.question}
      </p>
      <div role="group" aria-labelledby="refer-policy-question" className="mt-4 max-gdesk:mt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))] flex flex-wrap gap-2">
        {REFER_DOOR_ANSWER_ORDER.map(choice => (
          <GoalFilterChip
            key={choice}
            label={REFER_DOOR.policy.choices[choice]}
            pressed={answer === choice}
            onPressedChange={() => choose(choice)}
          />
        ))}
      </div>
      {/* One guidance line per answer, in the HTML always; only the chosen one shows. */}
      <div aria-live="polite" className="mt-4 max-gdesk:mt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))] grid gap-1">
        {REFER_DOOR_ANSWER_ORDER.map(choice => (
          <p
            key={choice}
            hidden={answer !== choice}
            data-testid={`refer-policy-answer-${choice}`}
            className="text-g-body text-g-ink"
          >
            {REFER_DOOR.policy.answers[choice]}
          </p>
        ))}
      </div>

      {/* REFER-door-setup-verify-consent-band: on a first-visit phone the pinned consent card sits over the
          door commit at 320x568, so the spacing above the commit collapses by the published band
          (--sw-consent-height) and the section pays the band as its bottom padding and scroll margin. A stored
          choice (0px band) leaves today's spacing exactly. */}
      <section aria-labelledby={GOAL_NEXT_STEP_HEADING_ID} data-testid="refer-next-step" className="mt-7 max-gdesk:mt-[max(0px,calc(1.75rem-var(--sw-consent-height,0px)))] max-gdesk:pb-[var(--sw-consent-height,0px)]">
        <h2 id={GOAL_NEXT_STEP_HEADING_ID} className="text-g-label text-g-ink-2">
          {REFER_DOOR.nextStepHeading}
        </h2>
        {answer === "no" ? (
          <p data-testid="refer-pass-instead" className="mt-2 max-w-md text-g-body text-g-ink">
            {REFER_DOOR.passInstead}
          </p>
        ) : (
          <div className="mt-3">
            <GoalButton variant="primary" asChild>
              <a
                href={referrerSignInHref(returnTo)}
                data-testid="refer-commit"
                className="max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]"
                onClick={() => recordReferDoorSignInStart()}
              >
                {REFER_DOOR.commit}
              </a>
            </GoalButton>
            <p className="mt-3 max-w-md text-g-meta text-g-ink-3">{REFER_DOOR.emailNote}</p>
          </div>
        )}
      </section>
    </div>
  );
}
