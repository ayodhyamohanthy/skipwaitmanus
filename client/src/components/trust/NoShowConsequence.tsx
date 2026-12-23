// NO-SHOW-ban (D-1141): the consequence, said before either side commits, in the same words the
// server enforces. The copy lives in shared/noShowPolicy.ts so the sentence a person reads and the
// rule that suspends them cannot drift apart. It is a warning first, which is the point: nobody is
// surprised by a suspension they were never told about.
//
// Whether it renders is the server's answer, carried on the session query the app already makes
// (`me` in server/routers.ts) from the same read of NO_SHOW_BAN_ENABLED that decides whether the
// no-show endpoints exist. There is no build-time mirror and no extra request, so a person can never
// be banned for something they were never warned about.
import { NO_SHOW_CONSEQUENCE_REFERRER, NO_SHOW_CONSEQUENCE_SEEKER } from "@shared/noShowPolicy";
import { useNoShowBan } from "@/lib/noShowBan";

export function NoShowConsequence({ role, className }: { role: "seeker" | "referrer"; className?: string }) {
  const enabled = useNoShowBan();
  if (!enabled) return null;
  const line = role === "seeker" ? NO_SHOW_CONSEQUENCE_SEEKER : NO_SHOW_CONSEQUENCE_REFERRER;
  return (
    <p data-testid={`no-show-consequence-${role}`} className={className ?? "mt-0.5"}>
      {line}
    </p>
  );
}
