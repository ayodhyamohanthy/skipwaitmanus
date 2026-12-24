// Goal /settings > App. Device push and display preferences do not exist yet,
// so the kit toggles stay out; the install screens drive the real install prompt.
import { useState } from "react";
import { GoalButton, GoalNextStep } from "@/components/goal";
import { GoalFeedbackModal } from "@/components/goal/GoalFeedbackModal";
import { GIVE_FEEDBACK_ENABLED } from "@shared/feedback";
import { Link } from "wouter";
import { Section } from "./settingsParts";

export default function AppSection({ feedbackEnabled = GIVE_FEEDBACK_ENABLED }: { feedbackEnabled?: boolean } = {}) {
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  return (
    <>
      <GoalNextStep reason="Install skipwait.me for one-tap opening from your home screen. Drafts stay saved on this device while you're offline.">
        <GoalButton className="mt-4" variant="primary" touch="large" asChild>
          <Link href="/app-states">Preview install screens</Link>
        </GoalButton>
      </GoalNextStep>

      <Section title="skipwait.me app">
        <p className="mt-2 text-g-meta text-g-ink-2">skipwait.me runs in your browser and installs from the install screens. There is no separate store app, and nothing here needs a download.</p>
        {feedbackEnabled ? (
          <div className="mt-4">
            <GoalButton variant="ghost" onClick={() => setFeedbackOpen(true)}>
              Give Feedback
            </GoalButton>
          </div>
        ) : null}
      </Section>
      {feedbackOpen ? <GoalFeedbackModal open={feedbackOpen} onOpenChange={setFeedbackOpen} /> : null}
    </>
  );
}
