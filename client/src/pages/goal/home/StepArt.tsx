import { ArrowRight, BadgeCheck, Link2, UserRound } from "lucide-react";
import { useLandingContent } from "@/lib/landingLocale";

/**
 * LANDING-link-first (D-508 (4)): "How it goes", drawn instead of written. Each step is a small piece
 * of the product's own screen: the bar with a link in it, three short reasons, and a verified
 * employee with their two choices. Decoration for the caption under it, so it is hidden from screen
 * readers; no person, count or company is drawn, so it claims nothing.
 */
export type StepKind = "paste" | "reasons" | "decide";
export const STEP_KINDS: readonly StepKind[] = ["paste", "reasons", "decide"];

function PasteArt() {
  return (
    <div className="sw-art-bar">
      <Link2 width={16} height={16} strokeWidth={1.75} focusable="false" />
      <span className="sw-art-line" />
      <span className="sw-art-commit"><ArrowRight width={16} height={16} strokeWidth={2} focusable="false" /></span>
    </div>
  );
}

function ReasonsArt() {
  return (
    <div className="sw-art-reasons">
      {["80%", "60%", "67%"].map(width => (
        <span key={width} className="sw-art-reason"><span className="sw-art-dot" /><span className="sw-art-line" style={{ width }} /></span>
      ))}
    </div>
  );
}

function DecideArt() {
  const { global: copy } = useLandingContent();
  return (
    <div className="sw-art-decide">
      <div className="sw-art-person">
        <span className="sw-art-avatar">
          <UserRound width={16} height={16} strokeWidth={1.75} focusable="false" />
          <BadgeCheck className="sw-art-badge" width={16} height={16} strokeWidth={1.75} focusable="false" />
        </span>
        <span className="sw-art-line" style={{ width: 96 }} />
      </div>
      <div className="sw-art-choices">
        <span className="sw-art-accept">{copy.storyAccept}</span>
        <span className="sw-art-pass">{copy.storyPass}</span>
      </div>
    </div>
  );
}

export function StepArt({ kind }: { kind: StepKind }) {
  return (
    <div aria-hidden="true" className="sw-step-art" data-testid={`landing-step-art-${kind}`}>
      <div className="sw-step-art-inner">{kind === "paste" ? <PasteArt /> : kind === "reasons" ? <ReasonsArt /> : <DecideArt />}</div>
    </div>
  );
}
