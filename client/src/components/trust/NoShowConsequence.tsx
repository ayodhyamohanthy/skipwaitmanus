// NO-SHOW-ban (D-1141): the consequence, said before either side commits, in the same words the
// server enforces. The copy lives in shared/noShowPolicy.ts so the sentence a person reads and the
// rule that suspends them cannot drift apart. It is a warning first, which is the point: nobody is
// surprised by a suspension they were never told about.
//
// Whether it renders at all is the server's answer, not a build-time flag (client/src/lib/noShowState.ts):
// the warning and the rule come from one read of one switch, so a person can never be banned for
// something they were never warned about.
import { useEffect, useState } from "react";
import { NO_SHOW_CONSEQUENCE_REFERRER, NO_SHOW_CONSEQUENCE_SEEKER } from "@shared/noShowPolicy";
import { noShowWarningEnabled } from "@/lib/noShowState";

export function NoShowConsequence({ role, className }: { role: "seeker" | "referrer"; className?: string }) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    noShowWarningEnabled().then(answer => { if (live) setEnabled(answer); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!enabled) return null;
  const line = role === "seeker" ? NO_SHOW_CONSEQUENCE_SEEKER : NO_SHOW_CONSEQUENCE_REFERRER;
  return (
    <p data-testid={`no-show-consequence-${role}`} className={className ?? "mt-0.5"}>
      {line}
    </p>
  );
}
