// NO-SHOW-ban (D-1141): the consequence, said before either side commits, in the same words the
// server enforces. The copy lives in shared/noShowPolicy.ts so the sentence a person reads and the
// rule that suspends them cannot drift apart. It is a warning first, which is the point: nobody is
// surprised by a suspension they were never told about.
import { NO_SHOW_CONSEQUENCE_REFERRER, NO_SHOW_CONSEQUENCE_SEEKER } from "@shared/noShowPolicy";
import { NO_SHOW_BAN_CLIENT } from "@/lib/noShowFlag";

export function NoShowConsequence({ role, className }: { role: "seeker" | "referrer"; className?: string }) {
  // D-1141: the warning renders only while the ladder is on. A person is never told a consequence
  // the server would not carry out, and the server registers nothing until its own flag is on.
  if (!NO_SHOW_BAN_CLIENT) return null;
  const line = role === "seeker" ? NO_SHOW_CONSEQUENCE_SEEKER : NO_SHOW_CONSEQUENCE_REFERRER;
  return (
    <p data-testid={`no-show-consequence-${role}`} className={className ?? "mt-0.5"}>
      {line}
    </p>
  );
}
